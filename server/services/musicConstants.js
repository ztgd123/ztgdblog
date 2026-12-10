'use strict';

/**
 * 音乐功能共享常量。
 *
 * 安全约定：本文件集中保存所有配置键名、私密键判定、Cookie 白名单与上游域名白名单，
 * 其它模块不得重复定义这些字面量。Cookie 值本身永远不会出现在本文件的任何导出中。
 */

const CONFIG_KEYS = Object.freeze({
  ENABLED: 'music_enabled',
  PLAYLIST_ID: 'music_playlist_id',
  CACHE_TTL_HOURS: 'music_cache_ttl_hours',
  QUALITY: 'music_quality',
  SESSION_COOKIE: 'music_session_cookie',
  COOKIE_META: 'music_cookie_meta'
});

/** 完全隐藏的配置键：GET /config 剔除、PUT /config 拒绝、备份脱敏。 */
const SECRET_KEYS = Object.freeze([CONFIG_KEYS.SESSION_COOKIE, CONFIG_KEYS.COOKIE_META]);

/** 只允许从网易云 Set-Cookie 中挑出的两个字段。 */
const COOKIE_WHITELIST = Object.freeze(['MUSIC_U', '__csrf']);

/** 允许的音频/封面音源域名（禁止 IP 字面量、端口与 userinfo）。 */
const UPSTREAM_HOST_RE = /^(?:[a-z0-9-]+\.)?music\.126\.net$/i;

/** 扫码状态（网易云原生 weapi 返回码）。 */
const QR_CODE = Object.freeze({
  EXPIRED: 800,
  WAITING: 801,
  SCANNED: 802,
  SUCCESS: 803
});

const QR_STATE = Object.freeze({
  WAITING: 'waiting',
  SCANNED: 'scanned',
  SUCCESS: 'success',
  EXPIRED: 'expired'
});

const COOKIE_STATUS = Object.freeze({
  NONE: 'none',
  PENDING: 'pending',
  OK: 'ok',
  EXPIRED: 'expired'
});

const QUALITY_VALUES = Object.freeze(['standard', 'higher', 'exhigh', 'lossless']);
const DEFAULT_QUALITY = 'standard';
const DEFAULT_TTL_HOURS = 12;
const MIN_TTL_HOURS = 6;
const MAX_TTL_HOURS = 24;

const QR_SESSION_TTL_MS = 5 * 60 * 1000;
const QR_CHECK_THROTTLE_MS = 2500;
const QR_START_DEDUPE_MS = 10 * 1000;
const PLAY_URL_TTL_MS = 10 * 60 * 1000;
const COVER_MAX_BYTES = 2 * 1024 * 1024;
const COVER_URL_PREFIX = '/uploads/music/covers/';

/** 判断配置键是否为必须完全隐藏的键。 */
function isSecretKey(key) {
  const raw = String(key === null || key === undefined ? '' : key);
  return SECRET_KEYS.indexOf(raw) >= 0;
}

/** 将网易云扫码返回码映射为稳定的前端状态。 */
function mapQrCode(code) {
  const n = Number(code);
  if (n === QR_CODE.SUCCESS) return { state: QR_STATE.SUCCESS, code: n };
  if (n === QR_CODE.SCANNED) return { state: QR_STATE.SCANNED, code: n };
  if (n === QR_CODE.EXPIRED) return { state: QR_STATE.EXPIRED, code: n };
  return { state: QR_STATE.WAITING, code: n };
}

/**
 * 校验上游 URL 是否属于允许的 126 音乐 CDN。
 * 只接受 https、无用户名/密码、无显式端口、域名精确匹配白名单。
 */
function isAllowedUpstreamUrl(input) {
  const raw = String(input === null || input === undefined ? '' : input);
  if (!raw || raw.length > 2048) return false;
  let target;
  try {
    target = new URL(raw);
  } catch (err) {
    return false;
  }
  if (target.protocol !== 'https:') return false;
  if (target.username || target.password) return false;
  if (target.port) return false;
  if (target.hostname.includes('@') || target.hostname.includes(':')) return false;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(target.hostname)) return false;
  return UPSTREAM_HOST_RE.test(target.hostname);
}

/** 判断给定本地封面路径是否可安全用于 <img src>。 */
function isSafeCoverPath(input) {
  const raw = String(input === null || input === undefined ? '' : input);
  if (raw.indexOf(COVER_URL_PREFIX) !== 0) return false;
  const rest = raw.slice(COVER_URL_PREFIX.length);
  return /^[a-f0-9]{40}\.jpg$/.test(rest);
}

module.exports = {
  CONFIG_KEYS,
  SECRET_KEYS,
  COOKIE_WHITELIST,
  UPSTREAM_HOST_RE,
  QR_CODE,
  QR_STATE,
  COOKIE_STATUS,
  QUALITY_VALUES,
  DEFAULT_QUALITY,
  DEFAULT_TTL_HOURS,
  MIN_TTL_HOURS,
  MAX_TTL_HOURS,
  QR_SESSION_TTL_MS,
  QR_CHECK_THROTTLE_MS,
  QR_START_DEDUPE_MS,
  PLAY_URL_TTL_MS,
  COVER_MAX_BYTES,
  COVER_URL_PREFIX,
  isSecretKey,
  mapQrCode,
  isAllowedUpstreamUrl,
  isSafeCoverPath
};
