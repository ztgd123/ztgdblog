'use strict';

const db = require('../db');
const errors = require('../errors');
const linkService = require('./linkService');
const sanitizeHtml = require('sanitize-html');

const PLATFORMS = Object.freeze(['PC', 'Switch', 'PS5', 'PS4', 'Xbox', '手机', 'GBA', '其他']);

function parsePlatforms(value) {
  if (Array.isArray(value)) return value;
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    return [];
  }
}

function toDto(row) {
  return {
    id: Number(row.id),
    name: row.name || '',
    platforms: parsePlatforms(row.platforms),
    coverUrl: row.cover_url || '',
    coverWidth: Number(row.cover_width) || 0,
    coverHeight: Number(row.cover_height) || 0,
    review: row.review || '',
    linkUrl: row.link_url || ''
  };
}

function text(value, max, label, min) {
  const raw = String(value === null || value === undefined ? '' : value).trim().slice(0, max);
  if (min && !raw) throw errors.badRequest(`${label}不能为空`);
  if (min && raw.length < min) throw errors.badRequest(`${label}至少填写 ${min} 个字`);
  return raw;
}

function normalizePlatforms(value) {
  if (!Array.isArray(value)) throw errors.badRequest('平台选项不合法');
  const result = [];
  for (let i = 0; i < value.length; i += 1) {
    const item = String(value[i] === null || value[i] === undefined ? '' : value[i]).trim();
    if (PLATFORMS.indexOf(item) === -1) throw errors.badRequest('平台选项不合法');
    if (result.indexOf(item) === -1) result.push(item);
  }
  if (result.length > 8) throw errors.badRequest('平台选项不合法');
  return result;
}

function normalizeCover(value) {
  const raw = String(value === null || value === undefined ? '' : value).trim();
  if (!raw) return '';
  if (raw.length > 500) throw errors.badRequest('封面地址不合法');
  if (/^\/uploads\/[A-Za-z0-9_\/-]+\.(jpg|jpeg|png|webp|gif)$/i.test(raw)) return raw;
  if (/^https?:\/\//i.test(raw)) {
    try {
      const parsed = new URL(raw);
      if (!parsed.hostname) throw new Error('host');
    } catch (err) {
      throw errors.badRequest('封面地址不合法');
    }
    return raw;
  }
  throw errors.badRequest('封面地址不合法');
}

function normalizeLink(value) {
  const raw = String(value === null || value === undefined ? '' : value).trim();
  if (!raw) return '';
  if (!/^https?:\/\//i.test(raw)) throw errors.badRequest('外链需以 http(s):// 开头');
  return linkService.httpUrl(raw, '外链');
}

function dimension(value) {
  const num = Number(value) || 0;
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(65535, Math.round(num)));
}

function plainText(value) {
  const raw = String(value === null || value === undefined ? '' : value).trim();
  if (!raw) return '';
  const cleaned = sanitizeHtml(raw, { allowedTags: [], allowedAttributes: {} });
  return String(cleaned).slice(0, 500);
}

function normalize(payload) {
  const data = payload || {};
  return {
    name: text(data.name, 200, '名称', 1),
    platforms: normalizePlatforms(data.platforms),
    coverUrl: normalizeCover(data.coverUrl),
    coverWidth: dimension(data.coverWidth),
    coverHeight: dimension(data.coverHeight),
    review: plainText(data.review),
    linkUrl: normalizeLink(data.linkUrl)
  };
}

async function list(includeSortOrder) {
  const [rows] = await db.query(
    'SELECT id, name, platforms, cover_url, cover_width, cover_height, review, link_url, sort_order '
    + 'FROM game_record ORDER BY sort_order ASC, id ASC'
  );
  return rows.map((row) => {
    const dto = toDto(row);
    if (includeSortOrder) dto.sortOrder = Number(row.sort_order) || 0;
    return dto;
  });
}

async function create(payload) {
  const value = normalize(payload);
  const [result] = await db.query(
    'INSERT INTO game_record (name, platforms, cover_url, cover_width, cover_height, review, link_url, sort_order) '
    + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [
      value.name,
      JSON.stringify(value.platforms),
      value.coverUrl,
      value.coverWidth,
      value.coverHeight,
      value.review,
      value.linkUrl,
      0
    ]
  );
  return { id: Number(result.insertId), name: value.name };
}

async function update(id, payload) {
  const recordId = Number(id) || 0;
  if (!recordId) throw errors.badRequest('id 不合法');
  const value = normalize(payload);
  const [result] = await db.query(
    'UPDATE game_record SET name = ?, platforms = ?, cover_url = ?, cover_width = ?, '
    + 'cover_height = ?, review = ?, link_url = ? WHERE id = ?',
    [
      value.name,
      JSON.stringify(value.platforms),
      value.coverUrl,
      value.coverWidth,
      value.coverHeight,
      value.review,
      value.linkUrl,
      recordId
    ]
  );
  if (!result.affectedRows) throw errors.notFound('游戏记录不存在');
  return { id: recordId, name: value.name };
}

async function remove(id) {
  const recordId = Number(id) || 0;
  if (!recordId) throw errors.badRequest('id 不合法');
  const [result] = await db.query('DELETE FROM game_record WHERE id = ?', [recordId]);
  if (!result.affectedRows) throw errors.notFound('游戏记录不存在');
  return { id: recordId };
}

module.exports = {
  PLATFORMS,
  toDto,
  list,
  create,
  update,
  remove,
  normalize,
  normalizePlatforms,
  normalizeCover,
  normalizeLink,
  dimension,
  plainText,
  text
};
