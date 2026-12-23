'use strict';

const db = require('../db');
const errors = require('../errors');


const STATUSES = ['pending', 'active', 'hidden', 'rejected'];

function normalizeRelation(value = 'mutual') {
  if (value !== 'mutual' && value !== 'following') throw errors.badRequest('链接关系不合法');
  return value;
}

function normalizeStatus(value) {
  const status = String(value === null || value === undefined ? '' : value);
  if (STATUSES.indexOf(status) === -1) throw errors.badRequest('友链状态不合法');
  return status;
}

function text(value, max, label, min) {
  const raw = String(value === null || value === undefined ? '' : value).trim().slice(0, max);
  if (min && raw.length < min) throw errors.badRequest(`${label}至少填写 ${min} 个字`);
  return raw;
}






function httpUrl(value, label) {
  const raw = String(value === null || value === undefined ? '' : value).trim();
  if (!/^https?:\/\//i.test(raw)) throw errors.badRequest(`${label}必须以 http(s):// 开头`);
  let parsed;
  try {
    parsed = new URL(raw);
  } catch (err) {
    throw errors.badRequest(`${label}格式不正确`);
  }
  if (parsed.username || parsed.password) throw errors.badRequest(`${label}不能包含登录信息`);
  const host = parsed.hostname.toLowerCase();
  const isPrivate = host === 'localhost'
    || host === '::1'
    || host.endsWith('.localhost')
    || /^127\./.test(host)
    || /^10\./.test(host)
    || /^192\.168\./.test(host)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(host);
  if (isPrivate) throw errors.badRequest(`${label}不能指向本机或内网地址`);
  return raw.slice(0, 500);
}

function maxPosts(value) {
  if (value === undefined || value === null || value === '') return 5;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 5;
  const floored = Math.floor(numeric);
  if (floored < 0) return 0;
  if (floored > 50) return 50;
  return floored;
}

function toAdminDto(row) {
  return {
    id: Number(row.id),
    name: row.name,
    url: row.url,
    description: row.description || '',
    logoText: row.logo_text || '',
    logoUrl: row.logo_url || '',
    rssUrl: row.rss_url || '',
    maxPosts: maxPosts(row.max_posts),
    sortOrder: Number(row.sort_order) || 0,
    relation: row.relation || 'mutual',
    status: row.status
  };
}


async function createApplication(payload) {
  const data = payload || {};
  const name = text(data.name, 64, '站名', 2);
  const url = httpUrl(data.url, '地址');
  const description = text(data.description, 255, '描述', 4);
  const logoUrl = httpUrl(data.logoUrl, 'Logo 地址');
  const rssUrl = httpUrl(data.rssUrl, 'RSS 地址');

  const [duplicates] = await db.query(
    "SELECT id FROM link WHERE (url = ? OR name = ?) AND status IN ('pending','active') LIMIT 1",
    [url, name]
  );
  if (duplicates.length) throw errors.conflict('该站名或网址已存在，或正在审核中');

  const [result] = await db.query(
    'INSERT INTO link (name, url, description, logo_text, logo_url, rss_url, sort_order, status) '
    + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [name, url, description, name.slice(0, 2), logoUrl, rssUrl, 0, 'pending']
  );
  return { id: Number(result.insertId), status: 'pending' };
}

module.exports = { STATUSES, normalizeStatus, normalizeRelation, httpUrl, text, maxPosts, toAdminDto, createApplication };
