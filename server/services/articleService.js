'use strict';

const db = require('../db');
const errors = require('../errors');
const slug = require('../slug');
const markdown = require('../markdown');
const metaService = require('./metaService');
const timezone = require('../../assets/js/timezone');

/**
 * 文章只读服务。
 * DB 行 -> API JSON 的映射全部在这里显式完成（snake_case -> camelCase），
 * 不让 Service 以外的地方看到数据库字段，满足 §7.1 命名规范。
 */

const SUMMARY_FIELDS = `
  a.id, a.title, a.slug, a.url_key, a.published_at, a.summary, a.cover_url,
  a.word_count, a.reading_minutes, a.view_count, a.like_count, a.comment_count,
  c.name AS category_name, c.slug AS category_slug
`;
const FROM = ' FROM article a LEFT JOIN category c ON c.id = a.category_id ';

/** 转义 LIKE 通配符，防止用户输入里的 % / _ 变成全表匹配 */
function likeLiteral(keyword) {
  return String(keyword || '')
    .replace(/\\/g, '\\\\')
    .replace(/%/g, '\\%')
    .replace(/_/g, '\\_');
}

/** 一次查回这批文章的标签，避免卡片循环里逐条查库（N+1） */
async function loadTags(articleIds) {
  if (!articleIds.length) return new Map();
  const marks = articleIds.map(() => '?').join(',');
  const [rows] = await db.query(
    'SELECT at.article_id, t.name, t.slug '
    + 'FROM article_tag at JOIN tag t ON t.id = at.tag_id '
    + `WHERE at.article_id IN (${marks}) ORDER BY t.id ASC`,
    articleIds
  );
  const map = new Map();
  for (const row of rows) {
    if (!map.has(row.article_id)) map.set(row.article_id, []);
    map.get(row.article_id).push({ name: row.name, slug: row.slug });
  }
  return map;
}

function toSummary(row, tags) {
  return {
    id: Number(row.id),
    title: row.title,
    slug: row.slug,
    url: slug.publicUrl(row.url_key),
    summary: row.summary || '',
    coverUrl: row.cover_url || '',
    category: row.category_slug
      ? { name: row.category_name, slug: row.category_slug }
      : null,
    tags: Array.isArray(tags) ? tags : [],
    publishedAt: db.toIso(row.published_at),
    wordCount: Number(row.word_count) || 0,
    readingMinutes: Number(row.reading_minutes) || 1,
    viewCount: Number(row.view_count) || 0,
    likeCount: Number(row.like_count) || 0,
    commentCount: Number(row.comment_count) || 0
  };
}

async function fillTags(items) {
  const ids = items.map((row) => Number(row.id));
  const map = await loadTags(ids);
  return items.map((row) => toSummary(row, map.get(Number(row.id)) || []));
}

/** 分页列表；categorySlug / tagSlug / keyword 可叠加 */
async function list(query) {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const pageSize = Math.min(50, Math.max(1, Number.parseInt(query.pageSize, 10) || 10));
  const where = ["a.status = 'published'"];
  const params = [];

  if (query.categorySlug) {
    where.push('c.slug = ?');
    params.push(String(query.categorySlug));
  }
  if (query.tagSlug) {
    // 用 EXISTS 子查询而不是 JOIN，避免同一文章命中多标签时 total 被放大
    where.push('EXISTS (SELECT 1 FROM article_tag at JOIN tag t ON t.id = at.tag_id '
      + 'WHERE at.article_id = a.id AND t.slug = ?)');
    params.push(String(query.tagSlug));
  }
  if (query.keyword) {
    where.push("(a.title LIKE ? ESCAPE '\\\\' OR a.summary LIKE ? ESCAPE '\\\\' OR a.content_md LIKE ? ESCAPE '\\\\')");
    const lit = `%${likeLiteral(query.keyword)}%`;
    params.push(lit, lit, lit);
  }

  const clause = `WHERE ${where.join(' AND ')}`;
  const countSql = `SELECT COUNT(*) AS total FROM article a LEFT JOIN category c ON c.id = a.category_id ${clause}`;
  const [countRows] = await db.query(countSql, params);
  const total = Number(countRows[0].total) || 0;

  const [rows] = await db.query(
    `SELECT ${SUMMARY_FIELDS} ${FROM} ${clause} ORDER BY a.published_at DESC, a.id DESC LIMIT ? OFFSET ?`,
    params.concat([pageSize, (page - 1) * pageSize])
  );
  const items = await fillTags(rows);
  // Service 只返回裸分页数据，由 Route 统一 response.sendOk 包 {code,data,message}
  return {
    list: items,
    total,
    page,
    pageSize,
    pages: Math.max(1, Math.ceil(total / pageSize))
  };
}

