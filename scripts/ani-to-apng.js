'use strict';

/**
 * ANI → APNG 转换脚本（零依赖 / Node 16.9 兼容）
 *
 * 用法：
 *   node scripts/ani-to-apng.js [源目录] [输出目录]
 *   源目录默认 /a/004OtherFiles/sophie2_cursor（用户系统光标方案所在处）
 *   输出目录默认 assets/cursors（仓库根下）
 *
 * 设计要点（为什么不用现成工具）：
 *   本机没有 ImageMagick / ffmpeg，Python 也没有 PIL；而 PNG/APNG 的 IDAT、fdAT
 *   本质就是 zlib.deflate 过的扫描行，Node 内置 zlib 足够，无需新增任何依赖。
 *
 * ANI 的 RIFF 结构为什么反直觉：
 *   RIFF <size> ACON
 *     ├─ LIST <size> INFO           元数据
 *     ├─ anih <36>                  动画头：nFrames / nSteps / rate / scale
 *     ├─ rate <4*N>                 可选，每一步的延时（毫秒）
 *     ├─ seq  <4*N>                 可选，每一步显示第几帧（可重复、可乱序）
 *     └─ LIST <size> fram
 *          └─ 每个 icon 子块 = 一帧：'icon' + size + ICONDIR + ICONDIRENTRY + DIB
 *   fram LIST 的 body 前 4 字节是 'fram' 类型标识，之后才是子块序列；每个子块
 *   还要再读 4 字节 ID + 4 字节 size 才到 ICONDIR。最早的写法把 body+4 当成
 *   ICONDIR，于是 reserved 读成 2238、count 读成 2238 —— 这就是"荒谬帧数"的由来。
 *
 * 热点为什么不能硬编码 0 0：
 *   ICONDIR.type === 2 表示 CUR，此时 ICONDIRENTRY 的第 5、6 个 WORD 是
 *   hotspotX / hotspotY（不是 ICO 的 planes / bitCount）。实测 x=(15,22)、
 *   wait=(15,15)、move=(15,16)、text=(5,16)，硬编码 0 0 会让光标"跳一下"。
 *   热点从文件读进 manifest，CSS 再从 manifest 生成，避免手抄出错。
 *
 * 为什么第一帧必须是完整画面：
 *   Chrome 对 APNG 光标支持不稳定，多数版本只显示第一帧不播放动画。若第一帧
 *   是透明过渡帧，光标会变成"隐形"；所以按 seq 展开后首帧仍是一张完整光标图。
 *
 *  transparency：DIB 是 8bpp 索引色（256 色 RGBQUAD 调色板）+ 1bpp AND 掩码，
 *   AND 掩码位为 1 表示该像素透明。只按 BGRA 读会把透明区画成黑底。
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

/** 用户拍板的 13 个光标语义名（与源文件名 sophie2_<name>.ani 一一对应） */
const CURSOR_NAMES = [
  'default', 'wait', 'help', 'text', 'link', 'forbid', 'cross', 'move',
  'x', 'y', 'plus', 'minus', 'background'
];

const DEFAULT_SOURCE = '/a/004OtherFiles/sophie2_cursor';
const DEFAULT_OUTPUT = 'assets/cursors';

/**
 * Git Bash 的 /a/xxx 是 MSYS 挂载写法，Windows 版 Node 原生不认识，
 * 会拼成 \a\xxx 而 ENOENT；转成 A:/xxx 盘符路径即可被 Node 接受。
 * @param {string} input 路径
 * @returns {string} Node 可识别的路径
 */
function toNativePath(input) {
  const matched = /^\/([A-Za-z])\/(.*)$/.exec(input);
  if (matched) {
    return matched[1].toUpperCase() + ':/' + matched[2];
  }
  return input;
}

/** @returns {number} 小端 16 位无符号整数 */
function u16(buf, off) {
  return buf.readUInt16LE(off);
}

/** @returns {number} 小端 32 位无符号整数 */
function u32(buf, off) {
  return buf.readUInt32LE(off);
}

/** @returns {string} ASCII 字符串 */
function fourCC(buf, start, end) {
  return buf.toString('ascii', start, end);
}

