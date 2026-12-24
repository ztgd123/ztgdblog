'use strict';

const db = require('../db');
const slug = require('../slug');

const visible = "a.status = 'published' AND a.is_encrypted = 0";
const defaults = ['电影', '动漫', '电视剧', '纪录片'];

function check(value, message) {
  if (!value) throw Object.assign(new Error(message), { movieInput: true });
}

function text(value, max, pattern) {
  if (value == null) return '';
  check(typeof value === 'string' && value.length <= max && !/[\x00-\x08\x0b-\x1f\x7f]/.test(value), '字段类型、字符或长度不正确');
  const result = value.trim();
  check(!result || !pattern || pattern.test(result), '请核对年份、评分、日期或文章编号');
  return result;
}

const { poster, identity } = require('./movieTmdb');

function id(value) {
  check(typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value) && BigInt(value) <= 18446744073709551615n, '编号无效');
  return value;
}

function article(title, key) {
  if (!key) return null;
  const url = slug.publicUrl(key);
  return /^\/\d{4}\/\d{2}\/\d{2}\/[^/\\]+$/.test(url) && !/\/\.{1,2}$/.test(url) ? { title, url } : null;
}

async function articles(query) {
  const [rows] = await db.query(`SELECT CAST(a.id AS CHAR) AS id, a.title, a.url_key FROM article a
    WHERE ${visible} AND LOCATE(?, a.title) > 0 ORDER BY a.published_at DESC, a.id DESC LIMIT 30`, [query]);
  return rows.flatMap(row => {
    const link = article(row.title, row.url_key);
    return link ? [{ id: row.id, ...link }] : [];
  });
}

async function state(conn, write) {
  const [[row]] = await conn.query('SELECT revision, imported_at FROM movie_state WHERE id = 1 AND initialized = 1 ' + (write ? 'FOR UPDATE' : 'FOR SHARE'));
  if (!row || !Number.isSafeInteger(row.revision + 1)) throw new Error('Invalid movie state');
  return row;
}

async function categories(conn) {
  const [rows] = await conn.query('SELECT CAST(c.id AS CHAR) AS id, name FROM movie_category c ORDER BY c.id DESC');
  return rows;
}

function read(editing) {
  return db.withTransaction(async conn => {
    const { revision } = await state(conn, false);
    const data = { categories: await categories(conn) };
    if (editing) data.revision = revision;
    const [rows] = await conn.query(`SELECT CAST(m.id AS CHAR) AS id, CAST(m.category_id AS CHAR) AS category,
      m.title, m.poster, m.tmdb_type AS tmdbType, CAST(m.tmdb_id AS CHAR) AS tmdbId,
      m.metadata_reviewed, m.release_year, m.tmdb_rating AS rating, m.genre, m.director, m.actors, m.summary, m.watched,
      CAST(m.article_id AS CHAR) AS articleId, a.title AS articleTitle, a.url_key
      FROM movie_record m LEFT JOIN article a ON a.id = m.article_id AND ${visible} ORDER BY m.id DESC`);
    data.items = rows.map(({ articleId, articleTitle, url_key, metadata_reviewed, release_year, rating, watched, ...item }) => {
      if (!metadata_reviewed && !item.tmdbId) {
        Object.assign(item, { poster: '', genre: '', director: '', actors: '', summary: '' });
        release_year = null;
      }
      if (!poster(item.poster)) item.poster = '';
      item.year = String(release_year || '');
      item.rating = !item.tmdbId || rating == null ? '' : String(Number(rating));
      item.watched = watched || '';
      if (editing) item.articleId = articleId || '';
      const link = article(articleTitle, url_key);
      if (link) item.article = link;
      return item;
    });
    return data;
  });
}

