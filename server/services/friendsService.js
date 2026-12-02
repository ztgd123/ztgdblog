'use strict';

const http = require('http');
const https = require('https');
const db = require('../db');
const logger = require('../logger');

const INTERVAL_MS = 30 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 10000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_CACHE_PER_SOURCE = 50;
const SUMMARY_LIMIT = 200;
const TITLE_LIMIT = 300;
const LIST_LIMIT = 200;

const UPSERT_SQL = 'INSERT INTO friend_post (link_id, title, url, summary, published_at, fetched_at) '
  + 'VALUES (?, ?, ?, ?, ?, ?) '
  + 'ON DUPLICATE KEY UPDATE title = VALUES(title), summary = VALUES(summary), '
  + 'published_at = VALUES(published_at), fetched_at = VALUES(fetched_at)';

const LIST_SQL = 'WITH ranked AS ('
  + ' SELECT p.id, p.link_id, p.title, p.url, p.summary, p.published_at,'
  + ' ROW_NUMBER() OVER (PARTITION BY p.link_id ORDER BY p.published_at DESC, p.id DESC) AS rn'
  + ' FROM friend_post p'
  + ' INNER JOIN link l ON l.id = p.link_id'
  + " WHERE l.status = 'active' AND l.max_posts > 0"
  + ')'
  + ' SELECT r.title, r.url, r.summary, r.published_at, l.name AS source_name,'
  + ' l.logo_url AS source_logo_url, l.logo_text AS source_logo_text'
  + ' FROM ranked r'
  + " INNER JOIN link l ON l.id = r.link_id AND l.status = 'active' AND l.max_posts > 0"
  + ' WHERE r.rn <= l.max_posts'
  + ' ORDER BY r.published_at DESC, r.id DESC'
  + ' LIMIT ' + LIST_LIMIT;

let timer = null;
let running = false;

function decodeEntities(value) {
  const raw = String(value === null || value === undefined ? '' : value);
  const unwrapped = raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1');
  return unwrapped.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (full, token) => {
    const lower = String(token).toLowerCase();
    if (lower === 'amp') return '&';
    if (lower === 'lt') return '<';
    if (lower === 'gt') return '>';
    if (lower === 'quot') return '"';
    if (lower === 'apos') return "'";
    if (lower === 'nbsp') return ' ';
    const hex = lower.charAt(1) === 'x';
    const code = Number.parseInt(hex ? lower.slice(2) : lower.slice(1), hex ? 16 : 10);
    if (!Number.isFinite(code) || code < 0 || code > 1114111) return full;
    try {
      return String.fromCodePoint(code);
    } catch (err) {
      return full;
    }
  });
}

function stripTags(value) {
  const decoded = decodeEntities(value);
  return String(decoded)
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function truncate(value, limit) {
  const chars = Array.from(String(value === null || value === undefined ? '' : value));
  return chars.length <= limit ? chars.join('') : chars.slice(0, limit).join('');
}

function parseDate(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const raw = String(value === null || value === undefined ? '' : value).trim();
  if (!raw) return null;
  const normalized = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/.test(raw)
    ? raw.replace(' ', 'T') + 'Z'
    : raw;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

function toSqlUtc(value) {
  const date = parseDate(value) || new Date();
  return date.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, '');
}

function pickTag(block, names) {
  for (let i = 0; i < names.length; i += 1) {
    const expression = new RegExp('<' + names[i] + '\\b[^>]*>([\\s\\S]*?)<\\/' + names[i] + '>', 'i');
    const match = expression.exec(block);
    if (match && match[1]) return match[1];
  }
  return '';
}

function atomHref(block) {
  const match = /<link\b[^>]*\bhref\s*=\s*(["'])([\s\S]*?)\1[^>]*>/i.exec(block);
  return match ? match[2] : '';
}

function safeUrl(value) {
  const raw = decodeEntities(value).trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return raw.slice(0, 500);
  } catch (err) {
    return '';
  }
}

function parseFeed(xml, fetchedAt) {
  const fallbackAt = toSqlUtc(fetchedAt === undefined || fetchedAt === null || fetchedAt === '' ? db.utcNow() : fetchedAt);
  const source = String(xml === null || xml === undefined ? '' : xml);
  const blocks = [];
  const itemExpression = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  const entryExpression = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
  let match = itemExpression.exec(source);
  while (match) {
    blocks.push(match[1]);
    match = itemExpression.exec(source);
  }
  match = entryExpression.exec(source);
  while (match) {
    blocks.push(match[1]);
    match = entryExpression.exec(source);
  }

  const result = [];
  for (const block of blocks) {
    const title = truncate(stripTags(pickTag(block, ['title'])), TITLE_LIMIT);
    const url = safeUrl(atomHref(block) || pickTag(block, ['link', 'guid']));
    if (!title || !url) continue;
    const rawDate = decodeEntities(pickTag(block, ['pubDate', 'published', 'updated', 'dc:date', 'date'])).trim();
    const publishedAt = toSqlUtc(parseDate(rawDate) ? rawDate : fallbackAt);
    const summary = truncate(stripTags(pickTag(block, ['description', 'summary', 'content'])), SUMMARY_LIMIT);
    result.push({ title, url, summary, publishedAt });
  }
  return result;
}

function downloadFeed(value) {
  const raw = String(value === null || value === undefined ? '' : value).trim();
  let parsed;
  try {
    parsed = new URL(raw);
  } catch (err) {
    return Promise.reject(new Error('RSS 地址格式不正确'));
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return Promise.reject(new Error('RSS 地址只支持 http(s)'));
  }
  const client = parsed.protocol === 'https:' ? https : http;
  const options = {
    hostname: parsed.hostname,
    port: parsed.port || undefined,
    path: parsed.pathname + parsed.search,
    method: 'GET',
    headers: {
      Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
      'User-Agent': 'ZTGD-FriendsCircle/1.0'
    },
    timeout: REQUEST_TIMEOUT_MS
  };

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (err, xml) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve(xml);
    };
    const request = client.get(options, (response) => {
      const status = Number(response.statusCode) || 0;
      if (status < 200 || status >= 300) {
        response.resume();
        finish(new Error('RSS 响应状态异常: ' + status));
        return;
      }
      let size = 0;
      const chunks = [];
      response.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) {
          response.destroy();
          finish(new Error('RSS 响应体超过上限'));
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => finish(null, Buffer.concat(chunks).toString('utf8')));
      response.on('error', (err) => finish(err));
      response.on('aborted', () => finish(new Error('RSS 响应中断')));
    });
    request.setTimeout(REQUEST_TIMEOUT_MS, () => {
      request.destroy(new Error('RSS 请求超时'));
    });
    request.on('error', (err) => finish(err));
  });
}

