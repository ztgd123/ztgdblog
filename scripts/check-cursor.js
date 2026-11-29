'use strict';






















const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..');
const CURSORS_DIR = path.join(ROOT, 'assets', 'cursors');
const CSS_FILE = path.join(ROOT, 'assets', 'css', 'cursors.css');
const INDEX_FILE = path.join(ROOT, 'index.html');

const SOURCE_DIR = 'A:/004OtherFiles/sophie2_cursor';

const EXPECTED_NAMES = [
  'default', 'wait', 'help', 'text', 'link', 'forbid', 'cross', 'move',
  'x', 'y', 'plus', 'minus', 'background'
];



const SOURCE_BASELINE = {
  'sophie2_background.ani': { size: 11354, mtime: 1665685616000 },
  'sophie2_cross.ani': { size: 2364, mtime: 1665731492000 },
  'sophie2_default.ani': { size: 6914, mtime: 1665587300000 },
  'sophie2_forbid.ani': { size: 2366, mtime: 1665731528000 },
  'sophie2_help.ani': { size: 2364, mtime: 1665683842000 },
  'sophie2_link.ani': { size: 18086, mtime: 1665684890000 },
  'sophie2_minus.ani': { size: 2364, mtime: 1665731454000 },
  'sophie2_move.ani': { size: 11376, mtime: 1665731256000 },
  'sophie2_plus.ani': { size: 2364, mtime: 1665731478000 },
  'sophie2_text.ani': { size: 11376, mtime: 1665684090000 },
  'sophie2_wait.ani': { size: 18086, mtime: 1665683666000 },
  'sophie2_x.ani': { size: 2360, mtime: 1665731420000 },
  'sophie2_y.ani': { size: 2360, mtime: 1665731400000 }
};

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);

let passed = 0;
let failed = 0;

function ok(message) {
  passed += 1;
  console.log('  [PASS] ' + message);
}

function bad(message) {
  failed += 1;
  console.error('  [FAIL] ' + message);
}

function section(title) {
  console.log('\n=== ' + title + ' ===');
}






function parsePngChunks(buf) {
  const chunks = [];
  let offset = 8; 
  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    if (offset + 12 + length > buf.length) {
      throw new Error('块 ' + type + ' 数据越界');
    }
    const data = buf.slice(offset + 8, offset + 8 + length);
    const crc = buf.readUInt32BE(offset + 8 + length);
    chunks.push({ type: type, data: data, crc: crc, crcOk: verifyCrc(type, data, crc) });
    offset += 12 + length;
    if (type === 'IEND') {
      break;
    }
  }
  return chunks;
}


function verifyCrc(type, data, expected) {
  const table = verifyCrc.table || (function build() {
    const t = new Int32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) {
        c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      }
      t[n] = c;
    }
    return t;
  }());
  verifyCrc.table = table;
  let c = 0xFFFFFFFF;
  const first = Buffer.from(type, 'ascii');
  c = updateCrc(c, first, table);
  c = updateCrc(c, data, table);
  return ((c ^ 0xFFFFFFFF) >>> 0) === expected;
}

