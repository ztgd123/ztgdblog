'use strict';

const db = require('../db');
const errors = require('../errors');
const markdown = require('../markdown');
// 与 archiveService 同一套北京时间实现：分组/归类字段要按东八区算，不能截 UTC ISO
const timezone = require('../../assets/js/timezone');

/**
 * 说说只读服务。images_json 是 JSON 列，驱动可能返回字符串或已解析对象，两种都要接住。
 */

function parseImages(value) {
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
  const iso = db.toIso(row.published_at) || '';
  /**
   * API 输出的 publishedAt 仍是 UTC ISO，由前端统一转北京时间展示；
   * 服务端只有下面 year 这种"分组/归类"字段按北京时间算——否则 UTC 12/31 16:00 之后
   * 发布的说说会被归到上一年，右栏 NOTES COUNT 的年份分组就错了。别把 iso 改成北京时间。
   * 时区换算失败时降级为截 ISO 前 4 位，保证旧数据也能给出一个年份。
   */
  const parts = timezone.beijingParts(iso);
  return {
    id: Number(row.id),
    label: row.label || '',
    content: row.content || '',
    contentHtml: row.content_html || '',
    images: parseImages(row.images_json),
    publishedAt: iso,
    year: parts ? String(parts.year) : iso.slice(0, 4),
    // 说说是个人的碎碎念，不提供点赞/评论入口，也就不往前端吐这两个互动数字；
    // 阅读数是纯浏览统计，保留。历史 note 评论数据仍由 commentService 兼容，只是不再展示/引导。
    viewCount: Number(row.view_count) || 0
  };
}

async function list(query) {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const pageSize = Math.min(50, Math.max(1, Number.parseInt(query.pageSize, 10) || 10));
  const where = ["status = 'published'"];
  const params = [];

  if (query.year) {
    // DB 存的是 UTC；直接取 UTC 年份会把北京时间新年头几小时的说说算到上一年。
    // 先 +8 小时再取 YEAR，与 toDto 的 year、stats() 的分组口径严格一致。
    where.push('YEAR(DATE_ADD(published_at, INTERVAL 8 HOUR)) = ?');
    params.push(Number.parseInt(query.year, 10) || 0);
  }
  if (query.keyword) {
    where.push("content LIKE ? ESCAPE '\\\\'");
    const escaped = String(query.keyword)
      .replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
    params.push(`%${escaped}%`);
  }

  const clause = `WHERE ${where.join(' AND ')}`;
  const [countRows] = await db.query(`SELECT COUNT(*) AS total FROM note ${clause}`, params);
  const total = Number(countRows[0].total) || 0;

  const [rows] = await db.query(
    `SELECT * FROM note ${clause} ORDER BY published_at DESC, id DESC LIMIT ? OFFSET ?`,
    params.concat([pageSize, (page - 1) * pageSize])
  );
  return {
    list: rows.map(toDto),
    total,
    page,
    pageSize,
    pages: Math.max(1, Math.ceil(total / pageSize))
  };
}

/** 按年统计，只算已发布说说；YEAR 同样先 +8 小时，与 list/toDto 口径一致 */
async function stats() {
  const [rows] = await db.query(
    'SELECT YEAR(DATE_ADD(published_at, INTERVAL 8 HOUR)) AS year, COUNT(*) AS count FROM note '
    + "WHERE status = 'published' "
    + 'GROUP BY YEAR(DATE_ADD(published_at, INTERVAL 8 HOUR)) ORDER BY year DESC'
  );
  return rows.map((row) => ({ year: Number(row.year), count: Number(row.count) }));
}

async function getById(id) {
  const [rows] = await db.query('SELECT * FROM note WHERE id = ? AND status = ? LIMIT 1', [id, 'published']);
  if (!rows.length) throw errors.notFound('说说不存在');
  return toDto(rows[0]);
}

/* ============================================================
 * 后台写入侧（T05）
 * 说说只有"文本 + 图片 + 标签"三件事，正文同样走 markdown.render 统一清洗，
 * 与文章共用一套 sanitize 白名单，不另开一套规则。
 * ============================================================ */

const MAX_CONTENT = 5000;
const MAX_IMAGES = 9;
const STATUSES = ['draft', 'published'];

function normalizeStatus(value) {
  const status = String(value === undefined || value === null ? '' : value).trim();
  if (!status) return 'published';
  if (STATUSES.indexOf(status) === -1) throw errors.badRequest('说说状态只能是 draft 或 published');
  return status;
}