/**
 * 遍历一段 RIFF 块序列。RIFF 规定块长度为奇数时末尾补一个 0 字节，
 * 不跳过这个 padding 会让后续所有块偏移错位。
 * @param {Buffer} buf 整个文件
 * @param {number} start 起始偏移
 * @param {number} end 结束偏移（不含）
 * @param {Function} visit (id, size, bodyOffset) => void
 */
function eachChunk(buf, start, end, visit) {
  let offset = start;
  while (offset + 8 <= end) {
    const id = fourCC(buf, offset, offset + 4);
    const size = u32(buf, offset + 4);
    const body = offset + 8;
    if (body + size > end) {
      break;
    }
    visit(id, size, body);
    offset = body + size + (size % 2);
  }
}

/**
 * 把 DIB（BITMAPINFOHEADER + 调色板 + XOR 位图 + AND 掩码）解成自上而下的 RGBA。
 * 位图是 bottom-up 存储的，必须逐行翻转，否则光标上下颠倒。
 *
 * @param {Buffer} dib 单个 DIB 数据
 * @returns {{width: number, height: number, rgba: Buffer, bpp: number}}
 */
function decodeDib(dib) {
  const headerSize = u32(dib, 0);
  if (headerSize < 40) {
    throw new Error('DIB 头过小: ' + headerSize);
  }
  const width = dib.readInt32LE(4);
  const totalHeight = dib.readInt32LE(8);
  const bpp = u16(dib, 14);
  const compression = u32(dib, 16);
  if (compression !== 0) {
    throw new Error('不支持压缩 DIB, compression=' + compression);
  }
  if (width <= 0 || totalHeight <= 0 || totalHeight % 2 !== 0) {
    throw new Error('非法 DIB 尺寸: ' + width + 'x' + totalHeight);
  }
  // CUR/ICO 的 biHeight 是 XOR 高度 + AND 高度，所以真实高度为一半
  const height = totalHeight / 2;

  // 8/4/1 bpp 调色板：biClrUsed 为 0 表示用满调色板
  let paletteEntries = 0;
  if (bpp <= 8) {
    const colorsUsed = u32(dib, 32);
    paletteEntries = colorsUsed === 0 ? (1 << bpp) : colorsUsed;
  }
  const paletteOffset = headerSize;
  const xorOffset = paletteOffset + paletteEntries * 4;
  const rowBytes = (((width * bpp + 31) >> 5) << 2); // 4 字节对齐
  const xorSize = rowBytes * height;
  const andOffset = xorOffset + xorSize;
  const andRowBytes = (((width + 31) >> 5) << 2);

  if (andOffset + andRowBytes * height > dib.length) {
    throw new Error('DIB 数据被截断: 需要 ' + (andOffset + andRowBytes * height) + ', 实际 ' + dib.length);
  }
  if (bpp !== 1 && bpp !== 4 && bpp !== 8 && bpp !== 24 && bpp !== 32) {
    throw new Error('不支持的位深: ' + bpp + 'bpp');
  }

  const rgba = Buffer.alloc(width * height * 4, 0);
  for (let row = 0; row < height; row += 1) {
    // bottom-up → top-down
    const sourceRow = height - 1 - row;
    const xorRow = xorOffset + sourceRow * rowBytes;
    const andRow = andOffset + sourceRow * andRowBytes;
    for (let col = 0; col < width; col += 1) {
      const dst = (row * width + col) * 4;
      // AND 掩码：1 = 透明。必须用它，否则透明区会变成不透明黑块。
      const maskBit = (dib[andRow + (col >> 3)] >> (7 - (col & 7))) & 1;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = maskBit ? 0 : 255;
      if (bpp === 32) {
        const p = xorRow + col * 4;
        b = dib[p]; g = dib[p + 1]; r = dib[p + 2];
        if (maskBit) {
          a = 0;
        }
      } else if (bpp === 24) {
        const p = xorRow + col * 3;
        b = dib[p]; g = dib[p + 1]; r = dib[p + 2];
      } else {
        let index = 0;
        if (bpp === 8) {
          index = dib[xorRow + col];
        } else if (bpp === 4) {
          const packed = dib[xorRow + (col >> 1)];
          index = (col & 1) === 0 ? (packed >> 4) : (packed & 0x0F);
        } else {
          index = (dib[xorRow + (col >> 3)] >> (7 - (col & 7))) & 1;
        }
        if (index < paletteEntries) {
          const pal = paletteOffset + index * 4;
          // RGBQUAD 是 B,G,R,保留字节
          b = dib[pal]; g = dib[pal + 1]; r = dib[pal + 2];
        }
      }
      rgba[dst] = r;
      rgba[dst + 1] = g;
      rgba[dst + 2] = b;
      rgba[dst + 3] = a;
    }
  }

  return { width: width, height: height, rgba: rgba, bpp: bpp };
}

