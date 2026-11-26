'use strict';

const crypto = require('crypto');
const express = require('express');

const db = require('../db');
const auth = require('../auth');
const ipHash = require('../ipHash');
const errors = require('../errors');
const response = require('../response');
const logger = require('../logger');

/**
 * 登录 / 登出 / 当前用户。
 * 鉴权底座（JWT 签发、Cookie 读写、bcrypt 比较）全部复用 server/auth.js，这里只做编排。
 *
 * 登录口是全站唯一的暴力破解面，所以额外加了一层进程内失败计数：
 * 单实例部署（PM2 instances:1）下这个 Map 就是权威计数，不需要 Redis。
 * 成功登录会清零，避免正常用户被历史失败拖累。
 */
const router = express.Router();

const MAX_ATTEMPTS = 5;
const LOCK_MS = 10 * 60 * 1000;

/** key = ip_hash -> { count, resetAt } */
const attempts = new Map();

/**
 * 用户不存在时也走一次 bcrypt 比较，把响应时间拉平。
 * 否则"账号不存在"比"密码错误"快一个数量级，等于把用户名列表送给攻击者。
 */
const DUMMY_HASH = auth.hashPassword(crypto.randomBytes(16).toString('hex'));

function allowAttempt(key) {
  const now = Date.now();
  const record = attempts.get(key);
  if (!record || record.resetAt <= now) {
    attempts.set(key, { count: 1, resetAt: now + LOCK_MS });
    return true;
  }
  record.count += 1;
  return record.count <= MAX_ATTEMPTS;
}

function clearAttempts(key) {
  attempts.delete(key);
}

function sweepAttempts() {
  const now = Date.now();
  attempts.forEach((record, key) => {
    if (record.resetAt <= now) attempts.delete(key);
  });
}

router.post('/login', async (req, res, next) => {
  try {
    const body = req.body || {};
    const username = String(body.username === undefined || body.username === null ? '' : body.username).trim();
    const password = String(body.password === undefined || body.password === null ? '' : body.password);

    if (!username || !password) throw errors.badRequest('请输入账号与密码');
    if (username.length > 64 || password.length > 128) throw errors.badRequest('账号或密码过长');

    const key = ipHash.from(req);
    if (!allowAttempt(key)) {
      throw errors.rateLimited('登录尝试过于频繁，请 10 分钟后再试');
    }

    const [rows] = await db.query(
      'SELECT id, username, password_hash FROM admin_user WHERE username = ? LIMIT 1',
      [username]
    );
    const row = rows[0] || null;
    const matched = auth.comparePassword(password, row ? row.password_hash : DUMMY_HASH);

    if (!row || !matched) {
      logger.warn(`登录失败 user=${username} ip_hash=${key}`);
      throw errors.unauthorized('账号或密码不正确');
    }

    await db.query('UPDATE admin_user SET last_login_at = ? WHERE id = ?', [db.utcNow(), row.id]);

    const token = auth.sign({ id: Number(row.id), username: row.username });
    auth.setCookie(res, token);
    clearAttempts(key);
    sweepAttempts();

    response.sendOk(res, { user: { id: Number(row.id), username: row.username } });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', (req, res, next) => {
  try {
    auth.clearCookie(res);
    response.sendOk(res, { loggedOut: true });
  } catch (err) {
    next(err);
  }
});

/**
 * 当前登录态。用 optionalAuth 而不是 requireAuth：
 * 未登录是正常状态（登录页要判断是否已登录），不该返回 401 让前端 console 一片红。
 */
router.get('/me', auth.optionalAuth, (req, res, next) => {
  try {
    response.sendOk(res, { user: req.user || null });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