/** 图片只接受本站上传目录或 http(s) 外链，最多 9 张（与九宫格一致） */
function normalizeImages(input) {
  let list = [];
  if (Array.isArray(input)) list = input;
  else if (typeof input === 'string' && input.trim()) list = input.split(',');
  const result = [];
  for (let i = 0; i < list.length && result.length < MAX_IMAGES; i += 1) {
    const url = String(list[i] === undefined || list[i] === null ? '' : list[i]).trim().slice(0, 500);
    if (!url) continue;
    if (url.indexOf('/uploads/') !== 0 && !/^https?:\/\//i.test(url)) {
      throw errors.badRequest('图片地址必须以 /uploads/ 或 http(s):// 开头');
    }
    result.push(url);
  }
  return result;
}

function parseUtcDateTime(value) {
  if (value === undefined || value === null || value === '') return db.utcNow();
  const raw = String(value).trim().replace(' ', 'T');
  const withZone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(raw) ? raw : `${raw}Z`;
  const date = new Date(withZone);
  if (Number.isNaN(date.getTime())) throw errors.badRequest('发布时间格式不合法');
  return date.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, '');
}

function buildRow(payload) {
  const data = payload || {};
  const content = String(data.content === undefined || data.content === null ? '' : data.content).trim();
  if (!content) throw errors.badRequest('请填写说说内容');
  if (content.length > MAX_CONTENT) throw errors.badRequest('说说内容过长');
  return {
    content,
    contentHtml: markdown.render(content).contentHtml,
    images: normalizeImages(data.images),
    label: String(data.label === undefined || data.label === null ? '' : data.label).trim().slice(0, 64),
    publishedAt: parseUtcDateTime(data.publishedAt),
    status: normalizeStatus(data.status)
  };
}

/** 后台列表：含草稿，可按状态过滤 */
async function adminList(query) {
  const q = query || {};
  const page = Math.max(1, Number.parseInt(q.page, 10) || 1);
  const pageSize = Math.min(100, Math.max(1, Number.parseInt(q.pageSize, 10) || 20));
  const where = ['1 = 1'];
  const params = [];
  const status = String(q.status || '').trim();
  if (status && STATUSES.indexOf(status) !== -1) {
    where.push('status = ?');
    params.push(status);
  }
  const clause = `WHERE ${where.join(' AND ')}`;

  const [countRows] = await db.query(`SELECT COUNT(*) AS total FROM note ${clause}`, params);
  const total = Number(countRows[0].total) || 0;
  const [rows] = await db.query(
    `SELECT * FROM note ${clause} ORDER BY published_at DESC, id DESC LIMIT ? OFFSET ?`,
    params.concat([pageSize, (page - 1) * pageSize])
  );
  return {
    list: rows.map((row) => Object.assign(toDto(row), { status: row.status })),
    total,
    page,
    pageSize,
    pages: Math.max(1, Math.ceil(total / pageSize))
  };
}

async function create(payload) {
  const row = buildRow(payload);
  const [result] = await db.query(
    'INSERT INTO note (content, content_html, images_json, label, published_at, status, created_at, updated_at) '
    + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [
      row.content, row.contentHtml, JSON.stringify(row.images), row.label,
      row.publishedAt, row.status, db.utcNow(), db.utcNow()
    ]
  );
  return { id: Number(result.insertId), status: row.status };
}

async function update(id, payload) {
  const noteId = Number(id) || 0;
  if (!noteId) throw errors.badRequest('说说 id 不合法');
  const row = buildRow(payload);
  // 计数列不在这里更新：浏览量/点赞数由前台接口维护
  const [result] = await db.query(
    'UPDATE note SET content = ?, content_html = ?, images_json = ?, label = ?, published_at = ?, '
    + 'status = ?, updated_at = ? WHERE id = ?',
    [
      row.content, row.contentHtml, JSON.stringify(row.images), row.label,
      row.publishedAt, row.status, db.utcNow(), noteId
    ]
  );
  if (!result.affectedRows) throw errors.notFound('说说不存在');
  return { id: noteId, status: row.status };
}

async function remove(id) {
  const noteId = Number(id) || 0;
  if (!noteId) throw errors.badRequest('说说 id 不合法');
  const [result] = await db.query('DELETE FROM note WHERE id = ?', [noteId]);
  if (!result.affectedRows) throw errors.notFound('说说不存在');
  await db.query("DELETE FROM comment WHERE target_type = 'note' AND target_id = ?", [noteId]);
  return { id: noteId };
}

module.exports = { list, stats, getById, toDto, parseImages, adminList, create, update, remove };
