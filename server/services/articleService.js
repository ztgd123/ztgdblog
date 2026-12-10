'use strict';

const db = require('../db');
const errors = require('../errors');
const slug = require('../slug');
const markdown = require('../markdown');
const metaService = require('./metaService');
const storyService = require('./storyService');
const timezone = require('../../assets/js/timezone');







const SUMMARY_FIELDS = `
  a.id, a.title, a.slug, a.url_key, a.published_at, a.summary, a.cover_url,
  a.word_count, a.reading_minutes, a.view_count, a.like_count, a.comment_count,
  c.name AS category_name, c.slug AS category_slug
`;
const FROM = ' FROM article a LEFT JOIN category c ON c.id = a.category_id '
  + 'LEFT JOIN story_book sb ON sb.id = a.story_book_id ';


function likeLiteral(keyword) {
  return String(keyword || '')
    .replace(/\\/g, '\\\\')
    .replace(/%/g, '\\%')
    .replace(/_/g, '\\_');
}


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
  
  return {
    list: items,
    total,
    page,
    pageSize,
    pages: Math.max(1, Math.ceil(total / pageSize))
  };
}


async function recent(limit) {
  const size = Math.min(20, Math.max(1, Number.parseInt(limit, 10) || 5));
  const [rows] = await db.query(
    `SELECT a.title, a.url_key, a.published_at ${FROM} `
    + "WHERE a.status = 'published' ORDER BY a.published_at DESC, a.id DESC LIMIT ?",
    [size]
  );
  return rows.map((row) => ({
    
    date: timezone.formatMonthDay(db.toIso(row.published_at)),
    title: row.title,
    url: slug.publicUrl(row.url_key)
  }));
}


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


async function findPublished(urlKey) {
  const [rows] = await db.query(
    'SELECT id, title, url_key, published_at FROM article WHERE url_key = ? AND status = ? LIMIT 1',
    [urlKey, 'published']
  );
  return rows[0] || null;
}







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






function parseUtcDateTime(value) {
  if (value === undefined || value === null || value === '') return db.utcNow();
  const raw = String(value).trim().replace(' ', 'T');
  const withZone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(raw) ? raw : `${raw}Z`;
  const date = new Date(withZone);
  if (Number.isNaN(date.getTime())) throw errors.badRequest('发布时间格式不合法');
  return date.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, '');
}


function normalizeCover(value) {
  const url = String(value === undefined || value === null ? '' : value).trim().slice(0, 500);
  if (!url) return '';
  if (url.indexOf('/uploads/') === 0) return url;
  if (/^https?:\/\//i.test(url)) return url;
  throw errors.badRequest('封面地址必须以 /uploads/ 或 http(s):// 开头');
}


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


function buildSummary(input, contentHtml) {
  const given = String(input === undefined || input === null ? '' : input).trim();
  if (given) return given.slice(0, MAX_SUMMARY);
  const plain = markdown.stripTags(contentHtml).replace(/\s+/g, ' ').trim();
  return plain.slice(0, 120);
}





async function uniqueUrlKey(publishedAt, desiredSlug, excludeId) {
  const base = slug.buildUrlKey(publishedAt, desiredSlug);
  return slug.dedupe(base, async (candidate) => {
    const [rows] = await db.query('SELECT id FROM article WHERE url_key = ? LIMIT 1', [candidate]);
    if (!rows.length) return false;
    return Number(rows[0].id) !== Number(excludeId || 0);
  });
}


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


async function ensureTag(conn, name) {
  let base = slug.normalizeSlug(name);
  if (!base) {
    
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

async function resolveStoryBook(conn, input) {
  const [rows] = await conn.query(
    'SELECT id FROM story_book WHERE normalized_name = ? LIMIT 1',
    [input.normalizedName]
  );
  if (rows.length) return Number(rows[0].id);
  try {
    const [result] = await conn.query(
      'INSERT INTO story_book (name, normalized_name) VALUES (?, ?)',
      [input.name, input.normalizedName]
    );
    return Number(result.insertId);
  } catch (err) {
    if (err && err.code === 'ER_DUP_ENTRY') {
      // 唯一键冲突时同事务重查复用，展示名保持首次写法
      const [again] = await conn.query(
        'SELECT id FROM story_book WHERE normalized_name = ? LIMIT 1',
        [input.normalizedName]
      );
      if (again.length) return Number(again[0].id);
    }
    throw err;
  }
}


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

  
  const desiredSlug = slug.normalizeSlug(data.slug)
    || slug.normalizeSlug(title)
    || `post-${Date.now()}`;
  const urlKey = await uniqueUrlKey(publishedAt, desiredSlug, excludeId);
  const storyInput = data.isStory === true ? storyService.normalizeStoryName(data.storyBook) : null;
  if (storyInput && !storyInput.name) throw errors.badRequest('勾选了【是否添加入故事】请填写属于哪本书');

  return {
    title,
    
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
    storyInput,
    tags: normalizeTags(data.tags)
  };
}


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


async function adminGet(id) {
  const articleId = Number(id) || 0;
  if (!articleId) throw errors.badRequest('文章 id 不合法');
  const [rows] = await db.query(
    `SELECT a.*, c.name AS category_name, c.slug AS category_slug, sb.name AS story_book_name ${FROM} WHERE a.id = ? LIMIT 1`,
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
    isStory: Number(row.is_story) === 1,
    storyBook: row.story_book_name || '',
    wordCount: Number(row.word_count) || 0,
    readingMinutes: Number(row.reading_minutes) || 1,
    tags: (tags.get(articleId) || []).map((tag) => tag.name)
  };
}

async function create(payload) {
  const row = await buildRow(payload, 0);
  const now = db.utcNow();

  const id = await db.withTransaction(async (conn) => {
    const storyBookId = row.storyInput ? await resolveStoryBook(conn, row.storyInput) : null;
    const [result] = await conn.query(
      'INSERT INTO article (title, slug, url_key, published_at, category_id, summary, '
      + 'content_md, content_html, toc_json, word_count, reading_minutes, cover_url, '
      + 'status, allow_comment, is_story, story_book_id, created_at, updated_at) '
      + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        row.title, row.slugValue, row.urlKey, row.publishedAt, row.categoryId, row.summary,
        row.contentMd, row.contentHtml, row.tocJson, row.wordCount, row.readingMinutes,
        row.coverUrl, row.status, row.allowComment, row.storyInput ? 1 : 0, storyBookId, now, now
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
    const storyBookId = row.storyInput ? await resolveStoryBook(conn, row.storyInput) : null;
    await conn.query(
      'UPDATE article SET title = ?, slug = ?, url_key = ?, published_at = ?, category_id = ?, '
      + 'summary = ?, content_md = ?, content_html = ?, toc_json = ?, word_count = ?, '
      + 'reading_minutes = ?, cover_url = ?, status = ?, allow_comment = ?, is_story = ?, '
      + 'story_book_id = ?, updated_at = ? '
      + 'WHERE id = ?',
      [
        row.title, row.slugValue, row.urlKey, row.publishedAt, row.categoryId, row.summary,
        row.contentMd, row.contentHtml, row.tocJson, row.wordCount, row.readingMinutes,
        row.coverUrl, row.status, row.allowComment, row.storyInput ? 1 : 0, storyBookId,
        db.utcNow(), articleId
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
  
  adminList,
  adminGet,
  create,
  update,
  remove,
  normalizeTags,
  uniqueUrlKey,
  parseUtcDateTime
};
