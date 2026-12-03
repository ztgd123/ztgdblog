'use strict';

const db = require('../db');
const errors = require('../errors');
const slug = require('../slug');

const MAX_ARTICLES = 20;
const LIST_LIMIT = 500;

function text(value, max, label, min) {
  const raw = String(value === null || value === undefined ? '' : value).trim().slice(0, max);
  if (min && !raw) throw errors.badRequest(`${label}不能为空`);
  return raw;
}

function validDate(value) {
  const raw = String(value === null || value === undefined ? '' : value).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const parts = raw.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

function finishDate(value) {
  const raw = String(value === null || value === undefined ? '' : value).trim();
  if (!validDate(raw)) throw errors.badRequest('结束阅读时间需为 YYYY-MM-DD');
  return raw;
}

function normalizeDouban(value) {
  const raw = String(value === null || value === undefined ? '' : value).trim();
  if (!raw) return '';
  if (raw.length > 500) throw errors.badRequest('豆瓣链接不合法');
  if (!/^https?:\/\//i.test(raw)) throw errors.badRequest('豆瓣链接需以 http(s):// 开头');
  try {
    const parsed = new URL(raw);
    if (!parsed.hostname) throw new Error('host');
  } catch (err) {
    throw errors.badRequest('豆瓣链接不合法');
  }
  return raw;
}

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

function normalizeArticleIds(value) {
  const list = parseArticleIds(value);
  if (!Array.isArray(list)) throw errors.badRequest('关联文章不合法');
  const result = [];
  for (let i = 0; i < list.length; i += 1) {
    const id = Number(list[i]);
    if (!Number.isInteger(id) || id <= 0) throw errors.badRequest('关联文章不合法');
    if (result.indexOf(id) === -1) result.push(id);
  }
  if (result.length > MAX_ARTICLES) throw errors.badRequest(`最多关联 ${MAX_ARTICLES} 篇文章`);
  return result;
}

function normalize(payload) {
  const data = payload || {};
  return {
    title: text(data.title, 200, '书名', 1),
    author: text(data.author, 200, '作者', 1),
    finishDate: finishDate(data.finishDate),
    doubanUrl: normalizeDouban(data.doubanUrl),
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

async function loadArticleMap(ids, includeDrafts) {
  const map = new Map();
  if (!ids.length) return map;
  const placeholders = ids.map(() => '?').join(',');
  const sql = 'SELECT id, title, url_key, status FROM article WHERE id IN (' + placeholders + ')'
    + (includeDrafts ? '' : " AND status = 'published'");
  const [rows] = await db.query(sql, ids);
  rows.forEach((row) => {
    map.set(Number(row.id), {
      id: Number(row.id),
      title: row.title || '',
      url: slug.publicUrl(row.url_key)
    });
  });
  return map;
}

function yearOfDate(value) {
  const raw = String(value === null || value === undefined ? '' : value);
  const matched = /^(\d{4})-\d{2}-\d{2}$/.exec(raw);
  return matched ? matched[1] : '';
}

function applyFavoriteDefaults(dtos) {
  const groups = {};
  dtos.forEach((dto) => {
    const year = yearOfDate(dto.finishDate);
    if (!year) return;
    if (!groups[year]) groups[year] = { total: 0, first: null, marked: null };
    groups[year].total += 1;
    if (!groups[year].first) groups[year].first = dto;
    if (Number(dto.isFavorite) === 1 && !groups[year].marked) groups[year].marked = dto;
  });
  dtos.forEach((dto) => {
    dto.isFavorite = false;
  });
  Object.keys(groups).forEach((year) => {
    const group = groups[year];
    const chosen = group.marked || (group.total === 1 ? group.first : null);
    if (chosen) chosen.isFavorite = true;
  });
  return dtos;
}

function toDto(row, articleMap, includeArticleIds) {
  const ids = parseArticleIds(row.article_ids).map((value) => Number(value));
  const articles = [];
  ids.forEach((id) => {
    const article = articleMap && articleMap.get(id);
    if (article) articles.push(article);
  });
  const dto = {
    id: Number(row.id),
    title: row.title || '',
    author: row.author || '',
    finishDate: String(row.finish_date || ''),
    doubanUrl: row.douban_url || '',
    isFavorite: Number(row.is_favorite) === 1,
    articles
  };
  if (includeArticleIds) {
    dto.articleIds = ids;
    dto.sortOrder = Number(row.sort_order) || 0;
  }
  return dto;
}

async function list() {
  const [rows] = await db.query(
    'SELECT id, title, author, finish_date, douban_url, article_ids, is_favorite FROM book '
    + 'ORDER BY finish_date DESC, id DESC LIMIT ' + LIST_LIMIT
  );
  const articleMap = await loadArticleMap(collectIds(rows), false);
  return applyFavoriteDefaults(rows.map((row) => toDto(row, articleMap, false)));
}

async function adminList() {
  const [rows] = await db.query(
    'SELECT id, title, author, finish_date, douban_url, article_ids, sort_order, is_favorite FROM book '
    + 'ORDER BY finish_date DESC, id DESC LIMIT ' + LIST_LIMIT
  );
  const articleMap = await loadArticleMap(collectIds(rows), true);
  return { list: rows.map((row) => toDto(row, articleMap, true)) };
}

async function getById(id) {
  const recordId = Number(id) || 0;
  if (!recordId) throw errors.badRequest('id 不合法');
  const [rows] = await db.query(
    'SELECT id, title, author, finish_date, douban_url, article_ids, sort_order, is_favorite '
    + 'FROM book WHERE id = ?',
    [recordId]
  );
  if (!rows.length) throw errors.notFound('书籍记录不存在');
  const articleMap = await loadArticleMap(collectIds(rows), true);
  return toDto(rows[0], articleMap, true);
}

async function create(payload) {
  const value = normalize(payload);
  const [result] = await db.query(
    'INSERT INTO book (title, author, finish_date, douban_url, article_ids, sort_order) '
    + 'VALUES (?, ?, ?, ?, ?, ?)',
    [
      value.title,
      value.author,
      value.finishDate,
      value.doubanUrl,
      JSON.stringify(value.articleIds),
      0
    ]
  );
  return { id: Number(result.insertId), title: value.title };
}

async function update(id, payload) {
  const recordId = Number(id) || 0;
  if (!recordId) throw errors.badRequest('id 不合法');
  const value = normalize(payload);
  const [existing] = await db.query(
    'SELECT is_favorite, finish_date FROM book WHERE id = ?',
    [recordId]
  );
  if (!existing.length) throw errors.notFound('书籍记录不存在');
  const [result] = await db.query(
    'UPDATE book SET title = ?, author = ?, finish_date = ?, douban_url = ?, article_ids = ? WHERE id = ?',
    [
      value.title,
      value.author,
      value.finishDate,
      value.doubanUrl,
      JSON.stringify(value.articleIds),
      recordId
    ]
  );
  if (!result.affectedRows) throw errors.notFound('书籍记录不存在');
  const oldYear = yearOfDate(existing[0].finish_date);
  const newYear = yearOfDate(value.finishDate);
  if (Number(existing[0].is_favorite) === 1 && oldYear !== newYear && newYear) {
    await db.query(
      'UPDATE book SET is_favorite = 0 WHERE YEAR(finish_date) = ? AND id <> ?',
      [Number(newYear), recordId]
    );
  }
  return { id: recordId, title: value.title };
}

async function remove(id) {
  const recordId = Number(id) || 0;
  if (!recordId) throw errors.badRequest('id 不合法');
  const [result] = await db.query('DELETE FROM book WHERE id = ?', [recordId]);
  if (!result.affectedRows) throw errors.notFound('书籍记录不存在');
  return { id: recordId };
}

module.exports = {
  MAX_ARTICLES,
  text,
  validDate,
  finishDate,
  normalizeDouban,
  parseArticleIds,
  normalizeArticleIds,
  normalize,
  collectIds,
  loadArticleMap,
  yearOfDate,
  applyFavoriteDefaults,
  toDto,
  list,
  adminList,
  getById,
  create,
  update,
  remove
};
