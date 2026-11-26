'use strict';

const db = require('../db');
const slug = require('../slug');
const logger = require('../logger');

/**
 * 旧链兼容 + SPA 404 状态码判定。
 *
 * 301 分三类：
 *  1. 规范形：尾斜杠 / 重复斜杠 / 双重编码 / %2F —— slug.needs301 一次跳到终点；
 *  2. 固定映射：/shuoshuo -> /notes、/feed/ -> /rss.xml 等，来自 config.legacy_redirects（5 分钟缓存）；
 *  3. 旧 WP 数字永久链：/?p=<id> 统一导流到 /articles。
 *
 * 关于 /?p=<id>：早期设计曾按 article.source + source_id 反查真实文章做精确 301，
 * 但本期不做导入器，文章一律在后台逐篇录入，source/source_id 两列已从表结构删除。
 * 现在没有可靠的 id 映射来源（用 article.id 顶替会跳错文章，比 404 更糟），
 * 所以保留 301 行为本身、只把目标降级为文章列表：老访客点旧链仍能落到站内，不会停在首页。
 *
 * 配置缓存在进程内：每次请求查 config 表不值当；后台改完最多 5 分钟生效，个人站可接受。
 */
const DEFAULT_LEGACY = Object.freeze({
  '/feed/': '/rss.xml',
  '/category/<slug>/feed': '/rss.xml',
  '/shuoshuo': '/notes',
  '/posts': '/articles',
  // 前端只有 /category/<slug> 列表页，没有裸 /category；跳过去会落进 404 视图却返回 200，
  // 所以和 /posts 一样统一导流到 /articles（全部文章页），至少是真实存在的页面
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
    // DB 不可用或配置损坏时用默认值，绝不让旧链 301 变成 500
    logger.warn('读取 legacy_redirects 失败，沿用缓存', err.message);
  }
  cachedAt = now;
  return cachedMap;
}

/** 供测试重置缓存 */
function resetCache() {
  cachedAt = 0;
  cachedMap = DEFAULT_LEGACY;
}

/** 固定前缀路由（存在与否不依赖 DB） */
// 新增前台页面必须同步登记：routeExists 漏掉前缀会让 SPA fallback 返回真实 HTTP 404 状态
const STATIC_PREFIXES = [
  '/', '/articles', '/recent', '/notice', '/topics', '/notes', '/archive', '/about',
  '/links', '/search', '/category', '/tag', '/admin', '/rss.xml'
];

/**
 * 轻量路由存在性判定，供 SPA fallback 设置真实 HTTP 状态。
 * DB 出错时返回 true（fail-open）：宁可让前端渲染 404 视图，也不要在数据库抖动时整站 404。
 */
async function routeExists(pathname) {
  const path = String(pathname || '').split('?')[0];
  if (STATIC_PREFIXES.indexOf(path) >= 0) return true;
  if (STATIC_PREFIXES.some((prefix) => prefix !== '/' && path.indexOf(`${prefix}/`) === 0)) return true;

  try {
    if (/^\/\d{4}\/\d{2}\/\d{2}\/.+$/.test(path)) {
      const urlKey = slug.decodeUrlKey(path.replace(/^\/+/, ''));
      const article = await require('../services/articleService').findPublished(urlKey);
      if (article) return true;
      // 尾段可能带 -2/-3 去重后缀；by-path 已按 url_key 精确查，"slug" 字段兜底查一次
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

/** 301 重定向中间件；只处理 GET 页面请求，API/静态资源一律放行 */
async function redirect(req, res, next) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const raw = req.originalUrl || req.url || '';
  if (/^\/(api|assets|uploads)(\/|$|\?)/.test(raw)) return next();

  try {
    const qIdx = raw.indexOf('?');
    const pathname = qIdx >= 0 ? raw.slice(0, qIdx) : raw;
    const query = qIdx >= 0 ? raw.slice(qIdx) : '';

    // /?p=<WP post id>：无 id 映射来源，统一导流到文章列表（详见文件头注释）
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
