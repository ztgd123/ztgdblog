'use strict';







































const fs = require('fs');
const path = require('path');
const zlib = require('zlib');


const CURSOR_NAMES = [
  'default', 'wait', 'help', 'text', 'link', 'forbid', 'cross', 'move',
  'x', 'y', 'plus', 'minus', 'background'
];

const DEFAULT_SOURCE = '/a/004OtherFiles/sophie2_cursor';
const DEFAULT_OUTPUT = 'assets/cursors';







function toNativePath(input) {
  const matched = /^\/([A-Za-z])\/(.*)$/.exec(input);
  if (matched) {
    return matched[1].toUpperCase() + ':/' + matched[2];
  }
  return input;
}


function u16(buf, off) {
  return buf.readUInt16LE(off);
}


function u32(buf, off) {
  return buf.readUInt32LE(off);
}


function fourCC(buf, start, end) {
  return buf.toString('ascii', start, end);
}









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
  
  const height = totalHeight / 2;

  
  let paletteEntries = 0;
  if (bpp <= 8) {
    const colorsUsed = u32(dib, 32);
    paletteEntries = colorsUsed === 0 ? (1 << bpp) : colorsUsed;
  }
  const paletteOffset = headerSize;
  const xorOffset = paletteOffset + paletteEntries * 4;
  const rowBytes = (((width * bpp + 31) >> 5) << 2); 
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
    
    const sourceRow = height - 1 - row;
    const xorRow = xorOffset + sourceRow * rowBytes;
    const andRow = andOffset + sourceRow * andRowBytes;
    for (let col = 0; col < width; col += 1) {
      const dst = (row * width + col) * 4;
      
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
      
      
      
      sequence = [];
      for (let i = 0; i + 4 <= size; i += 4) {
        sequence.push(u32(buf, body + i));
      }
    } else if (id === 'LIST' && fourCC(buf, body, body + 4) === 'fram') {
      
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


function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  }
  return (c ^ 0xFFFFFFFF) >>> 0;
}


function makeChunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.slice(4, 8 + data.length)), 8 + data.length);
  return out;
}


function makeFrameControl(sequenceNumber, width, height, delayMs) {
  const data = Buffer.alloc(26);
  data.writeUInt32BE(sequenceNumber, 0);
  data.writeUInt32BE(width, 4);
  data.writeUInt32BE(height, 8);
  data.writeUInt32BE(0, 12); 
  data.writeUInt32BE(0, 16); 
  data.writeUInt16BE(delayMs, 20); 
  data.writeUInt16BE(1000, 22); 
  data[24] = 0; 
  data[25] = 0; 
  return makeChunk('fcTL', data);
}


function compressFrame(rgba, width, height) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let row = 0; row < height; row += 1) {
    raw[row * (stride + 1)] = 0;
    rgba.copy(raw, row * (stride + 1) + 1, row * stride, (row + 1) * stride);
  }
  return zlib.deflateSync(raw, { level: 9 });
}






function buildApng(animation) {
  const width = animation.width;
  const height = animation.height;
  const chunks = [Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])];

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; 
  ihdr[9] = 6; 
  ihdr[10] = 0; 
  ihdr[11] = 0; 
  ihdr[12] = 0; 
  chunks.push(makeChunk('IHDR', ihdr));

  const actl = Buffer.alloc(8);
  actl.writeUInt32BE(animation.frames.length, 0);
  actl.writeUInt32BE(0, 4); 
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
