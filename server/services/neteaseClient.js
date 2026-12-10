'use strict';

/**
 * 网易云上游 HTTP 客户端（Node 16，无 fetch，0 npm 依赖）。
 *
 * 所有上游调用集中在 qrKey/qrCheck/playlist/playerUrl 四个方法；
 * 统一超时、UA/Referer/Origin、gzip/deflate 解码与错误归一（46004）。
 * weapi/* 出口被软拦截，扫码与取链改走 interfacepc 的 eapi；歌单仍是明文。
 * 禁止跟随重定向；禁止把上游 URL/Cookie 写进日志或错误对象。
 */

const https = require('https');

const config = require('../config');
const errors = require('../errors');
const logger = require('../logger');
const cryptoUtil = require('./neteaseCrypto');
const constants = require('./musicConstants');

const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 '
  + '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const REFERER = 'https://music.163.com/';
const ORIGIN = 'https://music.163.com';
const HOST = 'https://music.163.com';
const EAPI_HOST = 'https://interfacepc.music.163.com';

/** 上游路径集中定义；weapi/* 出口被拦，eapi 走 interfacepc，歌单仍走明文 api。 */
const ENDPOINTS = Object.freeze({
  QR_KEY: `${EAPI_HOST}/eapi/login/qrcode/unikey`,
  QR_CHECK: `${EAPI_HOST}/eapi/login/qrcode/client/login`,
  PLAYER_URL: `${EAPI_HOST}/eapi/song/enhance/player/url/v1`,
  PLAYLIST: `${HOST}/api/v6/playlist/detail`
});

/** eapi 加密用 uri 带 /api 前缀，与 HTTP 路径 /eapi/... 不同。 */
const EAPI_CRYPT_URI = Object.freeze({
  QR_KEY: '/api/login/qrcode/unikey',
  QR_CHECK: '/api/login/qrcode/client/login',
  PLAYER_URL: '/api/song/enhance/player/url/v1'
});

const TIMEOUT_MS = config.music.requestTimeoutMs;

/** 统一的"上游不可用"错误：固定中文文案，不含任何上游细节。 */
function upstreamFailure() {
  return errors.musicUpstreamFailed();
}

/**
 * 底层 HTTPS 请求：返回 {statusCode, headers, body}。
 * options.form 存在时发 POST（urlencoded），否则发 GET。
 */
function performRequest(url, options) {
  return new Promise((resolve, reject) => {
    const opts = options || {};
    let target;
    try {
      target = new URL(String(url));
    } catch (err) {
      reject(upstreamFailure());
      return;
    }
    if (target.protocol !== 'https:') {
      reject(upstreamFailure());
      return;
    }

    const form = opts.form || null;
    const headers = Object.assign({
      'Accept': 'application/json, text/plain, */*',
      'Accept-Encoding': 'gzip, deflate',
      'Accept-Language': 'zh-CN,zh;q=0.9',
      'User-Agent': USER_AGENT,
      'Referer': REFERER,
      'Origin': ORIGIN
    }, opts.headers || {});
    if (form !== null) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      headers['Content-Length'] = Buffer.byteLength(form, 'utf8');
    }
    const cookieStr = opts.rawCookie !== undefined && opts.rawCookie !== null
      ? String(opts.rawCookie)
      : cryptoUtil.cookieHeader(opts.cookies);
    if (cookieStr) headers.Cookie = cookieStr;

    let settled = false;
    const failOnce = () => {
      if (settled) return;
      settled = true;
      reject(upstreamFailure());
    };

    const req = https.request({
      hostname: target.hostname,
      port: target.port || 443,
      path: `${target.pathname}${target.search}`,
      method: form !== null ? 'POST' : 'GET',
      headers,
      timeout: TIMEOUT_MS
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        if (settled) return;
        settled = true;
        resolve({
          statusCode: res.statusCode || 0,
          headers: res.headers || {},
          body: Buffer.concat(chunks)
        });
      });
      res.on('error', failOnce);
    });
    req.setTimeout(TIMEOUT_MS, () => req.destroy());
    req.on('error', failOnce);
    req.on('timeout', failOnce);
    if (form !== null) req.write(form, 'utf8');
    req.end();
  });
}

