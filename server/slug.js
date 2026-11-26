'use strict';

const errors = require('./errors');

/**
 * 中文 slug / url_key 工具。
 * 存储策略：slug 保留 Unicode 原文（"好久不见"），url_key = YYYY/MM/DD/slug。
 * 对外链接用 encodeURI（保留 / 分隔符），所以老站 /2026/10/12/好久不见 的百分比编码形式天然同构。
 */

function pad2(n) {
  return String(n).padStart(2, '0');
}

/** 清洗尾段：中文原样保留，路径分隔符与空白转连字符，去掉控制字符 */
function normalizeSlug(input) {
  let s = String(input === null || input === undefined ? '' : input).trim();
  // 控制字符不可见且会污染唯一键，直接剔除
  s = s.replace(/[\u0000-\u001f\u007f]/g, '');
  s = s.replace(/[\\/]+/g, '-');
  s = s.replace(/[\s\u3000]+/g, '-');
  s = s.replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '');
  return s;
}

/** 统一按 UTC 取年月日：DB 存 UTC，若按本地时区切分会在东八区错一天 */
function dateParts(dateInput) {
  let date;
  if (dateInput instanceof Date) {
    date = dateInput;
  } else if (typeof dateInput === 'number') {
    date = new Date(dateInput);
  } else {
    const raw = String(dateInput || '').trim().replace(' ', 'T');
    if (!raw) throw errors.badRequest('发布时间不能为空');
    // 没带时区符号的 ISO 串按 UTC 解释，与 DB 的 DATETIME(UTC) 语义对齐
    const withZone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(raw) ? raw : `${raw}Z`;
    date = new Date(withZone);
  }
  if (Number.isNaN(date.getTime())) throw errors.badRequest('发布时间格式不合法');
  return {
    year: String(date.getUTCFullYear()),
    month: pad2(date.getUTCMonth() + 1),
    day: pad2(date.getUTCDate())
  };
}

/** 生成规范 url_key；slug 为空视为参数错误，避免落库出 "2026/10/12/" 这种残键 */
function buildUrlKey(date, slug) {
  const tail = normalizeSlug(slug);
  if (!tail) throw errors.badRequest('slug 不能为空');
  const parts = dateParts(date);
  return `${parts.year}/${parts.month}/${parts.day}/${tail}`;
}

/**
 * url_key 冲突时追加 -2、-3 …。
 * exists 是同步或异步谓词，由调用方查 uk_url_key；直接查 DB 而不是在内存里记数，
 * 保证进程重启后也不会算出同一个后缀（导入幂等的关键）。
 */
async function dedupe(urlKey, exists) {
  if (typeof exists !== 'function') return urlKey;
  let candidate = urlKey;
  for (let n = 2; n <= 999; n += 1) {
    const taken = await exists(candidate);
    if (!taken) return candidate;
    candidate = `${urlKey}-${n}`;
  }
  throw errors.conflict('同名 slug 过多，请换一个标题');
}

/** 对外发布路径：encodeURI 编码中文与空格但保留 /，query 里的 # ? 手动编码 */
function publicUrl(urlKey) {
  const clean = String(urlKey || '').replace(/^\/+/, '');
  return `/${encodeURI(clean).replace(/#/g, '%23').replace(/\?/g, '%3F')}`;
}

function decodeUrlKey(urlKey) {
  try {
    return decodeURIComponent(String(urlKey || ''));
  } catch (err) {
    return String(urlKey || '');
  }
}

/** Router 用：判断是否是文章详情路径，供静态前缀路由优先匹配 */
function isArticlePath(pathname) {
  return /^\/\d{4}\/\d{2}\/\d{2}\/.+$/.test(String(pathname || ''));
}

/**
 * 301 规范化判定。返回应跳转的路径（含 query），无需跳转返回 null。
 * 处理三类：重复斜杠、尾斜杠、百分号编码异常（双重编码 / %2F）。
 * 双重编码可能套了多层，循环解码到稳定再统一 encodeURI，一次跳到最终形态，不让浏览器跳多次。
 */
function needs301(rawUrl) {
  const raw = String(rawUrl || '');
  const qIdx = raw.indexOf('?');
  const pathname = qIdx >= 0 ? raw.slice(0, qIdx) : raw;
  const query = qIdx >= 0 ? raw.slice(qIdx) : '';

  let path = pathname;
  const collapsed = path.replace(/\/{2,}/g, '/');
  if (collapsed !== path) path = collapsed;

  if (path.length > 1 && /\/+$/.test(path)) path = path.replace(/\/+$/, '');

  if (/%/i.test(path)) {
    let current = path;
    let decoded = path;
    for (let i = 0; i < 3; i += 1) {
      let next;
      try {
        next = decodeURIComponent(current);
      } catch (err) {
        break; // 非法百分号序列交给上层 404，不要瞎跳
      }
      if (next === current) break;
      decoded = next;
      current = next;
    }
    const canonical = `/${encodeURI(decoded.replace(/^\/+/, '')).replace(/#/g, '%23').replace(/\?/g, '%3F')}`;
    if (canonical !== path) path = canonical;
  }

  return path === pathname ? null : `${path}${query}`;
}

module.exports = {
  normalizeSlug,
  dateParts,
  buildUrlKey,
  dedupe,
  publicUrl,
  decodeUrlKey,
  isArticlePath,
  needs301
};
