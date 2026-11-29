'use strict';

const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const config = require('./config');
const errors = require('./errors');







function sign(user) {
  
  return jwt.sign(
    { sub: String(user.id), username: user.username },
    config.jwt.secret,
    { expiresIn: config.jwt.expiresIn }
  );
}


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


function requireAuth(req, res, next) {
  const user = verify(tokenFromRequest(req));
  if (!user) return next(errors.unauthorized());
  req.user = user;
  return next();
}


function optionalAuth(req, res, next) {
  const user = verify(tokenFromRequest(req));
  req.user = user || null;
  next();
}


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