/** 左栏 UPDATE：最近 limit 篇，只给 MM.DD + 标题 + url */
async function recent(limit) {
  const size = Math.min(20, Math.max(1, Number.parseInt(limit, 10) || 5));
  const [rows] = await db.query(
    `SELECT a.title, a.url_key, a.published_at ${FROM} `
    + "WHERE a.status = 'published' ORDER BY a.published_at DESC, a.id DESC LIMIT ?",
    [size]
  );
  return rows.map((row) => ({
    // 与前端 dom.formatMonthDay 同一口径（北京时间），避免服务端渲染的日期和卡片差一天
    date: timezone.formatMonthDay(db.toIso(row.published_at)),
    title: row.title,
    url: slug.publicUrl(row.url_key)
  }));
}

/** 详情：中文参数由 query 传入更稳，按规范 url_key 精确命中 */
async function getByPath(year, month, day, articleSlug) {
  const y = String(year || '');
  const m = String(month || '').padStart(2, '0');
  const d = String(day || '').padStart(2, '0');
  const tail = slug.normalizeSlug(articleSlug);
  if (!/^\d{4}$/.test(y) || !tail) throw errors.badRequest('文章路径参数不合法');

  const urlKey = `${y}/${m}/${d}/${tail}`;
  const [rows] = await db.query(
    `SELECT a.*, c.name AS category_name, c.slug AS category_slug ${FROM} `
    + "WHERE a.url_key = ? AND a.status = 'published' LIMIT 1",
    [urlKey]
  );
  if (!rows.length) throw errors.notFound('文章不存在');

  const tags = await loadTags([Number(rows[0].id)]);
  // 局部变量名不能叫 neighbors：与同名函数声明冲突会落入 TDZ
  const adjacent = await neighbors(Number(rows[0].id), rows[0].published_at);
  let toc = [];
  try {
    const parsed = typeof rows[0].toc_json === 'string'
      ? JSON.parse(rows[0].toc_json)
      : rows[0].toc_json;
    if (Array.isArray(parsed)) toc = parsed;
  } catch (err) {
    toc = [];
  }

  const summary = toSummary(rows[0], tags.get(Number(rows[0].id)) || []);
  return Object.assign(summary, {
    contentMd: rows[0].content_md || '',
    contentHtml: rows[0].content_html || '',
    tocJson: toc,
    allowComment: Number(rows[0].allow_comment) === 1,
    neighbors: adjacent
  });
}

/** 上一篇 = 更早，下一篇 = 更新；按 published_at,id 双键保证同秒也有稳定顺序 */
async function neighbors(id, publishedAt) {
  const articleId = Number(id);
  if (!articleId) return { prev: null, next: null };

  let anchor = publishedAt;
  if (!anchor) {
    const [rows] = await db.query('SELECT published_at FROM article WHERE id = ? LIMIT 1', [articleId]);
    if (!rows.length) return { prev: null, next: null };
    anchor = rows[0].published_at;
  }

  const [prevRows] = await db.query(
    `SELECT title, url_key FROM article WHERE status = 'published' `
    + 'AND (published_at < ? OR (published_at = ? AND id < ?)) '
    + 'ORDER BY published_at DESC, id DESC LIMIT 1',
    [anchor, anchor, articleId]
  );
  const [nextRows] = await db.query(
    `SELECT title, url_key FROM article WHERE status = 'published' `
    + 'AND (published_at > ? OR (published_at = ? AND id > ?)) '
    + 'ORDER BY published_at ASC, id ASC LIMIT 1',
    [anchor, anchor, articleId]
  );

  function pack(row) {
    return row ? { title: row.title, url: slug.publicUrl(row.url_key) } : null;
  }
  return { prev: pack(prevRows[0]), next: pack(nextRows[0]) };
}