async function movie(conn, body, importing = false) {
  const title = text(body.title, 180);
  const watched = text(body.watched, 10, /^\d{4}-\d\d-\d\d$/);
  const image = importing ? '' : text(body.poster, 512);
  check(title && body.category, '请填写片名并选择分类');
  check(!image || poster(image), '海报仅支持 https://image.tmdb.org/t/p/ 下的 TMDB 原址');
  const linked = !importing && [body.tmdbType, body.tmdbId].some(value => value != null && value !== '');
  if (linked) identity(body.tmdbType, body.tmdbId);
  const score = importing ? '' : text(body.rating, 4, /^(?:\d(?:\.\d{1,2})?|10(?:\.0)?)$/);
  check(!score || linked, '请先匹配 TMDB 条目再填写评分');
  if (watched) {
    const date = new Date(watched);
    check(Number.isFinite(+date) && date.toISOString().startsWith(watched) && watched >= '1000-01-01', '观影日期无效');
  }
  let articleId = text(body.articleId, 20);
  if (articleId) {
    const [[row]] = await conn.query(`SELECT a.title, a.url_key FROM article a WHERE a.id = CAST(? AS UNSIGNED) AND ${visible} FOR SHARE`, [id(articleId)]);
    if (!row || !article(row.title, row.url_key)) {
      check(importing, '文章已不可访问，请重新选择或取消关联');
      articleId = null;
    }
  }
  return {
    title, watched: watched || null, poster: image, category_id: id(body.category), article_id: articleId || null,
    tmdb_type: linked ? body.tmdbType : null, tmdb_id: linked ? body.tmdbId : null,
    tmdb_rating: score || null, metadata_reviewed: importing ? 0 : 1,
    release_year: text(body.year, 4, /^[12]\d{3}$/) || null,
    genre: text(body.genre, 200), director: text(body.director, 500), actors: text(body.actors, 1600),
    summary: text(body.summary, 6000)
  };
}

function category(body) {
  const name = text(body.name, 32);
  check(name, '分类名称不能为空');
  return { name };
}

async function write(change) {
  try {
    return await db.withTransaction(async conn => {
      const current = await state(conn, true);
      const result = await change(conn, current);
      await conn.query('UPDATE movie_state SET revision = revision + 1 WHERE id = 1');
      return { ...result, revision: current.revision + 1 };
    });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') check(false, '分类名称重复');
    if (err.code === 'ER_ROW_IS_REFERENCED_2') check(false, '已有记录的分类需先移出记录');
    if (err.code === 'ER_NO_REFERENCED_ROW_2') check(false, '关联分类或文章不存在');
    throw err;
  }
}

function modify(kind, action, key, body) {
  return write(async (conn, current) => {
    check(body.revision === current.revision, '记录已变化，请刷新后重新编辑');
    const group = kind === 'categories';
    const table = group ? 'movie_category' : 'movie_record';
    const where = `FROM ${table} WHERE id = CAST(? AS UNSIGNED)`;
    if (action !== 'create') {
      const [[found]] = await conn.query(`SELECT 1 ${where}`, [id(key)]);
      check(found, '记录不存在');
    }
    if (action === 'delete') {
      if (group) check((await categories(conn)).length > 1, '请保留一个分类');
      await conn.query(`DELETE ${where}`, [key]);
      return;
    }
    const fields = group ? category(body) : await movie(conn, body);
    if (action === 'create') await conn.query(`INSERT INTO ${table} SET ?`, [fields]);
    else await conn.query(`UPDATE ${table} SET ? WHERE id = CAST(? AS UNSIGNED)`, [fields, key]);
  });
}

function importLegacy(data) {
  check(data && Number.isSafeInteger(data.revision) && data.revision >= 0 && Array.isArray(data.categories) && data.categories.length && Array.isArray(data.items), '旧版数据格式错误');
  const seen = new Set();
  function legacyKey(row) {
    check(row && typeof row.id === 'string' && /^[\da-f-]{2,36}$/.test(row.id) && !seen.has(row.id), '旧版编号错误或重复');
    seen.add(row.id);
    return row.id;
  }
  return write(async (conn, current) => {
    check(!current.imported_at && !current.revision, '已导入或影视库已被编辑，拒绝覆盖');
    const existing = await categories(conn);
    const [records] = await conn.query('SELECT 1 FROM movie_record LIMIT 1 FOR UPDATE');
    check(!records.length && existing.length === defaults.length && existing.every((c, i) => c.name === defaults[i]), '仅允许导入到未使用的初始影视库');
    const mapped = new Map();
    await conn.query('DELETE FROM movie_category');
    for (const row of data.categories.slice().reverse()) {
      const key = legacyKey(row);
      await conn.query('INSERT INTO movie_category SET ?', [category(row)]);
      const [[result]] = await conn.query('SELECT CAST(LAST_INSERT_ID() AS CHAR) AS id');
      mapped.set(key, result.id);
    }
    let detached = 0;
    for (const row of data.items.slice().reverse()) {
      legacyKey(row);
      const fields = await movie(conn, { ...row, category: mapped.get(row.category) }, true);
      if (row.articleId && !fields.article_id) detached++;
      await conn.query('INSERT INTO movie_record SET ?', [fields]);
    }
    await conn.query('UPDATE movie_state SET imported_at = UTC_TIMESTAMP() WHERE id = 1');
    return { categories: mapped.size, items: data.items.length, detached };
  });
}

module.exports = { check, text, poster, read, modify, articles, importLegacy };