/**
 * 解析一个 ANI 文件，得到按播放顺序展开的帧、每帧延时与热点。
 * @param {Buffer} buf ANI 文件字节
 * @param {string} filePath 仅用于报错信息
 * @returns {{width: number, height: number, hotspotX: number, hotspotY: number,
 *            frames: Array<Buffer>, delays: Array<number>, uniqueFrames: number, bpp: number}}
 */
function parseAni(buf, filePath) {
  if (fourCC(buf, 0, 4) !== 'RIFF' || fourCC(buf, 8, 12) !== 'ACON') {
    throw new Error(filePath + ': 不是 RIFF/ACON 动画光标');
  }

  let animHeader = null;
  let rates = null;
  let sequence = null;
  const frames = [];

  eachChunk(buf, 12, buf.length, function visit(id, size, body) {
    if (id === 'anih') {
      animHeader = {
        frameCount: u32(buf, body + 4),
        stepCount: u32(buf, body + 8),
        rate: u32(buf, body + 28),
        scale: u32(buf, body + 32)
      };
    } else if (id === 'rate') {
      rates = [];
      for (let i = 0; i + 4 <= size; i += 4) {
        rates.push(u32(buf, body + i));
      }
    } else if (id.trim() === 'seq') {
      // RIFF 块 id 定长 4 字节，短 id 用空格右补齐：'seq' 实际存成 'seq '。
      // 用严格相等 'seq' 会漏掉这个块，导致动画退回朴素顺序、丢失回摆帧。
      // 这里只 trim 尾部空白再比较，body 里是 uint32 序列，不是 ASCII，不能拿 body 判类型。
      sequence = [];
      for (let i = 0; i + 4 <= size; i += 4) {
        sequence.push(u32(buf, body + i));
      }
    } else if (id === 'LIST' && fourCC(buf, body, body + 4) === 'fram') {
      // fram body:'fram'(4) + N 个 icon 子块；每个子块 = 一帧
      eachChunk(buf, body + 4, body + size, function visitFrame(subId, subSize, subBody) {
        if (subId !== 'icon') {
          return;
        }
        const dir = subBody;
        const count = u16(buf, dir + 4);
        for (let i = 0; i < count; i += 1) {
          const entry = dir + 6 + i * 16;
          const hotspotX = u16(buf, entry + 4);
          const hotspotY = u16(buf, entry + 6);
          const dibSize = u32(buf, entry + 8);
          const dibOffset = u32(buf, entry + 12);
          const dibStart = dir + dibOffset;
          if (dibStart + dibSize > buf.length) {
            throw new Error(filePath + ': 第 ' + i + ' 帧 DIB 越界');
          }
          const image = decodeDib(buf.slice(dibStart, dibStart + dibSize));
          frames.push({
            rgba: image.rgba,
            width: image.width,
            height: image.height,
            hotspotX: hotspotX,
            hotspotY: hotspotY,
            bpp: image.bpp
          });
        }
      });
    }
  });

  if (!animHeader) {
    throw new Error(filePath + ': 缺少 anih 动画头');
  }
  if (frames.length === 0) {
    throw new Error(filePath + ': 未解析到任何帧');
  }

  // nSteps 是播放步数，可能大于唯一帧数（如 default: 3 帧 / 5 步，seq=[0,1,2,1,0]）。
  // APNG 必须按 seq 展开，否则"回摆"动画会变成单向循环。
  const stepCount = animHeader.stepCount > 0 ? animHeader.stepCount : frames.length;
  const order = [];
  for (let step = 0; step < stepCount; step += 1) {
    if (sequence && sequence.length > 0) {
      const index = sequence[step % sequence.length];
      order.push(index < frames.length ? index : 0);
    } else {
      order.push(step % frames.length);
    }
  }

  // 延时优先取 rate 块；没有 rate 时按 anih 的 rate/scale 换算：1000*scale/rate 毫秒。
  // 实测 rate=10 scale=1 → 100ms，与合理默认值一致。
  // 只钳制到 [1,5000]：保留 rate 块里的 5ms 这类快帧（APNG delay_num 是 uint16，
  // 5ms 完全合法，浏览器会按自身刷新率播放），下限 1 仅防 0 值，上限 5000 防畸形值。
  let fallbackMs = 100;
  if (animHeader.rate > 0 && animHeader.scale > 0) {
    const computed = Math.round(1000 * animHeader.scale / animHeader.rate);
    if (computed > 0) {
      fallbackMs = computed;
    }
  }
  const delays = [];
  for (let step = 0; step < stepCount; step += 1) {
    let ms = (rates && rates[step] > 0) ? rates[step] : fallbackMs;
    if (!(ms > 0)) {
      ms = 100;
    }
    if (ms < 1) {
      ms = 1;
    }
    if (ms > 5000) {
      ms = 5000;
    }
    delays.push(ms);
  }

  // CSS 的 cursor 热点是全图一个值：所有帧热点应当一致，取第一帧；
  // 若读到越界值（畸形文件）则退化到 0 0，但绝不对正常文件硬编码。
  let hotspotX = frames[0].hotspotX;
  let hotspotY = frames[0].hotspotY;
  if (hotspotX < 0 || hotspotX >= frames[0].width
      || hotspotY < 0 || hotspotY >= frames[0].height) {
    hotspotX = 0;
    hotspotY = 0;
  }

  const expanded = order.map(function pick(index) {
    return frames[index].rgba;
  });

  return {
    width: frames[0].width,
    height: frames[0].height,
    hotspotX: hotspotX,
    hotspotY: hotspotY,
    frames: expanded,
    delays: delays,
    uniqueFrames: frames.length,
    bpp: frames[0].bpp
  };
}

