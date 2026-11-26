'use strict';

const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const config = require('./config');
const errors = require('./errors');

/**
 * 鉴权底座：JWT + HttpOnly Cookie。
 * 用 Cookie 而非 localStorage：令牌不暴露给 JS，XSS 即使打进来也拿不到长期凭据。
 * Cookie 解析自己写 20 行，省掉 cookie-parser 这个依赖。
 */

function sign(user) {
  // sub 存字符串，避免 MySQL BIGINT 在 JS 里超过安全整数时精度丢失（分管理员场景 id 很小，但保持习惯）
  return jwt.sign(
    { sub: String(user.id), username: user.username },
    config.jwt.secret,
    { expiresIn: config.jwt.expiresIn }
  );
}

/** 校验失败一律返回 null，由调用方决定抛 401；不要把 jwt 的原始错误文案漏给用户 */
function verify(token) {
  if (!token || typeof token !== 'string') return null;
  try {
    const payload = jwt.verify(token, config.jwt.secret);
    if (!payload || !payload.sub) return null;
    return { id: Number(payload.sub), username: payload.username || '' };
  } catch (err) {
    return null;
  }
}

/** 解析 Cookie 头：处理 quoted value 与重复 name，取第一个有效值 */
function parseCookies(header) {
  const result = {};
  if (typeof header !== 'string' || !header) return result;
  const pairs = header.split(';');
  for (let i = 0; i < pairs.length; i += 1) {
    const eq = pairs[i].indexOf('=');
    if (eq < 0) continue;
    const key = pairs[i].slice(0, eq).trim();
    let value = pairs[i].slice(eq + 1).trim();
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    if (key && !Object.prototype.hasOwnProperty.call(result, key)) result[key] = value;
  }
  return result;
}

/** 优先 Cookie，其次 Authorization: Bearer（方便 curl / 自动化验收） */
function tokenFromRequest(req) {
  const cookies = parseCookies(req && req.headers ? req.headers.cookie : '');
  if (cookies[config.cookie.name]) return cookies[config.cookie.name];
  const auth = req && req.headers ? req.headers.authorization : '';
  if (typeof auth === 'string' && /^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, '').trim();
  return '';
}

function setCookie(res, token) {
  res.cookie(config.cookie.name, token, {
    httpOnly: config.cookie.httpOnly,
    sameSite: config.cookie.sameSite,
    secure: config.cookie.secure,
    maxAge: config.cookie.maxAge,
    path: config.cookie.path
  });
}

function clearCookie(res) {
  res.clearCookie(config.cookie.name, {
    httpOnly: config.cookie.httpOnly,
    sameSite: config.cookie.sameSite,
    secure: config.cookie.secure,
    path: config.cookie.path
  });
}

/** 后台接口统一前置中间件：把 req.user 填好再放行 */
function requireAuth(req, res, next) {
  const user = verify(tokenFromRequest(req));
  if (!user) return next(errors.unauthorized());
  req.user = user;
  return next();
}

/** 可选登录态：用于前台"如果已登录就显示管理入口"这类增强，未登录不报错 */
function optionalAuth(req, res, next) {
  const user = verify(tokenFromRequest(req));
  req.user = user || null;
  next();
}

/** bcryptjs 是纯 JS 零依赖，避开 bcrypt 在宝塔上的 node-gyp 编译 */
function hashPassword(plain) {
  return bcrypt.hashSync(String(plain || ''), 10);
}

function comparePassword(plain, hash) {
  if (!plain || !hash) return false;
  try {
    return bcrypt.compareSync(String(plain), String(hash));
  } catch (err) {
    return false;
  }
}

module.exports = {
  sign,
  verify,
  parseCookies,
  tokenFromRequest,
  setCookie,
  clearCookie,
  requireAuth,
  optionalAuth,
  hashPassword,
  comparePassword
};
