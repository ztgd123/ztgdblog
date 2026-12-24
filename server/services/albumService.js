'use strict';

const db = require('../db');
const errors = require('../errors');
const markdown = require('../markdown');

// 空相册没有图片时的兜底封面（外链图床默认图）。
const DEFAULT_COVER = 'https://cdn.jsdelivr.net/gh/ztgd123/picx-images-hosting@main/default/ztgd-default.6c3f00.webp';

const TITLE_LIMIT = 120;
const DESCRIPTION_LIMIT = 500;
const URL_LIMIT = 1000;
const SORT_MIN = -9999;
const SORT_MAX = 9999;
// 不改数据库结构，继续复用 image_url 字段存链接：按 URL 后缀自动区分图片与视频，
// 判断前忽略 ?query 和 #hash，避免带参数的视频链接被误判成图片。
const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v|ogv)(?:[?#].*)?$/i;

function mediaTypeOf(url) {
  return VIDEO_EXT_RE.test(text(url)) ? 'video' : 'image';
}

const URL_MESSAGE = '图片或视频链接必须是完整的 http:// 或 https:// 地址，不能使用相对路径';

function text(value) {
  return String(value === null || value === undefined ? '' : value).trim();
}

// 描述以 Markdown 源码存储（后台编辑需要原文），展示用的 HTML 统一在服务端渲染并 sanitize。
function descriptionHtml(value) {
  const source = text(value);
  return source ? markdown.renderSnippet(source) : '';
}

function parseId(value) {
  const raw = text(value);
  if (!/^\d+$/.test(raw)) throw errors.badRequest('id 不合法');
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id <= 0) throw errors.badRequest('id 不合法');
  return id;
}

// 只接受完整 http/https 绝对地址：禁止相对路径（/uploads、./、//cdn）和 javascript:/data:/ftp: 等协议，
// 避免把危险 scheme 或依赖前端域名拼接的路径写进数据库。
function normalizeImageUrl(value) {
  const url = text(value);
  if (!url) throw errors.badRequest('请填写图片或视频链接');
  if (url.length > URL_LIMIT) throw errors.badRequest(`图片或视频链接不能超过 ${URL_LIMIT} 个字符`);
  if (!/^https?:\/\//i.test(url)) throw errors.badRequest(URL_MESSAGE);
  if (/[\u0000-\u001F\u007F\s\\]/.test(url)) throw errors.badRequest(URL_MESSAGE);
  let parsed;
  try {
    parsed = new URL(url);
  } catch (err) {
    throw errors.badRequest(URL_MESSAGE);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw errors.badRequest(URL_MESSAGE);
  }
  return url;
}

function normalizeAlbum(body) {
  const source = body && typeof body === 'object' ? body : {};
  const title = text(source.title);
  if (!title) throw errors.badRequest('请填写相册标题');
  if (title.length > TITLE_LIMIT) throw errors.badRequest(`相册标题不能超过 ${TITLE_LIMIT} 个字符`);
  const description = text(source.description);
  if (description.length > DESCRIPTION_LIMIT) {
    throw errors.badRequest(`相册描述不能超过 ${DESCRIPTION_LIMIT} 个字符`);
  }

  const rawSort = source.sortOrder;
  let sortOrder = 0;
  if (rawSort !== undefined && rawSort !== null && text(rawSort) !== '') {
    sortOrder = Number(rawSort);
    if (!Number.isInteger(sortOrder) || sortOrder < SORT_MIN || sortOrder > SORT_MAX) {
      throw errors.badRequest(`排序值必须是 ${SORT_MIN} 到 ${SORT_MAX} 之间的整数`);
    }
  }
  return { title, description, sortOrder };
}

function normalizeItem(body) {
  const source = body && typeof body === 'object' ? body : {};
  const imageUrl = normalizeImageUrl(source.imageUrl);
  const description = text(source.description);
  if (description.length > DESCRIPTION_LIMIT) {
    throw errors.badRequest(`图片描述不能超过 ${DESCRIPTION_LIMIT} 个字符`);
  }
  return { imageUrl, description };
}

// 一次查相册、一次查图片后在内存按 album_id 分组，避免每个相册再查一次图片（N+1）。
// 封面不存字段而是动态取 items[0]：新增/删除图片或视频后封面自动跟着最新一项变化，不会出现封面与内容不一致。
async function loadAlbums() {
  const [albumRows] = await db.query(
    'SELECT id, title, description, sort_order, created_at, updated_at '
    + 'FROM album ORDER BY sort_order ASC, id ASC'
  );
  const [itemRows] = await db.query(
    'SELECT id, album_id, image_url, description, created_at '
    + 'FROM album_item ORDER BY album_id ASC, created_at DESC, id DESC'
  );

  const map = new Map();
  const list = [];
  (Array.isArray(albumRows) ? albumRows : []).forEach((row) => {
    const album = {
      id: Number(row.id),
      title: row.title || '',
      description: row.description || '',
      descriptionHtml: descriptionHtml(row.description),
      sortOrder: Number(row.sort_order) || 0,
      cover: DEFAULT_COVER,
      count: 0,
      createdAt: db.toIso(row.created_at),
      updatedAt: db.toIso(row.updated_at),
      items: []
    };
    map.set(album.id, album);
    list.push(album);
  });

  (Array.isArray(itemRows) ? itemRows : []).forEach((row) => {
    const album = map.get(Number(row.album_id));
    if (!album) return;
    album.items.push({
      id: Number(row.id),
      imageUrl: row.image_url || '',
      description: row.description || '',
      descriptionHtml: descriptionHtml(row.description),
      mediaType: mediaTypeOf(row.image_url),
      createdAt: db.toIso(row.created_at)
    });
  });

  list.forEach((album) => {
    album.count = album.items.length;
    // items 已按时间倒序，封面取最新一项（图片或视频）；coverType 交给前端决定用 <img> 还是 <video> 渲染，
    // 不改数据库结构也能让纯视频相册拥有真实封面。
    const coverItem = album.items[0];
    album.cover = coverItem ? coverItem.imageUrl : DEFAULT_COVER;
    album.coverType = coverItem ? coverItem.mediaType : 'image';
  });
  return list;
}

async function listPublic() {
  return loadAlbums();
}

async function adminList() {
  return { list: await loadAlbums() };
}

async function create(body) {
  const data = normalizeAlbum(body);
  // 显式写入 UTC 时间，保证 DATETIME 列始终按 UTC 存储（不依赖数据库服务器时区）。
  const now = db.utcNow();
  const [result] = await db.query(
    'INSERT INTO album (title, description, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    [data.title, data.description, data.sortOrder, now, now]
  );
  return {
    id: Number(result && result.insertId) || 0,
    title: data.title,
    description: data.description,
    descriptionHtml: descriptionHtml(data.description),
    sortOrder: data.sortOrder,
    createdAt: db.toIso(now)
  };
}

async function update(id, body) {
  const albumId = parseId(id);
  const data = normalizeAlbum(body);
  // 先 SELECT 确认存在，再 UPDATE：MySQL 在字段值未变化时 affectedRows 可能为 0，
  // 不能只靠 affectedRows 判断「不存在」。
  const [rows] = await db.query('SELECT id FROM album WHERE id = ? LIMIT 1', [albumId]);
  if (!rows || !rows.length) throw errors.notFound('相册不存在');
  const now = db.utcNow();
  await db.query(
    'UPDATE album SET title = ?, description = ?, sort_order = ?, updated_at = ? WHERE id = ?',
    [data.title, data.description, data.sortOrder, now, albumId]
  );
  return {
    id: albumId,
    title: data.title,
    description: data.description,
    descriptionHtml: descriptionHtml(data.description),
    sortOrder: data.sortOrder,
    updatedAt: db.toIso(now)
  };
}

async function remove(id) {
  const albumId = parseId(id);
  return db.withTransaction(async (conn) => {
    const [rows] = await conn.query('SELECT id FROM album WHERE id = ? LIMIT 1', [albumId]);
    if (!rows || !rows.length) throw errors.notFound('相册不存在');
    // 虽然外键 ON DELETE CASCADE 会级联删图片，这里仍显式删除，语义清晰且不依赖外键一定存在。
    await conn.query('DELETE FROM album_item WHERE album_id = ?', [albumId]);
    await conn.query('DELETE FROM album WHERE id = ?', [albumId]);
    return { id: albumId };
  });
}

async function addItem(albumId, body) {
  const id = parseId(albumId);
  const [albums] = await db.query('SELECT id FROM album WHERE id = ? LIMIT 1', [id]);
  if (!albums || !albums.length) throw errors.notFound('相册不存在');
  const data = normalizeItem(body);
  // 上传时间必须由服务端生成并忽略客户端传入的 createdAt/created_at：
  // 防止伪造历史时间破坏「封面=最新上传」的排序语义。
  const createdAt = db.utcNow();
  const [result] = await db.query(
    'INSERT INTO album_item (album_id, image_url, description, created_at) VALUES (?, ?, ?, ?)',
    [id, data.imageUrl, data.description, createdAt]
  );
  return {
    id: Number(result && result.insertId) || 0,
    albumId: id,
    imageUrl: data.imageUrl,
    description: data.description,
    descriptionHtml: descriptionHtml(data.description),
    mediaType: mediaTypeOf(data.imageUrl),
    createdAt: db.toIso(createdAt)
  };
}

async function removeItem(albumId, itemId) {
  const id = parseId(albumId);
  const picId = parseId(itemId);
  // 删除必须同时带 album_id，防止跨相册误删（前端传错相册 id 时不能删掉别的相册图片）。
  const [result] = await db.query(
    'DELETE FROM album_item WHERE id = ? AND album_id = ?',
    [picId, id]
  );
  if (!Number(result && result.affectedRows)) throw errors.notFound('图片不存在');
  return { id: picId };
}

module.exports = {
  DEFAULT_COVER,
  normalizeImageUrl,
  mediaTypeOf,
  listPublic,
  adminList,
  create,
  update,
  remove,
  addItem,
  removeItem
};