/** 供 RSS / route-exists 复用：只取必要列，不查标签 */
async function findPublished(urlKey) {
  const [rows] = await db.query(
    'SELECT id, title, url_key, published_at FROM article WHERE url_key = ? AND status = ? LIMIT 1',
    [urlKey, 'published']
  );
  return rows[0] || null;
}

/* ============================================================
 * 后台写入侧（T05）
 * 后台与前台共用同一套 slug / markdown / meta 逻辑：
 * 字数、阅读时长、TOC 只在这里算一次并落库，前台详情与编辑器预览读同一份结果。
 * ============================================================ */

const STATUSES = ['draft', 'published'];
const MAX_TITLE = 200;
const MAX_CONTENT = 1000000;
const MAX_SUMMARY = 500;

function normalizeStatus(value) {
  const status = String(value === undefined || value === null ? '' : value).trim();
  if (!status) return 'draft';
  if (STATUSES.indexOf(status) === -1) throw errors.badRequest('文章状态只能是 draft 或 published');
  return status;
}

/**
 * 解析发布时间为 MySQL DATETIME 字符串。
 * 无时区后缀的 ISO 串按 UTC 解释，与 DB 的 DATETIME(UTC) 语义一致；
 * 空值取当前 UTC 时间（草稿也要有 published_at，否则 url_key 无法生成）。
 */
function parseUtcDateTime(value) {
  if (value === undefined || value === null || value === '') return db.utcNow();
  const raw = String(value).trim().replace(' ', 'T');
  const withZone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(raw) ? raw : `${raw}Z`;
  const date = new Date(withZone);
  if (Number.isNaN(date.getTime())) throw errors.badRequest('发布时间格式不合法');
  return date.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, '');
}

/** 封面只允许本站上传目录或 http(s) 外链，堵住 javascript: / data: 这类可执行 URL */
function normalizeCover(value) {
  const url = String(value === undefined || value === null ? '' : value).trim().slice(0, 500);
  if (!url) return '';
  if (url.indexOf('/uploads/') === 0) return url;
  if (/^https?:\/\//i.test(url)) return url;
  throw errors.badRequest('封面地址必须以 /uploads/ 或 http(s):// 开头');
}

/** 标签入参既接受数组也接受逗号分隔字符串，去重后最多 12 个 */
function normalizeTags(input) {
  let list = [];
  if (Array.isArray(input)) list = input;
  else if (typeof input === 'string') list = input.split(',');
  const seen = Object.create(null);
  const result = [];
  for (let i = 0; i < list.length; i += 1) {
    const name = String(list[i] === undefined || list[i] === null ? '' : list[i]).trim().slice(0, 64);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen[key]) continue;
    seen[key] = true;
    result.push(name);
  }
  return result.slice(0, 12);
}

/** 摘要留空时从正文纯文本截 120 字，避免卡片空白 */
function buildSummary(input, contentHtml) {
  const given = String(input === undefined || input === null ? '' : input).trim();
  if (given) return given.slice(0, MAX_SUMMARY);
  const plain = markdown.stripTags(contentHtml).replace(/\s+/g, ' ').trim();
  return plain.slice(0, 120);
}

/**
 * url_key 唯一化。
 * excludeId 用于更新场景：自己占着的 url_key 不算冲突，否则每次保存都会多一个 -2 后缀。
 */