/** 将响应体解析为 JSON；解码失败/JSON 非法归一为 46004。 */
function parseJsonResponse(response) {
  const decoded = cryptoUtil.decodeBody(response.body, response.headers['content-encoding']);
  if (!decoded) throw upstreamFailure();
  let json;
  try {
    json = JSON.parse(decoded.toString('utf8'));
  } catch (err) {
    throw upstreamFailure();
  }
  if (!json || typeof json !== 'object') throw upstreamFailure();
  return json;
}

/**
 * 统一 JSON 请求：plainForm 存在时发明文表单；body 非空时兼容保留 weapi 加密。
 * 当前扫码/取链已改走 requestEapiJson，此处仅 playlist 使用明文路径。
 * cookies 只在服务端内部传递。
 */
async function requestJson(url, body, cookies, plainForm) {
  let form;
  if (plainForm !== undefined && plainForm !== null) {
    form = plainForm;
  } else if (body !== null && body !== undefined) {
    form = cryptoUtil.buildWeapiForm(body);
  } else {
    form = null;
  }
  const response = await performRequest(url, { form, cookies });
  if (response.statusCode < 200 || response.statusCode >= 300) {
    logger.warn(`网易云上游返回状态码 ${response.statusCode}`);
    throw upstreamFailure();
  }
  return parseJsonResponse(response);
}

/** eapi 请求：设备头同时进 body.header 与 Cookie 头，会话 Cookie 合并进同一个头。 */
async function requestEapiJson(url, cryptUri, body, cookies) {
  const header = cryptoUtil.buildDeviceHeader();
  const list = constants.COOKIE_WHITELIST;
  for (let i = 0; i < list.length; i += 1) {
    const key = list[i];
    if (cookies && cookies[key]) header[key] = cookies[key];
  }
  const fullBody = Object.assign({}, body, { e_r: false, header });
  const form = cryptoUtil.buildEapiForm(cryptUri, fullBody);
  const response = await performRequest(url, {
    form,
    rawCookie: cryptoUtil.deviceCookieString(header)
  });
  if (response.statusCode < 200 || response.statusCode >= 300) {
    logger.warn(`网易云上游返回状态码 ${response.statusCode}`);
    throw upstreamFailure();
  }
  return { json: parseJsonResponse(response), response };
}

/**
 * 校验上游 URL 是否在域名白名单内，否则抛 46004（固定文案，不含 URL）。
 * @private 供 routes/music.js 在流式转发前复用。
 */
function assertHost(url) {
  if (!constants.isAllowedUpstreamUrl(url)) throw upstreamFailure();
}

/**
 * 网易 eapi 返回的音频直链是 http://m801.music.126.net/...，而 music.126.net 全程支持 https。
 * 只把协议升为 https，且用升级后的地址预检白名单：升级后仍不在白名单的域名原样返回，
 * 由调用方 assertHost 拒绝，避免“升级协议”变成绕过白名单的通道。
 * 只替换协议前缀而不用 URL.toString()，保证签名 query 的字节（大小写/百分号编码）完全不变。
 */
function upgradeAudioUrl(raw) {
  const text = String(raw === null || raw === undefined ? '' : raw);
  let target;
  try {
    target = new URL(text);
  } catch (err) {
    return text;
  }
  if (target.protocol !== 'http:') return text;
  const upgraded = `https:${text.slice('http:'.length)}`;
  try {
    assertHost(upgraded);
    return upgraded;
  } catch (err) {
    return text;
  }
}

/** 生成扫码 unikey。返回 {key, code}。 */
async function qrKey() {
  const { json } = await requestEapiJson(
    ENDPOINTS.QR_KEY, EAPI_CRYPT_URI.QR_KEY, { type: 1 }
  );
  if (Number(json.code) !== 200) throw upstreamFailure();
  const key = json.unikey || (json.data && json.data.unikey);
  if (!key) throw upstreamFailure();
  return { key: String(key), code: Number(json.code) };
}

