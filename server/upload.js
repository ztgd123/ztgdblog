'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');

const config = require('./config');
const errors = require('./errors');

/**
 * 上传：multer 只用 memoryStorage，落盘自己写。
 * 原因：磁盘模式在 fileFilter 之后才写文件，无法先读字节做魔数校验；
 * memoryStorage 能先看 buffer 再决定是否落盘，双白名单才真正有效。
 */

const memoryStorage = multer.memoryStorage();

/** 扩展名白名单：扩展名只是第一道门，真正的裁判是下面的魔数检测 */
function makeFileFilter(exts, label) {
  return function fileFilter(req, file, cb) {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (exts.indexOf(ext) === -1) {
      return cb(errors.payloadTooLarge(`只允许上传 ${label} 文件`));
    }
    return cb(null, true);
  };
}

const imageFilter = makeFileFilter(config.allowedImageExt, '图片(jpg/png/webp/gif)');

const imageUpload = multer({
  storage: memoryStorage,
  limits: { fileSize: config.upload.maxBytes, files: 1 },
  fileFilter: imageFilter
});

/** 按文件头识别真实格式；返回规范扩展名，识别不出返回 null */
function detectImageExt(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.alloc(0);
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return '.jpg';
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
      && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) return '.png';
  if (buf.length >= 6 && buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return '.gif';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF'
      && buf.toString('ascii', 8, 12) === 'WEBP') return '.webp';
  return null;
}

/**
 * 校验并落盘。文件名用 randomBytes(16).toString('hex')：
 * 既不保留用户原始文件名（防目录穿越/覆盖），也不会像 uuid v4 那样依赖 Node 14.17+ 的 API。
 */
function saveUploadedFile(file, subdir) {
  if (!file || !file.buffer) throw errors.badRequest('没有收到文件');

  const declaredExt = path.extname(file.originalname || '').toLowerCase();
  const realExt = detectImageExt(file.buffer);
  if (!realExt) throw errors.payloadTooLarge('无法识别的图片格式');
  // .jpeg 与 .jpg 等价，其余必须一致，防止"扩展名 png、内容 jpg"绕过检测
  const compatible = realExt === declaredExt
    || (realExt === '.jpg' && declaredExt === '.jpeg');
  if (!compatible) throw errors.payloadTooLarge('图片扩展名与实际格式不符');

  const safeSubdir = /^[a-z0-9_-]{1,32}$/i.test(String(subdir || '')) ? String(subdir) : 'images';
  const dir = path.join(config.upload.dir, safeSubdir);
  fs.mkdirSync(dir, { recursive: true });

  const filename = `${crypto.randomBytes(16).toString('hex')}${realExt}`;
  fs.writeFileSync(path.join(dir, filename), file.buffer, { flag: 'wx' });

  return {
    url: `/uploads/${safeSubdir}/${filename}`,
    filename,
    bytes: file.buffer.length
  };
}

module.exports = {
  imageUpload,
  imageFilter,
  detectImageExt,
  saveUploadedFile
};