async function uniqueUrlKey(publishedAt, desiredSlug, excludeId) {
  const base = slug.buildUrlKey(publishedAt, desiredSlug);
  return slug.dedupe(base, async (candidate) => {
    const [rows] = await db.query('SELECT id FROM article WHERE url_key = ? LIMIT 1', [candidate]);
    if (!rows.length) return false;
    return Number(rows[0].id) !== Number(excludeId || 0);
  });
}

/** 分类既接受 id 也接受 slug；两者都为空表示未分类 */
async function resolveCategory(categoryId, categorySlug) {
  const id = Number.parseInt(categoryId, 10);
  if (Number.isFinite(id) && id > 0) {
    const [rows] = await db.query('SELECT id FROM category WHERE id = ? LIMIT 1', [id]);
    if (!rows.length) throw errors.badRequest('分类不存在');
    return id;
  }
  const name = String(categorySlug || '').trim();
  if (!name) return null;
  const [rows] = await db.query('SELECT id FROM category WHERE slug = ? LIMIT 1', [name]);
  if (!rows.length) throw errors.badRequest('分类不存在');
  return Number(rows[0].id);
}

/** 按 slug 或名字找标签，找不到就建一个；slug 冲突时追加 -2、-3 */
async function ensureTag(conn, name) {
  let base = slug.normalizeSlug(name);
  if (!base) {
    // 全标点之类的名字 normalizeSlug 会清空，用十六进制兜底保证 slug 非空且稳定
    base = `tag-${Buffer.from(name, 'utf8').toString('hex').slice(0, 32)}`;
  }
  const [existing] = await conn.query(
    'SELECT id FROM tag WHERE slug = ? OR name = ? LIMIT 1',
    [base, name]
  );
  if (existing.length) return Number(existing[0].id);

  let candidate = base;
  for (let n = 2; n <= 50; n += 1) {
    const [clash] = await conn.query('SELECT id FROM tag WHERE slug = ? LIMIT 1', [candidate]);
    if (!clash.length) break;
    candidate = `${base}-${n}`;
  }
  const [result] = await conn.query(
    'INSERT INTO tag (name, slug) VALUES (?, ?)',
    [name, candidate]
  );
  return Number(result.insertId);
}

/** 全量替换文章标签：先清空再写，保证编辑器里删掉的标签真的消失 */
async function syncTags(conn, articleId, names) {
  await conn.query('DELETE FROM article_tag WHERE article_id = ?', [articleId]);
  for (let i = 0; i < names.length; i += 1) {
    const tagId = await ensureTag(conn, names[i]);
    await conn.query(
      'INSERT IGNORE INTO article_tag (article_id, tag_id) VALUES (?, ?)',
      [articleId, tagId]
    );
  }
}

/** 统一把入参整理成可落库的一行，create 与 update 共用，避免两处校验漂移 */
async function buildRow(payload, excludeId) {
  const data = payload || {};
  const title = String(data.title === undefined || data.title === null ? '' : data.title).trim().slice(0, MAX_TITLE);
  if (!title) throw errors.badRequest('请填写文章标题');

  const contentMd = String(data.contentMd === undefined || data.contentMd === null ? '' : data.contentMd);
  if (contentMd.length > MAX_CONTENT) throw errors.badRequest('正文超过 1MB 上限');

  const status = normalizeStatus(data.status);
  const publishedAt = parseUtcDateTime(data.publishedAt);
  const rendered = markdown.render(contentMd);
  const meta = metaService.compute(contentMd);

  // slug 优先级：手填 > 标题 > 时间戳兜底；中文标题可直接做 slug（slug.js 保留 Unicode）
  const desiredSlug = slug.normalizeSlug(data.slug)
    || slug.normalizeSlug(title)
    || `post-${Date.now()}`;
  const urlKey = await uniqueUrlKey(publishedAt, desiredSlug, excludeId);

  return {
    title,
    // url_key 尾段才是真正的 slug（可能带 -2 后缀），按它回填保证 slug 与 url_key 一致
    slugValue: urlKey.split('/').slice(3).join('/'),
    urlKey,
    publishedAt,
    categoryId: await resolveCategory(data.categoryId, data.categorySlug),
    summary: buildSummary(data.summary, rendered.contentHtml),
    contentMd,
    contentHtml: rendered.contentHtml,
    tocJson: JSON.stringify(rendered.tocJson),
    wordCount: meta.wordCount,
    readingMinutes: meta.readingMinutes,
    coverUrl: normalizeCover(data.coverUrl),
    status,
    allowComment: data.allowComment === undefined ? 1 : (data.allowComment ? 1 : 0),
    tags: normalizeTags(data.tags)
  };
}