async function trimCache(linkId) {
  const [rows] = await db.query(
    'SELECT id FROM friend_post WHERE link_id = ? ORDER BY published_at DESC, id DESC',
    [linkId]
  );
  const ids = Array.isArray(rows)
    ? rows.map((row) => Number(row.id)).filter((id) => id > 0)
    : [];
  let removed = 0;
  for (let i = MAX_CACHE_PER_SOURCE; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    if (!chunk.length) continue;
    const marks = chunk.map(() => '?').join(',');
    const [result] = await db.query('DELETE FROM friend_post WHERE id IN (' + marks + ')', chunk);
    removed += Number(result && result.affectedRows) || 0;
  }
  return removed;
}

async function fetchOne(link) {
  const linkId = Number(link && link.id) || 0;
  if (!linkId) throw new Error('友链 id 不合法');
  const xml = await downloadFeed(link && link.rss_url);
  const fetchedAt = db.utcNow();
  const posts = parseFeed(xml, fetchedAt);
  for (const post of posts) {
    await db.query(UPSERT_SQL, [linkId, post.title, post.url, post.summary, post.publishedAt, fetchedAt]);
  }
  await trimCache(linkId);
  return posts.length;
}

async function fetchAll() {
  const [rows] = await db.query(
    "SELECT id, name, rss_url FROM link WHERE status = 'active' AND rss_url <> '' AND max_posts > 0 ORDER BY id ASC"
  );
  const sources = Array.isArray(rows) ? rows : [];
  let ok = 0;
  let failed = 0;
  for (const source of sources) {
    try {
      await module.exports.fetchOne(source);
      ok += 1;
    } catch (err) {
      failed += 1;
      console.error('[friends] 单源抓取失败', Number(source && source.id) || 0, err && err.message ? err.message : err);
    }
  }
  return { total: sources.length, ok, failed };
}

async function list() {
  const [rows] = await db.query(LIST_SQL);
  const result = [];
  const items = Array.isArray(rows) ? rows : [];
  for (const row of items) {
    result.push({
      title: row.title || '',
      url: row.url || '',
      summary: row.summary || '',
      publishedAt: db.toIso(row.published_at),
      sourceName: row.source_name || '',
      sourceLogoUrl: row.source_logo_url || '',
      sourceLogoText: row.source_logo_text || ''
    });
  }
  return result;
}

function scheduleNext() {
  if (!running) return;
  timer = setTimeout(() => {
    timer = null;
    if (!running) return;
    Promise.resolve()
      .then(() => fetchAll())
      .catch((err) => console.error('[friends] 定时抓取异常', err && err.message ? err.message : err))
      .then(() => { if (running) scheduleNext(); });
  }, INTERVAL_MS);
  if (timer && typeof timer.unref === 'function') timer.unref();
}

function start() {
  if (running) return;
  running = true;
  Promise.resolve()
    .then(() => fetchAll())
    .then((result) => logger.debug(`朋友圈首轮抓取完成: ${result.ok}/${result.total}`))
    .catch((err) => console.error('[friends] 首轮抓取异常', err && err.message ? err.message : err));
  scheduleNext();
  logger.info('朋友圈 RSS 抓取调度器已启动（每 30 分钟）');
}

function stop() {
  running = false;
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  logger.info('朋友圈 RSS 抓取调度器已停止');
}

module.exports = {
  start,
  stop,
  fetchAll,
  fetchOne,
  parseFeed,
  decodeEntities,
  stripTags,
  trimCache,
  list,
  LIST_SQL,
  INTERVAL_MS,
  MAX_CACHE_PER_SOURCE,
  SUMMARY_LIMIT
};
