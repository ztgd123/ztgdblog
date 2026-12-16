'use strict';

const jwt = require('jsonwebtoken');
const db = require('../db');
const auth = require('../auth');
const config = require('../config');
const errors = require('../errors');
const slug = require('../slug');
const ratelimit = require('../ratelimit');

const CONTROL_CHARS = /[\u0000-\u001F\u007F]/g;
const MAX_PUZZLE = 500;
const MAX_PASSWORD = 200;

function clean(value) {
  return String(value === undefined || value === null ? '' : value).replace(CONTROL_CHARS, '');
}

function hashPassword(plain) {
  return auth.hashPassword(plain);
}

function verifyPassword(plain, hash) {
  return auth.comparePassword(plain, hash);
}

/**
 * 规范化加密字段：明文密码只在此处转成哈希，绝不写进 row。
 * 为什么取消勾选要清空三列：解绑后不应残留凭据，否则「关了还能解」会造成困惑。
 */
function normalizeEncryptFields(data, oldHash) {
  const input = data || {};
  if (input.isEncrypted !== true) return { isEncrypted: false, hash: null, puzzle: '' };

  const puzzle = clean(input.passwordPuzzle).trim();
  if (!puzzle || puzzle.length > MAX_PUZZLE) throw errors.badRequest('请填写密码谜题');

  const plain = clean(input.readPassword);
  if (!plain) {
    // 为什么留空沿用旧哈希：编辑接口不回显明文，留空是「不修改密码」的唯一表达。
    if (!oldHash) throw errors.badRequest('请填写阅读密码');
    return { isEncrypted: true, hash: oldHash, puzzle };
  }
  if (plain.length > MAX_PASSWORD) throw errors.badRequest('阅读密码不能超过 200 字');
  return { isEncrypted: true, hash: hashPassword(plain), puzzle };
}

async function listPublished() {
  // 为什么显式列字段：SELECT a.* 会把哈希带进公开响应。
  const [rows] = await db.query(
    'SELECT id, title, published_at, password_puzzle, url_key FROM article '
    + "WHERE is_encrypted = 1 AND status = 'published' "
    + 'ORDER BY published_at DESC, id DESC LIMIT 500'
  );
  return rows.map((row) => ({
    id: Number(row.id),
    title: row.title,
    publishedAt: db.toIso(row.published_at),
    puzzle: row.password_puzzle || '',
    url: slug.publicUrl(row.url_key)
  }));
}

function credentialName(id) {
  return `ztgd_u_${Number(id)}`;
}

function signUnlock(id) {
  // 为什么凭据只放 aid 与 typ：泄露凭据也不等于泄露密码，且不能跨篇复用。
  return jwt.sign({ aid: Number(id), typ: 'unlock' }, config.jwt.secret, { expiresIn: '12h' });
}

function verifyUnlock(token, id) {
  if (!token || typeof token !== 'string') return false;
  try {
    const payload = jwt.verify(token, config.jwt.secret);
    return Boolean(payload && payload.typ === 'unlock' && Number(payload.aid) === Number(id));
  } catch (err) {
    return false;
  }
}

function isUnlocked(req, id) {
  const cookies = auth.parseCookies(req && req.headers ? req.headers.cookie : '');
  return verifyUnlock(cookies[credentialName(id)], id);
}

async function unlock(id, password, ipHash) {
  const articleId = Number(id);
  if (!Number.isFinite(articleId) || articleId <= 0) throw errors.badRequest('密码不对，再试一次');

  // 为什么先记失败再校验：第 6 次即便密码正确也必须被挡住，且错误文案不区分原因。
  if (!ratelimit.allowUnlock(ipHash, articleId)) throw errors.rateLimited('密码不对，再试一次');

  const [rows] = await db.query(
    'SELECT id, title, url_key, read_password_hash FROM article '
    + "WHERE id = ? AND is_encrypted = 1 AND status = 'published' LIMIT 1",
    [articleId]
  );
  if (!rows.length) throw errors.notFound('文章不存在');

  const plain = clean(password);
  if (!plain || !verifyPassword(plain, rows[0].read_password_hash)) {
    throw errors.badRequest('密码不对，再试一次');
  }

  ratelimit.clearUnlock(ipHash, articleId);
  return {
    row: {
      id: Number(rows[0].id),
      title: rows[0].title,
      url: slug.publicUrl(rows[0].url_key)
    },
    token: signUnlock(articleId)
  };
}

module.exports = {
  normalizeEncryptFields,
  hashPassword,
  verifyPassword,
  listPublished,
  credentialName,
  signUnlock,
  verifyUnlock,
  isUnlocked,
  unlock
};