/** 后台列表：与前台 list 的区别是不过滤 status，且能按状态筛选 */
async function adminList(query) {
  const q = query || {};
  const page = Math.max(1, Number.parseInt(q.page, 10) || 1);
  const pageSize = Math.min(100, Math.max(1, Number.parseInt(q.pageSize, 10) || 20));
  const where = ['1 = 1'];
  const params = [];

  const status = String(q.status || '').trim();
  if (status && STATUSES.indexOf(status) !== -1) {
    where.push('a.status = ?');
    params.push(status);
  }
  if (q.keyword) {
    where.push("(a.title LIKE ? ESCAPE '\\\\' OR a.slug LIKE ? ESCAPE '\\\\')");
    const lit = `%${likeLiteral(q.keyword)}%`;
    params.push(lit, lit);
  }

  const clause = `WHERE ${where.join(' AND ')}`;
  const [countRows] = await db.query(
    `SELECT COUNT(*) AS total FROM article a ${clause}`,
    params
  );
  const total = Number(countRows[0].total) || 0;

  const [rows] = await db.query(
    `SELECT a.id, a.title, a.slug, a.url_key, a.published_at, a.status, a.cover_url,
            a.word_count, a.reading_minutes, a.view_count, a.like_count, a.comment_count,
            a.updated_at, c.name AS category_name
     ${FROM} ${clause} ORDER BY a.published_at DESC, a.id DESC LIMIT ? OFFSET ?`,
    params.concat([pageSize, (page - 1) * pageSize])
  );

  return {
    list: rows.map((row) => ({
      id: Number(row.id),
      title: row.title,
      slug: row.slug,
      url: slug.publicUrl(row.url_key),
      status: row.status,
      coverUrl: row.cover_url || '',
      category: row.category_name || '',
      wordCount: Number(row.word_count) || 0,
      readingMinutes: Number(row.reading_minutes) || 1,
      viewCount: Number(row.view_count) || 0,
      likeCount: Number(row.like_count) || 0,
      commentCount: Number(row.comment_count) || 0,
      publishedAt: db.toIso(row.published_at),
      updatedAt: db.toIso(row.updated_at)
    })),
    total,
    page,
    pageSize,
    pages: Math.max(1, Math.ceil(total / pageSize))
  };
}

/** 编辑器回填：必须给 content_md，不能只给渲染后的 HTML */
async function adminGet(id) {
  const articleId = Number(id) || 0;
  if (!articleId) throw errors.badRequest('文章 id 不合法');
  const [rows] = await db.query(
    `SELECT a.*, c.name AS category_name, c.slug AS category_slug ${FROM} WHERE a.id = ? LIMIT 1`,
    [articleId]
  );
  if (!rows.length) throw errors.notFound('文章不存在');
  const row = rows[0];
  const tags = await loadTags([articleId]);
  return {
    id: Number(row.id),
    title: row.title,
    slug: row.slug,
    url: slug.publicUrl(row.url_key),
    status: row.status,
    publishedAt: db.toIso(row.published_at),
    categoryId: row.category_id === null ? null : Number(row.category_id),
    category: row.category_slug ? { name: row.category_name, slug: row.category_slug } : null,
    summary: row.summary || '',
    contentMd: row.content_md || '',
    contentHtml: row.content_html || '',
    coverUrl: row.cover_url || '',
    allowComment: Number(row.allow_comment) === 1,
    wordCount: Number(row.word_count) || 0,
    readingMinutes: Number(row.reading_minutes) || 1,
    tags: (tags.get(articleId) || []).map((tag) => tag.name)
  };
}

