'use strict';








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


function setStaticHeaders(res, filePath) {
  
  
  
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (/\.(css|js)$/i.test(filePath)) {
    res.setHeader('Vary', 'Accept-Encoding');
  }
}


function setUploadHeaders(res, filePath) {
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.setHeader('X-Content-Type-Options', 'nosniff');
}

function globalHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  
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