/* -------------------------- APNG 编码 -------------------------- */

/** CRC-32 查表（PNG 规范，多项式 0xEDB88320） */
const CRC_TABLE = (function buildCrcTable() {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c;
  }
  return table;
})();

/** @returns {number} CRC-32 无符号值 */
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  }
  return (c ^ 0xFFFFFFFF) >>> 0;
}

/** 组装一个 PNG 块：长度(4)+类型(4)+数据+CRC(4) */
function makeChunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.slice(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** fcTL：声明一帧的位置、尺寸、延时、处置方式 */
function makeFrameControl(sequenceNumber, width, height, delayMs) {
  const data = Buffer.alloc(26);
  data.writeUInt32BE(sequenceNumber, 0);
  data.writeUInt32BE(width, 4);
  data.writeUInt32BE(height, 8);
  data.writeUInt32BE(0, 12); // x_offset
  data.writeUInt32BE(0, 16); // y_offset
  data.writeUInt16BE(delayMs, 20); // delay_num
  data.writeUInt16BE(1000, 22); // delay_den → delayMs/1000 秒
  data[24] = 0; // dispose_op: NONE（每帧都是完整画面）
  data[25] = 0; // blend_op: SOURCE（直接覆盖，不叠加）
  return makeChunk('fcTL', data);
}

/** 给 RGBA 每行加 PNG filter byte(0=none)，再 deflate */
function compressFrame(rgba, width, height) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let row = 0; row < height; row += 1) {
    raw[row * (stride + 1)] = 0;
    rgba.copy(raw, row * (stride + 1) + 1, row * stride, (row + 1) * stride);
  }
  return zlib.deflateSync(raw, { level: 9 });
}

/**
 * 生成 APNG：签名 + IHDR + acTL + (fcTL+IDAT / fcTL+fdAT)*N + IEND。
 * sequence_number 由 fcTL 与 fdAT 共享并严格递增（IDAT 不占号）。
 * @returns {Buffer} 完整 PNG/APNG 文件
 */