/**
 * 扫码状态检查。返回 {code, cookies, nickname}。
 * 803 时 Cookie 兼容 Set-Cookie 与 body.cookie 两个来源，且只取白名单；
 * 801/802/800 无 Cookie。
 */
async function qrCheck(key) {
  const { json, response } = await requestEapiJson(
    ENDPOINTS.QR_CHECK,
    EAPI_CRYPT_URI.QR_CHECK,
    { key: String(key), type: 1, csrf_token: '' }
  );
  const code = Number(json.code);
  const nickname = String(json.nickname || (json.data && json.data.nickname) || '');
  const cookies = code === constants.QR_CODE.SUCCESS
    ? Object.assign(
        {},
        cryptoUtil.parseCookieString(json.cookie),
        cryptoUtil.parseCookies(response.headers['set-cookie'])
      )
    : {};
  return { code, cookies, nickname: nickname.slice(0, 64) };
}

/**
 * 将网易云 playlist.tracks 映射为统一字段（前后端契约）。
 * 此函数是纯函数，便于一次性冒烟脚本验证字段映射。
 * coverUrl 是远端地址，仅服务端内部使用；最终 cover 由缓存服务换成本地路径。
 */
function mapPlaylistTracks(rawTracks) {
  const list = Array.isArray(rawTracks) ? rawTracks : [];
  const out = [];
  for (let i = 0; i < list.length && out.length < config.music.maxTracks; i += 1) {
    const item = list[i] || {};
    const id = Number(item.id);
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    const artists = Array.isArray(item.ar) ? item.ar
      : (Array.isArray(item.artists) ? item.artists : []);
    const artist = artists
      .map((person) => String((person && person.name) || '').trim())
      .filter(Boolean)
      .join(' / ');
    const albumObj = item.al || item.album || {};
    out.push({
      id,
      name: String(item.name || '').slice(0, 200),
      artist: artist.slice(0, 300),
      album: String(albumObj.name || '').slice(0, 200),
      coverUrl: String(albumObj.picUrl || albumObj.pic || ''),
      cover: '',
      streamUrl: `/api/music/stream?song=${id}`
    });
  }
  return out;
}

/** 拉取固定歌单详情（明文档接口，无 Cookie）。返回 {tracks}。 */
async function playlist(id) {
  const form = `id=${encodeURIComponent(String(id))}`
    + `&n=${config.music.maxTracks}&s=0&t=0`;
  const json = await requestJson(ENDPOINTS.PLAYLIST, null, null, form);
  if (Number(json.code) !== 200 || !json.playlist) throw upstreamFailure();
  const rawTracks = Array.isArray(json.playlist.tracks) ? json.playlist.tracks : [];
  return { tracks: mapPlaylistTracks(rawTracks) };
}

/**
 * 取播放直链。返回 URL 字符串；无可用音源时返回空串。
 * 上游异常归一为 46004；URL 域名不在白名单时同样 46004。
 */
async function playerUrl(id, cookies, quality) {
  const { json } = await requestEapiJson(
    ENDPOINTS.PLAYER_URL,
    EAPI_CRYPT_URI.PLAYER_URL,
    {
      ids: JSON.stringify([Number(id)]),
      level: quality || constants.DEFAULT_QUALITY,
      encodeType: 'aac',
      csrf_token: ''
    },
    cookies
  );
  const data = Array.isArray(json.data) ? json.data : [];
  const first = data[0] || {};
  const url = String(first.url || '');
  if (!url) return '';
  const finalUrl = upgradeAudioUrl(url);
  assertHost(finalUrl);
  return finalUrl;
}

/** 公开 UA/Referer 供流式代理复用，避免各处重复定义。 */
const HEADERS = Object.freeze({ USER_AGENT, REFERER, ORIGIN });

module.exports = {
  ENDPOINTS,
  EAPI_CRYPT_URI,
  HEADERS,
  TIMEOUT_MS,
  performRequest,
  requestJson,
  requestEapiJson,
  assertHost,
  qrKey,
  qrCheck,
  mapPlaylistTracks,
  playlist,
  playerUrl
};
