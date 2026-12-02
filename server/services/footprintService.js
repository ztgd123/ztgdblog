'use strict';

const db = require('../db');
const errors = require('../errors');

const MAX_PHOTOS = 12;
const LIST_LIMIT = 500;
const REASON_LIMIT = 2000;
const DEFAULT_CATEGORIES = ['旅行', '城市漫步', '展览', '读书', '摄影'];

const LIST_SQL = 'SELECT id, place_name, visit_date, city, category, photos, reason, '
  + 'latitude, longitude, sort_order '
  + 'FROM footprint '
  + 'WHERE latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180 '
  + 'ORDER BY sort_order ASC, visit_date DESC, id DESC LIMIT ' + LIST_LIMIT;

const ADMIN_SQL = 'SELECT id, place_name, visit_date, city, category, photos, reason, '
  + 'latitude, longitude, sort_order, created_at, updated_at '
  + 'FROM footprint ORDER BY sort_order ASC, visit_date DESC, id DESC';

function text(value, limit) {
  return String(value === null || value === undefined ? '' : value).trim().slice(0, limit);
}

function validLat(value) {
  if (value === null || value === undefined || String(value).trim() === '') return false;
  const num = Number(value);
  return Number.isFinite(num) && num >= -90 && num <= 90;
}

function validLng(value) {
  if (value === null || value === undefined || String(value).trim() === '') return false;
  const num = Number(value);
  return Number.isFinite(num) && num >= -180 && num <= 180;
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
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function hasMoreDecimals(value) {
  const raw = String(value === null || value === undefined ? '' : value).trim();
  const match = /^-?\d+(?:\.(\d+))?$/.exec(raw);
  if (!match) return false;
  return Boolean(match[1] && match[1].length > 7);
}

const UPLOAD_PATH_RE = /^\/uploads\/[A-Za-z0-9_\-./%]+$/;

function normalizePhotoUrl(raw) {
  const value = String(raw === null || raw === undefined ? '' : raw).trim();
  if (!value || value.length > 500) return '';
  if (/[\u0000-\u001F\u007F\s\\]/.test(value)) return '';
  if (value.indexOf('/uploads/') === 0) {
    if (value.indexOf('..') !== -1 || !UPLOAD_PATH_RE.test(value)) return '';
    return value;
  }
  if (!/^https?:\/\//i.test(value)) return '';
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
  } catch (err) {
    return '';
  }
  return value;
}

function parsePhotos(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    return [];
  }
}

async function categories() {
  const [rows] = await db.query("SELECT value FROM config WHERE cfg_key = 'footprintCategories' LIMIT 1");
  const row = Array.isArray(rows) && rows.length ? rows[0] : null;
  const parsed = parsePhotos(row && row.value);
  const result = [];
  parsed.forEach((item) => {
    const value = text(item, 50);
    if (value && result.indexOf(value) === -1) result.push(value);
  });
  return result;
}

function normalize(body) {
  const source = body && typeof body === 'object' ? body : {};
  const placeName = text(source.placeName, 200);
  if (!placeName) throw errors.badRequest('地点名不能为空');
  const visitDate = text(source.visitDate, 10);
  if (!validDate(visitDate)) throw errors.badRequest('时间必须是 YYYY-MM-DD 格式的真实日期');
  const lat = Number(source.latitude);
  const lng = Number(source.longitude);
  if (!validLat(lat) || hasMoreDecimals(source.latitude)) throw errors.badRequest('纬度必须在 -90 到 90 之间，最多 7 位小数');
  if (!validLng(lng) || hasMoreDecimals(source.longitude)) throw errors.badRequest('经度必须在 -180 到 180 之间，最多 7 位小数');

  const rawPhotos = Array.isArray(source.photos) ? source.photos : [];
  if (rawPhotos.length > MAX_PHOTOS) throw errors.badRequest('照片最多 ' + MAX_PHOTOS + ' 张');
  const photos = [];
  rawPhotos.forEach((item) => {
    if (text(item, 500).length > 500) throw errors.badRequest('照片地址过长');
    const url = normalizePhotoUrl(item);
    if (!url) throw errors.badRequest('照片地址必须是 http(s) 或站内 /uploads/ 路径');
    if (photos.indexOf(url) === -1) photos.push(url);
  });

  const category = text(source.category, 50);
  const reason = String(source.reason === null || source.reason === undefined ? '' : source.reason).trim().slice(0, REASON_LIMIT);
  const sortOrder = Number(source.sortOrder);
  const order = Number.isFinite(sortOrder) ? Math.max(-9999, Math.min(9999, Math.trunc(sortOrder))) : 0;

  return {
    placeName,
    visitDate,
    city: text(source.city, 100),
    category,
    photos: JSON.stringify(photos),
    reason,
    latitude: lat,
    longitude: lng,
    sortOrder: order
  };
}

