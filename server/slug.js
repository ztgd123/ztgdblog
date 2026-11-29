'use strict';

const errors = require('./errors');







function pad2(n) {
  return String(n).padStart(2, '0');
}


function normalizeSlug(input) {
  let s = String(input === null || input === undefined ? '' : input).trim();
  
  s = s.replace(/[\u0000-\u001f\u007f]/g, '');
  s = s.replace(/[\\/]+/g, '-');
  s = s.replace(/[\s\u3000]+/g, '-');
  s = s.replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '');
  return s;
}


function dateParts(dateInput) {
  let date;
  if (dateInput instanceof Date) {
    date = dateInput;
  } else if (typeof dateInput === 'number') {
    date = new Date(dateInput);
  } else {
    const raw = String(dateInput || '').trim().replace(' ', 'T');
    if (!raw) throw errors.badRequest('发布时间不能为空');
    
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


function buildUrlKey(date, slug) {
  const tail = normalizeSlug(slug);
  if (!tail) throw errors.badRequest('slug 不能为空');
  const parts = dateParts(date);
  return `${parts.year}/${parts.month}/${parts.day}/${tail}`;
}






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


function isArticlePath(pathname) {
  return /^\/\d{4}\/\d{2}\/\d{2}\/.+$/.test(String(pathname || ''));
}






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
        break; 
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