function updateCrc(crc, buf, table) {
  let c = crc;
  for (let i = 0; i < buf.length; i += 1) {
    c = table[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  }
  return c;
}





function inspectApng(buf) {
  const result = {
    acTL: 0, frameCount: 0, fcTL: 0, fdAT: 0,
    idatInflatable: false, firstFrameOpaque: false, errors: []
  };
  if (buf.length < 8 || !buf.slice(0, 8).equals(PNG_SIGNATURE)) {
    result.errors.push('PNG 签名错误');
    return result;
  }
  let chunks;
  try {
    chunks = parsePngChunks(buf);
  } catch (err) {
    result.errors.push('块解析失败: ' + err.message);
    return result;
  }

  const badCrc = chunks.filter(function pick(chunk) { return !chunk.crcOk; });
  if (badCrc.length) {
    result.errors.push(badCrc.length + ' 个块 CRC 校验失败');
  }

  const ihdr = chunks.filter(function pick(chunk) { return chunk.type === 'IHDR'; });
  if (ihdr.length !== 1 || ihdr[0].data.length !== 13) {
    result.errors.push('IHDR 缺失或长度错误');
  }

  const actl = chunks.filter(function pick(chunk) { return chunk.type === 'acTL'; });
  if (actl.length !== 1) {
    result.errors.push('acTL 数量=' + actl.length + '（应为 1）');
  } else {
    result.acTL = 1;
    result.frameCount = actl[0].data.readUInt32BE(0);
  }

  result.fcTL = chunks.filter(function pick(chunk) { return chunk.type === 'fcTL'; }).length;
  result.fdAT = chunks.filter(function pick(chunk) { return chunk.type === 'fdAT'; }).length;
  const idat = chunks.filter(function pick(chunk) { return chunk.type === 'IDAT'; });
  if (idat.length !== 1) {
    result.errors.push('IDAT 数量=' + idat.length + '（应为 1）');
  }
  const iend = chunks.filter(function pick(chunk) { return chunk.type === 'IEND'; });
  if (iend.length !== 1) {
    result.errors.push('IEND 数量=' + iend.length + '（应为 1）');
  }

  
  const firstFctlIndex = chunks.findIndex(function pick(chunk) { return chunk.type === 'fcTL'; });
  const idatIndex = chunks.findIndex(function pick(chunk) { return chunk.type === 'IDAT'; });
  if (firstFctlIndex < 0 || idatIndex < 0 || firstFctlIndex > idatIndex) {
    result.errors.push('首帧 fcTL 未在 IDAT 之前');
  }

  
  if (idat.length === 1 && ihdr.length === 1) {
    const width = ihdr[0].data.readUInt32BE(0);
    const height = ihdr[0].data.readUInt32BE(4);
    try {
      const raw = zlib.inflateSync(idat[0].data);
      result.idatInflatable = true;
      const stride = width * 4;
      if (raw.length !== (stride + 1) * height) {
        result.errors.push('首帧解压长度=' + raw.length + '，期望=' + ((stride + 1) * height));
      } else {
        
        for (let row = 0; row < height && !result.firstFrameOpaque; row += 1) {
          const base = row * (stride + 1) + 1;
          for (let i = 3; i < stride; i += 4) {
            if (raw[base + i] !== 0) {
              result.firstFrameOpaque = true;
              break;
            }
          }
        }
        if (!result.firstFrameOpaque) {
          result.errors.push('首帧全透明（Chrome 下会变成隐形光标）');
        }
      }
    } catch (err) {
      result.errors.push('IDAT 解压失败: ' + err.message);
    }
  }

  return result;
}







function eachRiffChunk(buf, start, end, visit) {
  let offset = start;
  while (offset + 8 <= end) {
    const id = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (body + size > end) {
      break;
    }
    visit(id, size, body);
    offset = body + size + (size % 2);
  }
}






function readAniFrames(buf) {
  let seq = null;
  const uniqueFrames = [];
  eachRiffChunk(buf, 12, buf.length, function visit(id, size, body) {
    
    if (id.trim() === 'seq') {
      seq = [];
      for (let i = 0; i + 4 <= size; i += 4) {
        seq.push(buf.readUInt32LE(body + i));
      }
    } else if (id === 'LIST' && buf.toString('ascii', body, body + 4) === 'fram') {
      eachRiffChunk(buf, body + 4, body + size, function visitFrame(subId, subSize, subBody) {
        if (subId !== 'icon') {
          return;
        }
        const dir = subBody;
        const count = buf.readUInt16LE(dir + 4);
        for (let i = 0; i < count; i += 1) {
          const entry = dir + 6 + i * 16;
          const dibSize = buf.readUInt32LE(entry + 8);
          const dibStart = dir + buf.readUInt32LE(entry + 12);
          uniqueFrames.push(decodeDibLite(buf.slice(dibStart, dibStart + dibSize)));
        }
      });
    }
  });
  return { seq: seq, uniqueFrames: uniqueFrames };
}





function decodeDibLite(dib) {
  const headerSize = dib.readUInt32LE(0);
  const width = dib.readInt32LE(4);
  const totalHeight = dib.readInt32LE(8);
  const bpp = dib.readUInt16LE(14);
  const height = totalHeight / 2; 
  let paletteEntries = 0;
  if (bpp <= 8) {
    const used = dib.readUInt32LE(32);
    paletteEntries = used === 0 ? (1 << bpp) : used;
  }
  const paletteOffset = headerSize;
  const xorOffset = paletteOffset + paletteEntries * 4;
  const rowBytes = (((width * bpp + 31) >> 5) << 2);
  const andOffset = xorOffset + rowBytes * height;
  const andRowBytes = (((width + 31) >> 5) << 2);
  const rgba = Buffer.alloc(width * height * 4, 0);
  for (let row = 0; row < height; row += 1) {
    const src = height - 1 - row;
    const xorRow = xorOffset + src * rowBytes;
    const andRow = andOffset + src * andRowBytes;
    for (let col = 0; col < width; col += 1) {
      const dst = (row * width + col) * 4;
      const maskBit = (dib[andRow + (col >> 3)] >> (7 - (col & 7))) & 1;
      let r = 0; let g = 0; let b = 0;
      const a = maskBit ? 0 : 255;
      if (bpp === 32) {
        const p = xorRow + col * 4;
        b = dib[p]; g = dib[p + 1]; r = dib[p + 2];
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
      rgba[dst] = r; rgba[dst + 1] = g; rgba[dst + 2] = b; rgba[dst + 3] = a;
    }
  }
  return rgba;
}







function decodeApngFrames(buf, width, height) {
  const chunks = parsePngChunks(buf);
  const stride = width * 4;
  const frames = [];
  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i];
    let compressed = null;
    if (chunk.type === 'IDAT') {
      compressed = chunk.data;
    } else if (chunk.type === 'fdAT') {
      compressed = chunk.data.slice(4); 
    }
    if (compressed === null) {
      continue;
    }
    const raw = zlib.inflateSync(compressed);
    if (raw.length !== (stride + 1) * height) {
      throw new Error('帧解压长度=' + raw.length + '，期望=' + ((stride + 1) * height));
    }
    const rgba = Buffer.alloc(stride * height, 0);
    for (let row = 0; row < height; row += 1) {
      const src = row * (stride + 1);
      const filter = raw[src];
      const dst = row * stride;
      const prev = dst - stride;
      for (let col = 0; col < stride; col += 1) {
        const x = raw[src + 1 + col];
        const a = col >= 4 ? rgba[dst + col - 4] : 0;
        const b = row > 0 ? rgba[prev + col] : 0;
        const c = (row > 0 && col >= 4) ? rgba[prev + col - 4] : 0;
        let value = x;
        if (filter === 1) {
          value = x + a;
        } else if (filter === 2) {
          value = x + b;
        } else if (filter === 3) {
          value = x + ((a + b) >> 1);
        } else if (filter === 4) {
          
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          const predictor = (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
          value = x + predictor;
        } else if (filter !== 0) {
          throw new Error('未知 PNG filter=' + filter);
        }
        rgba[dst + col] = value & 0xFF;
      }
    }
    frames.push(rgba);
  }
  return frames;
}


function checkFrameOrder(manifest) {
  section('6) 帧播放顺序（独立解码，seq 回摆回归防护）');
  if (!manifest) {
    bad('无 manifest，无法校验帧顺序');
    return;
  }
  for (let i = 0; i < manifest.cursors.length; i += 1) {
    const entry = manifest.cursors[i];
    const sourcePath = path.join(SOURCE_DIR, 'sophie2_' + entry.name + '.ani');
    const pngPath = path.join(CURSORS_DIR, entry.file);
    if (!fs.existsSync(sourcePath) || !fs.existsSync(pngPath)) {
      bad(entry.file + ' 无法校验帧顺序：源 ANI 或 PNG 缺失');
      continue;
    }
    try {
      const ani = readAniFrames(fs.readFileSync(sourcePath));
      const pngBuf = fs.readFileSync(pngPath);
      const apngFrames = decodeApngFrames(pngBuf, entry.width, entry.height);
      if (apngFrames.length !== entry.frameCount) {
        bad(entry.file + ' 解码帧数=' + apngFrames.length + '，manifest=' + entry.frameCount);
        continue;
      }
      
      const orderLabel = ani.seq ? ('seq=[' + ani.seq.join(',') + ']') : '朴素顺序';
      let mismatch = -1;
      for (let step = 0; step < apngFrames.length; step += 1) {
        const frameIndex = ani.seq ? ani.seq[step % ani.seq.length] : step;
        const expected = ani.uniqueFrames[frameIndex];
        if (!expected || !expected.equals(apngFrames[step])) {
          mismatch = step;
          break;
        }
      }
      if (mismatch >= 0) {
        const actualIdx = ani.uniqueFrames.findIndex(function find(f) { return f.equals(apngFrames[mismatch]); });
        const expectedIdx = ani.seq ? ani.seq[mismatch % ani.seq.length] : mismatch;
        bad(entry.file + ' 第 ' + mismatch + ' 帧顺序错误：期望源帧 F' + expectedIdx
          + '，实际 F' + actualIdx + '（' + orderLabel + '）');
      } else {
        ok(entry.file + ' 帧序符合 ' + orderLabel + '（' + apngFrames.length + ' 帧逐像素匹配）');
      }
    } catch (err) {
      bad(entry.file + ' 帧顺序校验异常: ' + err.message);
    }
  }
}


function collectCursorDeclarations(css) {
  const declarations = [];
  
  const regex = /cursor\s*:\s*url\((['"]?)([^'")]+)\1\)\s+(-?\d+)\s+(-?\d+)\s*,\s*([a-zA-Z-]+)/g;
  let match = regex.exec(css);
  while (match !== null) {
    declarations.push({
      url: match[2],
      hx: Number.parseInt(match[3], 10),
      hy: Number.parseInt(match[4], 10),
      keyword: match[5]
    });
    match = regex.exec(css);
  }
  return declarations;
}

function checkManifest() {
  section('1) manifest.json 结构');
  const manifestPath = path.join(CURSORS_DIR, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    bad('缺少 manifest.json');
    return null;
  }
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (err) {
    bad('manifest.json 解析失败: ' + err.message);
    return null;
  }
  if (!manifest.cursors || !Array.isArray(manifest.cursors)) {
    bad('manifest.cursors 不是数组');
    return null;
  }
  if (manifest.cursors.length !== EXPECTED_NAMES.length) {
    bad('manifest 光标数=' + manifest.cursors.length + '（应为 ' + EXPECTED_NAMES.length + '）');
  } else {
    ok('manifest 含 13 个光标条目');
  }
  for (let i = 0; i < EXPECTED_NAMES.length; i += 1) {
    const name = EXPECTED_NAMES[i];
    const entry = manifest.cursors.filter(function pick(item) { return item.name === name; })[0];
    if (!entry) {
      bad('manifest 缺少 ' + name);
      continue;
    }
    if (entry.file !== 'sophie2_' + name + '.png') {
      bad(name + ' 文件名=' + entry.file + '（应为 sophie2_' + name + '.png）');
    }
    if (!(entry.width > 0 && entry.width <= 128 && entry.height > 0 && entry.height <= 128)) {
      bad(name + ' 尺寸非法: ' + entry.width + 'x' + entry.height);
    }
    if (!(entry.hotspotX >= 0 && entry.hotspotX < entry.width
          && entry.hotspotY >= 0 && entry.hotspotY < entry.height)) {
      bad(name + ' 热点越界: (' + entry.hotspotX + ',' + entry.hotspotY + ')');
    }
    if (!(entry.frameCount >= 1)) {
      bad(name + ' 帧数非法: ' + entry.frameCount);
    }
    if (!Array.isArray(entry.delays) || entry.delays.length !== entry.frameCount) {
      bad(name + ' delay 数量与帧数不一致');
    } else {
      for (let d = 0; d < entry.delays.length; d += 1) {
        if (!(entry.delays[d] > 0 && entry.delays[d] <= 65535)) {
          bad(name + ' 第 ' + d + ' 帧 delay 非法: ' + entry.delays[d]);
          break;
        }
      }
    }
  }
  return manifest;
}

function checkApngFiles(manifest) {
  section('2) 13 个 APNG 二进制结构');
  if (!manifest) {
    bad('无 manifest，无法校验 APNG');
    return;
  }
  for (let i = 0; i < manifest.cursors.length; i += 1) {
    const entry = manifest.cursors[i];
    const filePath = path.join(CURSORS_DIR, entry.file);
    if (!fs.existsSync(filePath)) {
      bad('缺少 ' + entry.file);
      continue;
    }
    let info;
    try {
      info = inspectApng(fs.readFileSync(filePath));
    } catch (err) {
      bad(entry.file + ' 检查异常: ' + err.message);
      continue;
    }
    if (info.errors.length) {
      bad(entry.file + ': ' + info.errors.join('; '));
      continue;
    }
    
    if (info.frameCount !== entry.frameCount) {
      bad(entry.file + ' acTL 帧数=' + info.frameCount + '，manifest=' + entry.frameCount);
      continue;
    }
    if (info.fcTL !== entry.frameCount) {
      bad(entry.file + ' fcTL 数量=' + info.fcTL + '，应为 ' + entry.frameCount);
      continue;
    }
    if (info.fdAT !== entry.frameCount - 1) {
      bad(entry.file + ' fdAT 数量=' + info.fdAT + '，应为 ' + (entry.frameCount - 1));
      continue;
    }
    ok(entry.file + ' | ' + entry.frameCount + ' 帧 | 首帧非透明');
  }
}

function checkCss(manifest) {
  section('3) cursors.css 覆盖与兜底');
  if (!fs.existsSync(CSS_FILE)) {
    bad('缺少 assets/css/cursors.css');
    return;
  }
  const css = fs.readFileSync(CSS_FILE, 'utf8');
  const declarations = collectCursorDeclarations(css);
  if (!manifest) {
    bad('无 manifest，无法校验 CSS');
    return;
  }

  const keywordWhitelist = [
    'auto', 'pointer', 'text', 'wait', 'help', 'move', 'crosshair',
    'not-allowed', 'ew-resize', 'ns-resize', 'nwse-resize', 'progress'
  ];

  for (let i = 0; i < manifest.cursors.length; i += 1) {
    const entry = manifest.cursors[i];
    const target = '/assets/cursors/' + entry.file;
    const matches = declarations.filter(function pick(decl) {
      return decl.url.indexOf(entry.file) >= 0;
    });
    if (matches.length === 0) {
      bad('cursors.css 未引用 ' + entry.file);
      continue;
    }
    let valid = false;
    for (let j = 0; j < matches.length; j += 1) {
      const decl = matches[j];
      const hotspotOk = decl.hx === entry.hotspotX && decl.hy === entry.hotspotY;
      const keywordOk = keywordWhitelist.indexOf(decl.keyword) >= 0;
      const pathOk = decl.url === target || decl.url.indexOf(target) >= 0;
      if (hotspotOk && keywordOk && pathOk) {
        valid = true;
        break;
      }
    }
    if (!valid) {
      bad(entry.file + ' 的 CSS 声明热点/路径/关键字兜底不匹配 manifest（热点应为 '
        + entry.hotspotX + ' ' + entry.hotspotY + '）');
    } else {
      ok(entry.file + ' 已映射，热点 ' + entry.hotspotX + ' ' + entry.hotspotY
        + '，关键字兜底齐全');
    }
  }
}

function checkCssLinkChain() {
  section('4) CSS 引入链');
  if (!fs.existsSync(INDEX_FILE)) {
    bad('缺少 index.html');
    return;
  }
  const html = fs.readFileSync(INDEX_FILE, 'utf8');
  if (/cursors\.css/.test(html)) {
    ok('index.html 已引入 cursors.css');
  } else {
    bad('index.html 未引入 cursors.css');
  }
}

function checkSourceAniUntouched() {
  section('5) 源 ANI 未改动（大小 + mtime）');
  const names = Object.keys(SOURCE_BASELINE);
  if (!fs.existsSync(SOURCE_DIR)) {
    bad('源目录不存在: ' + SOURCE_DIR);
    return;
  }
  let allOk = true;
  for (let i = 0; i < names.length; i += 1) {
    const name = names[i];
    const filePath = path.join(SOURCE_DIR, name);
    if (!fs.existsSync(filePath)) {
      bad('源 ANI 丢失: ' + name);
      allOk = false;
      continue;
    }
    const stat = fs.statSync(filePath);
    const expected = SOURCE_BASELINE[name];
    if (stat.size !== expected.size || Math.round(stat.mtimeMs) !== expected.mtime) {
      bad('源 ANI 被改动: ' + name + ' size=' + stat.size + '/' + expected.size
        + ' mtime=' + Math.round(stat.mtimeMs) + '/' + expected.mtime);
      allOk = false;
    }
  }
  if (allOk) {
    ok(names.length + ' 个源 ANI 大小与 mtime 均与基线一致，未被改动');
  }
}

(function main() {
  console.log('========================================');
  console.log(' Sophie2 网站内光标验收');
  console.log('========================================');
  const manifest = checkManifest();
  checkApngFiles(manifest);
  checkCss(manifest);
  checkCssLinkChain();
  checkSourceAniUntouched();
  checkFrameOrder(manifest);
  console.log('\n=== 结果 ===');
  console.log('  PASS=' + passed + '  FAIL=' + failed);
  if (failed > 0) {
    console.error('光标验收未通过');
    process.exitCode = 1;
  } else {
    console.log('光标验收通过');
  }
}());
