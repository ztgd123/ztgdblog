'use strict';

const db = require('../db');
const errors = require('../errors');
const slug = require('../slug');

// 一本书的章节数量上限：避免一次后台保存塞入过多文章，也保护前台目录渲染与查询长度。
const MAX_ARTICLES = 300;
const LIST_LIMIT = 500;

// 封面必填：只允许外链 http(s) 或本站上传路径，避免后台误填相对路径导致前台图片裂开。
function normalizeCover(value) {
  const raw = String(value === null || value === undefined ? '' : value).trim();
  if (!raw) throw errors.badRequest('封面链接不能为空');
  if (raw.length > 1000) throw errors.badRequest('封面链接不能超过 1000 字');
  if (/^\/uploads\/[A-Za-z0-9_\/-]+\.(jpg|jpeg|png|webp|gif)$/i.test(raw)) return raw;
  if (/^https?:\/\//i.test(raw)) {
    try {
      const parsed = new URL(raw);
      if (!parsed.hostname) throw new Error('host');
    } catch (err) {
      throw errors.badRequest('封面链接需为完整的 http(s) 地址');
    }
    return raw;
  }
  throw errors.badRequest('封面链接需为完整的 http(s) 地址');
}

// 数据库 JSON 列在 mysql2 下可能以字符串或已解析数组返回，这里统一成数组，非法值静默降级为空数组。
function parseArticleIds(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    return [];
  }
}

// 目录顺序即 article_ids 顺序：去重但保留首次出现位置，只接受正整数。
function normalizeArticleIds(value) {
  const list = parseArticleIds(value);
  const result = [];
  for (let i = 0; i < list.length; i += 1) {
    const id = Number(list[i]);
    if (!Number.isInteger(id) || id <= 0) throw errors.badRequest('章节文章不合法');
    if (result.indexOf(id) === -1) result.push(id);
  }
  if (result.length > MAX_ARTICLES) throw errors.badRequest(`最多关联 ${MAX_ARTICLES} 章`);
  return result;
}

function requiredText(value, max, label) {
  const raw = String(value === null || value === undefined ? '' : value).trim();
  if (!raw) throw errors.badRequest(`${label}不能为空`);
  if (raw.length > max) throw errors.badRequest(`${label}不能超过 ${max} 字`);
  return raw;
}

function normalize(payload) {
  const data = payload || {};
  return {
    title: requiredText(data.title, 200, '书名'),
    translatedTitle: requiredText(data.translatedTitle, 200, '翻译后的书名'),
    author: requiredText(data.author, 200, '作者'),
    coverUrl: normalizeCover(data.coverUrl),
    articleIds: normalizeArticleIds(data.articleIds)
  };
}

function collectIds(rows) {
  const ids = [];
  rows.forEach((row) => {
    parseArticleIds(row.article_ids).forEach((value) => {
      const id = Number(value);
      if (Number.isInteger(id) && id > 0 && ids.indexOf(id) === -1) ids.push(id);
    });
  });
  return ids;
}

// 一次 IN 查询取出所有章节文章，避免每本书各查一次导致 N+1。
async function loadArticleMap(ids, includeDrafts) {
  const map = new Map();
  if (!ids.length) return map;
  const placeholders = ids.map(() => '?').join(',');
  const sql = 'SELECT id, title, url_key, status, published_at FROM article WHERE id IN (' + placeholders + ')'
    + (includeDrafts ? '' : " AND status = 'published'");
  const [rows] = await db.query(sql, ids);
  rows.forEach((row) => {
    map.set(Number(row.id), {
      id: Number(row.id),
      title: row.title || '',
      url: slug.publicUrl(row.url_key),
      status: row.status,
      publishedAt: db.toIso(row.published_at)
    });
  });
  return map;
}

function toDto(row, articleMap, includeAdmin) {
  const articleIds = parseArticleIds(row.article_ids).map((value) => Number(value));
  const articles = articleIds.map((id) => articleMap.get(id)).filter(Boolean);
  const dto = {
    id: Number(row.id),
    title: row.title || '',
    translatedTitle: row.translated_title || '',
    author: row.author || '',
    coverUrl: row.cover_url || '',
    chapterCount: articles.length,
    articles
  };
  if (includeAdmin) {
    dto.articleIds = articleIds;
    dto.sortOrder = Number(row.sort_order) || 0;
  }
  return dto;
}

async function list() {
  const [rows] = await db.query(
    'SELECT id, title, translated_title, author, cover_url, article_ids FROM translation_book '
    + 'ORDER BY sort_order ASC, id ASC LIMIT ' + LIST_LIMIT
  );
  const articleMap = await loadArticleMap(collectIds(rows), false);
  return rows.map((row) => toDto(row, articleMap, false));
}

async function adminList() {
  const [rows] = await db.query(
    'SELECT id, title, translated_title, author, cover_url, article_ids, sort_order FROM translation_book '
    + 'ORDER BY sort_order ASC, id ASC LIMIT ' + LIST_LIMIT
  );
  const articleMap = await loadArticleMap(collectIds(rows), true);
  return { list: rows.map((row) => toDto(row, articleMap, true)) };
}

async function getById(id) {
  const recordId = Number(id) || 0;
  if (!Number.isInteger(recordId) || recordId <= 0) throw errors.badRequest('id 不合法');
  const [rows] = await db.query(
    'SELECT id, title, translated_title, author, cover_url, article_ids, sort_order '
    + 'FROM translation_book WHERE id = ?',
    [recordId]
  );
  if (!rows.length) throw errors.notFound('书籍不存在');
  const articleMap = await loadArticleMap(collectIds(rows), true);
  return toDto(rows[0], articleMap, true);
}

async function create(payload) {
  const value = normalize(payload);
  const [result] = await db.query(
    'INSERT INTO translation_book (title, translated_title, author, cover_url, article_ids, sort_order) '
    + 'VALUES (?, ?, ?, ?, ?, ?)',
    [
      value.title,
      value.translatedTitle,
      value.author,
      value.coverUrl,
      JSON.stringify(value.articleIds),
      0
    ]
  );
  return { id: Number(result.insertId), title: value.title };
}

async function update(id, payload) {
  const recordId = Number(id) || 0;
  if (!Number.isInteger(recordId) || recordId <= 0) throw errors.badRequest('id 不合法');
  const value = normalize(payload);
  // 先确认存在：MySQL 在值未变化时 affectedRows 可能为 0，不能据此判断记录不存在。
  const [existing] = await db.query('SELECT id FROM translation_book WHERE id = ?', [recordId]);
  if (!existing.length) throw errors.notFound('书籍不存在');
  await db.query(
    'UPDATE translation_book SET title = ?, translated_title = ?, author = ?, cover_url = ?, article_ids = ? '
    + 'WHERE id = ?',
    [
      value.title,
      value.translatedTitle,
      value.author,
      value.coverUrl,
      JSON.stringify(value.articleIds),
      recordId
    ]
  );
  return { id: recordId, title: value.title };
}

async function remove(id) {
  const recordId = Number(id) || 0;
  if (!Number.isInteger(recordId) || recordId <= 0) throw errors.badRequest('id 不合法');
  const [result] = await db.query('DELETE FROM translation_book WHERE id = ?', [recordId]);
  if (!result.affectedRows) throw errors.notFound('书籍不存在');
  return { id: recordId };
}

module.exports = {
  MAX_ARTICLES,
  normalizeCover,
  parseArticleIds,
  normalizeArticleIds,
  normalize,
  collectIds,
  loadArticleMap,
  toDto,
  list,
  adminList,
  getById,
  create,
  update,
  remove
};