function buildApng(animation) {
  const width = animation.width;
  const height = animation.height;
  const chunks = [Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])];

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  chunks.push(makeChunk('IHDR', ihdr));

  const actl = Buffer.alloc(8);
  actl.writeUInt32BE(animation.frames.length, 0);
  actl.writeUInt32BE(0, 4); // 无限循环
  chunks.push(makeChunk('acTL', actl));

  let sequenceNumber = 0;
  for (let i = 0; i < animation.frames.length; i += 1) {
    chunks.push(makeFrameControl(sequenceNumber, width, height, animation.delays[i]));
    sequenceNumber += 1;
    const compressed = compressFrame(animation.frames[i], width, height);
    if (i === 0) {
      chunks.push(makeChunk('IDAT', compressed));
    } else {
      const frameData = Buffer.alloc(4 + compressed.length);
      frameData.writeUInt32BE(sequenceNumber, 0);
      compressed.copy(frameData, 4);
      chunks.push(makeChunk('fdAT', frameData));
      sequenceNumber += 1;
    }
  }

  chunks.push(makeChunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(chunks);
}

/* ---------------------------- 主流程 ---------------------------- */

function main() {
  const sourceInput = process.argv[2] || DEFAULT_SOURCE;
  const outputInput = process.argv[3] || DEFAULT_OUTPUT;
  const sourceDir = toNativePath(sourceInput);
  const outputDir = path.isAbsolute(outputInput)
    ? toNativePath(outputInput)
    : path.resolve(process.cwd(), toNativePath(outputInput));

  if (!fs.existsSync(sourceDir)) {
    console.error('源目录不存在: ' + sourceDir);
    process.exitCode = 1;
    return;
  }
  // 幂等：输出目录已存在就覆盖同名文件，不报错
  fs.mkdirSync(outputDir, { recursive: true });

  const manifest = {
    version: 1,
    generatedAt: new Date().toISOString(),
    sourceDir: sourceInput,
    note: '热点来自 ANI 内嵌 CUR 的 ICONDIRENTRY；APNG 帧按 seq/rate 展开，首帧为完整画面。',
    cursors: []
  };

  console.log('源目录: ' + sourceDir);
  console.log('输出目录: ' + outputDir);

  for (let i = 0; i < CURSOR_NAMES.length; i += 1) {
    const name = CURSOR_NAMES[i];
    const sourceFile = 'sophie2_' + name + '.ani';
    const outputFile = 'sophie2_' + name + '.png';
    const sourcePath = path.join(sourceDir, sourceFile);
    if (!fs.existsSync(sourcePath)) {
      console.error('  缺少源文件: ' + sourceFile);
      process.exitCode = 1;
      continue;
    }
    const animation = parseAni(fs.readFileSync(sourcePath), sourcePath);
    const png = buildApng(animation);
    fs.writeFileSync(path.join(outputDir, outputFile), png);

    manifest.cursors.push({
      name: name,
      file: outputFile,
      width: animation.width,
      height: animation.height,
      hotspotX: animation.hotspotX,
      hotspotY: animation.hotspotY,
      frameCount: animation.frames.length,
      uniqueFrameCount: animation.uniqueFrames,
      bitDepth: animation.bpp,
      delays: animation.delays
    });

    console.log('  ' + outputFile + ' | ' + animation.width + 'x' + animation.height
      + ' | 热点(' + animation.hotspotX + ',' + animation.hotspotY + ')'
      + ' | ' + animation.frames.length + ' 帧 | ' + png.length + ' bytes');
  }

  fs.writeFileSync(
    path.join(outputDir, 'manifest.json'),
    JSON.stringify(manifest, null, 2) + '\n'
  );
  console.log('已写入 manifest.json（' + manifest.cursors.length + ' 个光标）');
}

if (require.main === module) {
  main();
}

module.exports = {
  CURSOR_NAMES: CURSOR_NAMES,
  toNativePath: toNativePath,
  parseAni: parseAni,
  decodeDib: decodeDib,
  buildApng: buildApng,
  crc32: crc32
};
