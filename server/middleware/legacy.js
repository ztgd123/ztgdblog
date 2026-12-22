'use strict';

const db = require('../db');
const slug = require('../slug');
const logger = require('../logger');
















const DEFAULT_LEGACY = Object.freeze({
  '/feed/': '/rss.xml',
  '/category/<slug>/feed': '/rss.xml',
  '/shuoshuo': '/notes',
  '/posts': '/articles',
  
  
  '/categories': '/articles'
});

let cachedMap = DEFAULT_LEGACY;
let cachedAt = 0;
const CACHE_MS = 5 * 60 * 1000;

async function legacyMap() {
  const now = Date.now();
  if (now - cachedAt < CACHE_MS) return cachedMap;
  try {
    const [rows] = await db.query("SELECT value FROM config WHERE cfg_key IN (?, ?) LIMIT 2", [
      'legacy_redirects', 'legacyRedirects'
    ]);
    for (const row of rows) {
      const parsed = typeof row.value === 'string' ? JSON.parse(row.value) : row.value;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        cachedMap = parsed;
        break;
      }
    }
  } catch (err) {
    
    logger.warn('读取 legacy_redirects 失败，沿用缓存', err.message);
  }
  cachedAt = now;
  return cachedMap;
}


function resetCache() {
  cachedAt = 0;
  cachedMap = DEFAULT_LEGACY;
}



const STATIC_PREFIXES = [
  '/', '/articles', '/recent', '/notice', '/topics', '/notes', '/archive', '/about',
  '/links', '/friends', '/footprints', '/albums', '/search', '/category', '/tag', '/admin', '/rss.xml'
];





async function routeExists(pathname) {
  const path = String(pathname || '').split('?')[0];
  if (STATIC_PREFIXES.indexOf(path) >= 0) return true;
  if (STATIC_PREFIXES.some((prefix) => prefix !== '/' && path.indexOf(`${prefix}/`) === 0)) return true;

  try {
    if (/^\/\d{4}\/\d{2}\/\d{2}\/.+$/.test(path)) {
      const urlKey = slug.decodeUrlKey(path.replace(/^\/+/, ''));
      const article = await require('../services/articleService').findPublished(urlKey);
      if (article) return true;
      
      const tail = urlKey.split('/').pop();
      const [rows] = await db.query(
        'SELECT 1 FROM article WHERE slug = ? AND status = ? LIMIT 1',
        [tail, 'published']
      );
      return rows.length > 0;
    }
    if (/^\/category\/[^/]+$/.test(path)) {
      const [rows] = await db.query('SELECT 1 FROM category WHERE slug = ? LIMIT 1', [
        slug.decodeUrlKey(path.split('/').pop())
      ]);
      return rows.length > 0;
    }
    if (/^\/tag\/[^/]+$/.test(path)) {
      const [rows] = await db.query('SELECT 1 FROM tag WHERE slug = ? LIMIT 1', [
        slug.decodeUrlKey(path.split('/').pop())
      ]);
      return rows.length > 0;
    }
  } catch (err) {
    logger.warn('路由存在性查询失败，按存在处理', err.message);
    return true;
  }
  return false;
}


async function redirect(req, res, next) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const raw = req.originalUrl || req.url || '';
  if (/^\/(api|assets|uploads)(\/|$|\?)/.test(raw)) return next();

  try {
    const qIdx = raw.indexOf('?');
    const pathname = qIdx >= 0 ? raw.slice(0, qIdx) : raw;
    const query = qIdx >= 0 ? raw.slice(qIdx) : '';

    
    const wpMatch = query.match(/[?&]p=(\d+)/);
    if (pathname === '/' && wpMatch) {
      return res.redirect(301, '/articles');
    }

    const map = await legacyMap();
    for (const key of Object.keys(map)) {
      const target = map[key];
      if (key.indexOf('<slug>') >= 0) {
        const pattern = '^' + key.replace('<slug>', '([^/]+)').replace(/\//g, '\\/') + '/?$';
        const matched = pathname.match(new RegExp(pattern));
        if (matched) return res.redirect(301, target);
      } else if (pathname.replace(/\/+$/, '') === key.replace(/\/+$/, '')) {
        return res.redirect(301, target);
      }
    }

    const canonical = slug.needs301(raw);
    if (canonical) return res.redirect(301, canonical);
  } catch (err) {
    logger.warn('旧链判定失败，放行原请求', err.message);
  }
  return next();
}

module.exports = { redirect, routeExists, resetCache, DEFAULT_LEGACY };
