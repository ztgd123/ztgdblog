'use strict';

/**
 * 网易云 weapi 加解密与 Cookie/响应处理工具。
 *
 * 实现要点（与网易前端协议一致，0 依赖）：
 *   1. 随机 16 位字母数字 key；
 *   2. AES-CBC/PKCS#7 两次（先用固定 key，再用随机 key），每次 base64；
 *   3. 随机 key 逆序字符串用 JWK 导入的 RSA 公钥做 PKCS1_V1_5 加密，结果取 hex；
 *   4. 表单体 params=${encodeURIComponent(params)}&encSecKey=${encSecKey}。
 *
 * 安全说明：本文件只处理"加密后的"数据与 Set-Cookie 白名单提取；
 * 禁止在任何日志或错误中输出 Cookie 明文。
 */

const crypto = require('crypto');
const zlib = require('zlib');
const constants = require('./musicConstants');

// weapi 固定常量（集中在此，不散落到其它模块）。
const AES_KEY = '0CoJUm6Qyw8W8jud';
const IV = '0102030405060708';
const MODULUS_HEX = '00e0b509f6259df8642dbc35662901477df22677ec152b5ff68ace615bb7b725152b3ab17a876aea8a5aa76d2e417629ec4ee341f56135fccf695280104e0312ecbda92557c93870114af6c9d05c4f7f0c3685b7a46bee255932575cce10b424d813cfe4875d3e82047b97ddef52741d546b8e289dc6935b3ece0462db0a22b8e7';
const EXPONENT = 'AQAB';

const RANDOM_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const RANDOM_KEY_LENGTH = 16;

// eapi 固定常量：weapi/* 出口被软拦截，eapi 走 interfacepc 域名且请求体格式不同。
const EAPI_KEY = 'e82ckenh8dichen8';
const EAPI_MIDDLE = '36cd479b6b5';

// r174 风格 UA/Referer 由 client 层负责；此层只做纯数据变换。

/** 生成 16 位随机字母数字 key。 */
function randomSecretKey() {
  const bytes = crypto.randomBytes(RANDOM_KEY_LENGTH);
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) out += RANDOM_CHARS[bytes[i] % RANDOM_CHARS.length];
  return out;
}

/** AES-CBC（PKCS#7 自动填充）加密并输出 base64。key 长度决定 128/192/256 变体。 */
function aesCbc(text, key) {
  const keyBuf = Buffer.from(String(key), 'utf8');
  const algorithm = keyBuf.length === 32 ? 'aes-256-cbc'
    : (keyBuf.length === 24 ? 'aes-192-cbc' : 'aes-128-cbc');
  const cipher = crypto.createCipheriv(algorithm, keyBuf, Buffer.from(IV, 'utf8'));
  cipher.setAutoPadding(true);
  const encrypted = Buffer.concat([
    cipher.update(String(text), 'utf8'),
    cipher.final()
  ]);
  return encrypted.toString('base64');
}

/**
 * RSA 加密随机 key 的逆序字符串，输出 hex。
 * 公钥由 n（hex 转 base64url）+ e='AQAB' 以 JWK 形式导入。
 */
function rsaEncSecKey(secretKey) {
  const reversed = String(secretKey).split('').reverse().join('');
  const modulusBase64 = Buffer.from(MODULUS_HEX, 'hex').toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const publicKey = crypto.createPublicKey({
    key: { kty: 'RSA', n: modulusBase64, e: EXPONENT },
    format: 'jwk'
  });
  // Node.js 没有 RSA_PKCS1_V1_5 这个常量；PKCS#1 v1.5 对应的是 RSA_PKCS1_PADDING。
  // 若写成 undefined，publicEncrypt 会静默回退到 RSA_PKCS1_OAEP_PADDING，
  // 网易 weapi 用 v1.5 解密会得到乱码，最终表现为上游拒绝、46004/502。
  const encrypted = crypto.publicEncrypt(
    { key: publicKey, padding: crypto.constants.RSA_PKCS1_PADDING },
    Buffer.from(reversed, 'utf8')
  );
  return encrypted.toString('hex');
}

/**
 * 生成 weapi 表单体所需的两个字段。
 * 返回的 params 已经 encodeURIComponent，encSecKey 为 hex 字符串。
 */
function weapiBody(json) {
  const secretKey = randomSecretKey();
  const plain = JSON.stringify(json === null || json === undefined ? {} : json);
  const first = aesCbc(plain, AES_KEY);
  const params = aesCbc(first, secretKey);
  const encSecKey = rsaEncSecKey(secretKey);
  return { params: encodeURIComponent(params), encSecKey };
}

/** 拼成最终 application/x-www-form-urlencoded 请求体。 */
function toForm(body) {
  return `params=${body.params}&encSecKey=${body.encSecKey}`;
}

/** 便于一次性构造 weapi 表单（测试/上游调用统一走这里）。 */
function buildWeapiForm(json) {
  return toForm(weapiBody(json));
}

/** 生成固定长度的随机十六进制串，用于设备标识（禁止使用真实账号 Cookie）。 */
function randomHex(bytes) {
  return crypto.randomBytes(bytes).toString('hex');
}

