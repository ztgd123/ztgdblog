'use strict';

/**
 * 缓存与安全响应头。
 * 策略：API 永不缓存（后台数据、限流计数都要实时）；静态资源走协商缓存 no-cache，
 * 每次都向服务器验证、靠 ETag 判定 304/200，改版即时生效且无需访客手动清缓存；
 * RSS 缓存 5 分钟，兼顾老读者抓取与服务端压力；上传文件名不可变故可长缓存。
 */

function apiNoStore(req, res, next) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
}

function rssShortCache(req, res, next) {
  res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=60');
  next();
}

/** 供 express.static 的 setHeaders 回调使用；assets 一律走协商缓存 */
function setStaticHeaders(res, filePath) {
  // assets 下的 JS/CSS/图片改版频繁：若用强缓存（max-age），访客会拿到旧文件且必须手动清缓存。
  // no-cache 不是"不缓存"，而是每次请求都向服务器验证：配合 ETag，未变更回 304 不重下载，
  // 文件一改就回 200 新内容。这样既杜绝陈旧缓存、改版即时生效，又不浪费带宽。
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (/\.(css|js)$/i.test(filePath)) {
    res.setHeader('Vary', 'Accept-Encoding');
  }
}

/** 上传文件：文件名是 randomBytes 生成的，天然不可变，可长缓存 */
function setUploadHeaders(res, filePath) {
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.setHeader('X-Content-Type-Options', 'nosniff');
}

function globalHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  // 内联 SVG 滤镜与脚本都不需要跨源嵌入，直接关掉点击劫持面
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
}

module.exports = {
  apiNoStore,
  rssShortCache,
  setStaticHeaders,
  setUploadHeaders,
  globalHeaders
};