async function create(payload) {
  const row = await buildRow(payload, 0);
  const now = db.utcNow();

  const id = await db.withTransaction(async (conn) => {
    const [result] = await conn.query(
      'INSERT INTO article (title, slug, url_key, published_at, category_id, summary, '
      + 'content_md, content_html, toc_json, word_count, reading_minutes, cover_url, '
      + 'status, allow_comment, created_at, updated_at) '
      + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        row.title, row.slugValue, row.urlKey, row.publishedAt, row.categoryId, row.summary,
        row.contentMd, row.contentHtml, row.tocJson, row.wordCount, row.readingMinutes,
        row.coverUrl, row.status, row.allowComment, now, now
      ]
    );
    const articleId = Number(result.insertId);
    await syncTags(conn, articleId, row.tags);
    return articleId;
  });

  return {
    id,
    url: slug.publicUrl(row.urlKey),
    status: row.status,
    wordCount: row.wordCount,
    readingMinutes: row.readingMinutes,
    toc: JSON.parse(row.tocJson)
  };
}

async function update(id, payload) {
  const articleId = Number(id) || 0;
  if (!articleId) throw errors.badRequest('文章 id 不合法');
  const [exists] = await db.query('SELECT id FROM article WHERE id = ? LIMIT 1', [articleId]);
  if (!exists.length) throw errors.notFound('文章不存在');

  const row = await buildRow(payload, articleId);

  await db.withTransaction(async (conn) => {
    // 刻意不更新 view_count / like_count / comment_count / created_at：
    // 这些是运行时统计与创建时间，后台保存正文不应把它们清零或改写
    await conn.query(
      'UPDATE article SET title = ?, slug = ?, url_key = ?, published_at = ?, category_id = ?, '
      + 'summary = ?, content_md = ?, content_html = ?, toc_json = ?, word_count = ?, '
      + 'reading_minutes = ?, cover_url = ?, status = ?, allow_comment = ?, updated_at = ? '
      + 'WHERE id = ?',
      [
        row.title, row.slugValue, row.urlKey, row.publishedAt, row.categoryId, row.summary,
        row.contentMd, row.contentHtml, row.tocJson, row.wordCount, row.readingMinutes,
        row.coverUrl, row.status, row.allowComment, db.utcNow(), articleId
      ]
    );
    await syncTags(conn, articleId, row.tags);
  });

  return {
    id: articleId,
    url: slug.publicUrl(row.urlKey),
    status: row.status,
    wordCount: row.wordCount,
    readingMinutes: row.readingMinutes,
    toc: JSON.parse(row.tocJson)
  };
}

async function remove(id) {
  const articleId = Number(id) || 0;
  if (!articleId) throw errors.badRequest('文章 id 不合法');
  // article_tag 有 ON DELETE CASCADE，标签关联会跟着清掉；评论没有外键，需要显式删
  const [result] = await db.query('DELETE FROM article WHERE id = ?', [articleId]);
  if (!result.affectedRows) throw errors.notFound('文章不存在');
  await db.query("DELETE FROM comment WHERE target_type = 'article' AND target_id = ?", [articleId]);
  return { id: articleId };
}

module.exports = {
  list,
  recent,
  getByPath,
  neighbors,
  findPublished,
  toSummary,
  likeLiteral,
  // ---- 后台写入侧（T05）----
  adminList,
  adminGet,
  create,
  update,
  remove,
  normalizeTags,
  uniqueUrlKey,
  parseUtcDateTime
};