/**
 * 构造 eapi 表单。uri 必须带 /api 前缀（与 HTTP 路径 /eapi/... 不同），
 * digest 覆盖 nobody+uri+text+md5forencrypt，上游据此校验请求未被篡改。
 */
function buildEapiForm(uri, json) {
  const text = JSON.stringify(json === null || json === undefined ? {} : json);
  const message = 'nobody' + uri + 'use' + text + 'md5forencrypt';
  const digest = crypto.createHash('md5').update(message, 'utf8').digest('hex');
  const data = uri + '-' + EAPI_MIDDLE + '-' + text + '-' + EAPI_MIDDLE + '-' + digest;
  const cipher = crypto.createCipheriv('aes-128-ecb', Buffer.from(EAPI_KEY, 'utf8'), null);
  cipher.setAutoPadding(true);
  const encrypted = Buffer.concat([cipher.update(data, 'utf8'), cipher.final()]);
  return `params=${encrypted.toString('hex').toUpperCase()}`;
}

/**
 * 生成一套随机设备字段：eapi 同时要求它们出现在 body.header 与 Cookie 头里，
 * 且每次请求都不同；全部随机生成，避免把博主真实 Cookie 发给上游或落库。
 */
function buildDeviceHeader() {
  const osver = ['14.0', '13.0', '12.0', '10.0', '9.0'];
  const appver = ['3.1.2', '3.0.18', '2.10.4'];
  const versioncode = ['200', '201', '202'];
  const resolutions = ['1920x1080', '1366x768', '2560x1440'];
  const pick = (arr) => arr[crypto.randomBytes(1)[0] % arr.length];
  return {
    osver: pick(osver),
    deviceId: randomHex(16),
    os: 'pc',
    appver: pick(appver),
    versioncode: pick(versioncode),
    buildver: String(1700000000 + crypto.randomBytes(2).readUInt16BE(0)),
    resolution: pick(resolutions),
    __csrf: randomHex(16),
    channel: 'netease',
    requestId: randomHex(16),
    NMTID: '00O' + randomHex(19),
    _ntes_nuid: randomHex(16),
    _ntes_nnid: randomHex(16) + ',0',
    WNMCID: randomHex(16),
    WEVNSM: '1.0.0',
    __remember_me: 'true',
    ntes_kaola_ad: '1'
  };
}

/** 把同一个 header 对象拼成 eapi Cookie 头（与 body.header 保持一致）。 */
function deviceCookieString(header) {
  const source = header || {};
  const pairs = [];
  Object.keys(source).forEach((key) => {
    const value = source[key];
    if (value !== undefined && value !== null && value !== '') pairs.push(`${key}=${value}`);
  });
  return pairs.join('; ');
}

/** 拆 body.cookie（"k=v; k2=v2"）并过白名单，兼容上游把 Cookie 放在响应体里的情况。 */
function parseCookieString(cookieStr) {
  const raw = String(cookieStr === null || cookieStr === undefined ? '' : cookieStr);
  if (!raw) return {};
  return parseCookies(raw.split(';'));
}

/**
 * 从 Set-Cookie 响应头中只挑出白名单字段（MUSIC_U / __csrf）。
 * 其它字段（如 __cdf_t、NMTID 等）一律忽略，避免多余敏感信息落库。
 */
function parseCookies(setCookieArray) {
  const result = {};
  const list = Array.isArray(setCookieArray) ? setCookieArray
    : (setCookieArray ? [setCookieArray] : []);
  for (let i = 0; i < list.length; i += 1) {
    const header = String(list[i] || '');
    const firstPair = header.split(';')[0];
    const eq = firstPair.indexOf('=');
    if (eq <= 0) continue;
    const key = firstPair.slice(0, eq).trim();
    const value = firstPair.slice(eq + 1).trim();
    if (constants.COOKIE_WHITELIST.indexOf(key) < 0) continue;
    if (Object.prototype.hasOwnProperty.call(result, key)) continue;
    result[key] = value;
  }
  return result;
}

/** 由白名单 Cookie 对象构造 Cookie 请求头（仅服务端内部使用）。 */
function cookieHeader(cookies) {
  const pairs = [];
  const source = cookies || {};
  for (let i = 0; i < constants.COOKIE_WHITELIST.length; i += 1) {
    const key = constants.COOKIE_WHITELIST[i];
    if (source[key]) pairs.push(`${key}=${source[key]}`);
  }
  return pairs.join('; ');
}

/** 解压上游响应体：只声明 gzip/deflate，不处理 br。 */
function decodeBody(buffer, contentEncoding) {
  const raw = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  const encoding = String(contentEncoding || '');
  try {
    if (/gzip/i.test(encoding)) return zlib.gunzipSync(raw);
    if (/deflate/i.test(encoding)) return zlib.inflateSync(raw);
    return raw;
  } catch (err) {
    return null;
  }
}

module.exports = {
  AES_KEY,
  IV,
  MODULUS_HEX,
  EXPONENT,
  EAPI_KEY,
  EAPI_MIDDLE,
  randomSecretKey,
  aesCbc,
  rsaEncSecKey,
  weapiBody,
  toForm,
  buildWeapiForm,
  buildEapiForm,
  buildDeviceHeader,
  deviceCookieString,
  parseCookies,
  parseCookieString,
  cookieHeader,
  decodeBody
};