function toDto(row, base) {
  const source = row || {};
  const visitDate = String(source.visit_date || '');
  const storedPhotos = parsePhotos(source.photos);
  const photos = [];
  storedPhotos.forEach((item) => {
    const url = normalizePhotoUrl(item);
    if (url && photos.indexOf(url) === -1) photos.push(url);
  });
  return {
    id: Number(source.id) || 0,
    placeName: source.place_name || '',
    visitDate,
    visitMonth: visitDate.slice(0, 7).replace('-', '.'),
    city: source.city || '',
    category: source.category || '',
    photos,
    reason: source.reason || '',
    latitude: Number(source.latitude) || 0,
    longitude: Number(source.longitude) || 0,
    sortOrder: Number(source.sort_order) || 0,
    source: base === 'admin' ? source.created_at || '' : undefined
  };
}

async function listPublic() {
  const [rows] = await db.query(LIST_SQL);
  const list = [];
  const items = Array.isArray(rows) ? rows : [];
  items.forEach((row) => {
    if (!validLat(row.latitude) || !validLng(row.longitude)) return;
    const item = toDto(row, 'public');
    delete item.source;
    list.push(item);
  });
  return { list };
}

async function adminList() {
  const [rows] = await db.query(ADMIN_SQL);
  const list = [];
  const items = Array.isArray(rows) ? rows : [];
  items.forEach((row) => list.push(toDto(row, 'admin')));
  const cats = await categories();
  return { list, categories: cats.length ? cats : DEFAULT_CATEGORIES };
}

async function getById(id) {
  const rowId = Number(id) || 0;
  if (!rowId) throw errors.badRequest('足迹 id 不合法');
  const [rows] = await db.query('SELECT * FROM footprint WHERE id = ? LIMIT 1', [rowId]);
  const row = Array.isArray(rows) && rows.length ? rows[0] : null;
  if (!row) throw errors.notFound('足迹不存在');
  return toDto(row, 'admin');
}

async function create(body) {
  const item = normalize(body);
  const [result] = await db.query(
    'INSERT INTO footprint (place_name, visit_date, city, category, photos, reason, latitude, longitude, sort_order) '
    + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [item.placeName, item.visitDate, item.city, item.category, item.photos, item.reason,
      item.latitude, item.longitude, item.sortOrder]
  );
  return { id: Number(result && result.insertId) || 0 };
}

async function update(id, body) {
  const rowId = Number(id) || 0;
  if (!rowId) throw errors.badRequest('足迹 id 不合法');
  const item = normalize(body);
  const [result] = await db.query(
    'UPDATE footprint SET place_name = ?, visit_date = ?, city = ?, category = ?, photos = ?, '
    + 'reason = ?, latitude = ?, longitude = ?, sort_order = ? WHERE id = ?',
    [item.placeName, item.visitDate, item.city, item.category, item.photos, item.reason,
      item.latitude, item.longitude, item.sortOrder, rowId]
  );
  if (!Number(result && result.affectedRows)) throw errors.notFound('足迹不存在');
  return { id: rowId };
}

async function remove(id) {
  const rowId = Number(id) || 0;
  if (!rowId) throw errors.badRequest('足迹 id 不合法');
  const [result] = await db.query('DELETE FROM footprint WHERE id = ?', [rowId]);
  if (!Number(result && result.affectedRows)) throw errors.notFound('足迹不存在');
  return { id: rowId };
}

module.exports = {
  LIST_SQL,
  ADMIN_SQL,
  MAX_PHOTOS,
  LIST_LIMIT,
  DEFAULT_CATEGORIES,
  listPublic,
  adminList,
  getById,
  create,
  update,
  remove,
  normalize,
  toDto,
  validLat,
  validLng,
  validDate,
  parsePhotos,
  normalizePhotoUrl,
  categories
};
