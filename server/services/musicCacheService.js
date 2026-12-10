'use strict';

/**
 * 音乐缓存与状态服务。
 *
 * - 歌单元数据落运行期 JSON 文件（uploads/music/playlist-cache.json），stale-while-revalidate + 单飞锁；
 * - 封面下载到本地 covers/<sha1(songId)>.jpg，域名白名单 + 2MB + image/*；
 * - 播放直链内存缓存 ≤10 分钟；扫码会话内存 5 分钟（PM2 单进程假设）；
 * - Cookie 与状态复用 config 表，由本服务 UPSERT 自动创建，无需任何 SQL 迁移。
 *
 * 安全红线：Cookie 明文只在 getCookies()/saveCookies() 的服务端链路出现；
 * 禁止 console.log、禁止进 err.message、禁止进任何响应体。
 */

const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');

const config = require('../config');
const db = require('../db');
const errors = require('../errors');
const logger = require('../logger');
const constants = require('./musicConstants');
const neteaseClient = require('./neteaseClient');

const KEYS = constants.CONFIG_KEYS;
const CACHE_VERSION = 1;
const CACHE_FILENAME = 'playlist-cache.json';
const COVERS_DIRNAME = 'covers';
const QR_LOGIN_BASE = 'https://music.163.com/login?codekey=';

const cacheDir = config.music.cacheDir;
const coversDir = path.join(cacheDir, COVERS_DIRNAME);

/** 进程内播放链接缓存：Map<id, {url, expiresAt}>。 */
const playUrlCache = new Map();
/** 进程内扫码会话：Map<key, {createdAt, lastCheckAt, lastResult}>。 */
const qrSessions = new Map();

let refreshing = false;
let lastQrStartAt = 0;

/** UTC ISO 时间戳（与 db.toIso 风格一致）。 */
function isoNow() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** 将 TTL 钳制在 6–24 小时。 */
function clampTtl(raw) {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return config.music.defaultTtlHours;
  return Math.max(constants.MIN_TTL_HOURS,
    Math.min(config.music.maxTtlHours, Math.floor(num)));
}

/** 读取单个 config 值（不存在返回空串）。 */
async function readConfigValue(key) {
  const [rows] = await db.query('SELECT value FROM config WHERE cfg_key = ? LIMIT 1', [key]);
  return rows.length ? String(rows[0].value === null || rows[0].value === undefined ? '' : rows[0].value) : '';
}

/** 存在则 UPDATE，否则 INSERT（与 admin.js 现有写法一致，零 SQL 迁移）。 */
async function upsertConfig(key, value, type) {
  const [rows] = await db.query('SELECT id FROM config WHERE cfg_key = ? LIMIT 1', [key]);
  if (rows.length) {
    await db.query('UPDATE config SET value = ?, type = ? WHERE cfg_key = ?', [value, type, key]);
  } else {
    await db.query('INSERT INTO config (cfg_key, value, type) VALUES (?, ?, ?)', [key, value, type]);
  }
}

/** 读取公开的音乐配置（每次请求读库，后台改完立即生效）。 */
async function getPublicConfig() {
  const [rows] = await db.query(
    'SELECT cfg_key, value FROM config WHERE cfg_key IN (?, ?, ?, ?)',
    [KEYS.ENABLED, KEYS.PLAYLIST_ID, KEYS.CACHE_TTL_HOURS, KEYS.QUALITY]
  );
  const map = Object.create(null);
  rows.forEach((row) => { map[row.cfg_key] = row.value; });

  const rawId = String(map[KEYS.PLAYLIST_ID] === null || map[KEYS.PLAYLIST_ID] === undefined
    ? '' : map[KEYS.PLAYLIST_ID]).trim();
  const rawEnabled = String(map[KEYS.ENABLED] === null || map[KEYS.ENABLED] === undefined ? '' : map[KEYS.ENABLED]);
  const rawQuality = String(map[KEYS.QUALITY] === null || map[KEYS.QUALITY] === undefined ? '' : map[KEYS.QUALITY]);

  return {
    enabled: rawEnabled === '1' || rawEnabled === 'true',
    playlistId: /^\d{1,20}$/.test(rawId) ? rawId : '',
    ttlHours: clampTtl(map[KEYS.CACHE_TTL_HOURS]),
    quality: constants.QUALITY_VALUES.indexOf(rawQuality) >= 0 ? rawQuality : constants.DEFAULT_QUALITY
  };
}

/** 读缓存文件（纯文件操作，便于一次性脚本验证）。 */
function readCachedPlaylistFrom(dir) {
  const file = path.join(dir, CACHE_FILENAME);
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    return null;
  }
  try {
    const json = JSON.parse(text);
    if (!json || json.version !== CACHE_VERSION || !Array.isArray(json.tracks)) return null;
    if (!json.fetchedAt || Number.isNaN(Date.parse(json.fetchedAt))) return null;
    return json;
  } catch (err) {
    return null;
  }
}

/** 原子写缓存文件（临时文件 + rename）。 */
function writeCachedPlaylistTo(dir, payload) {
  fs.mkdirSync(dir, { recursive: true });
  const finalPath = path.join(dir, CACHE_FILENAME);
  const tmpPath = `${finalPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf8');
  fs.renameSync(tmpPath, finalPath);
}

/** 兼容旧调用名：读默认缓存目录。 */
function readCachedPlaylist() {
  return readCachedPlaylistFrom(cacheDir);
}

/**
 * 网易明文 playlist 接口返回的 album.picUrl 是 http://，而 music.126.net 全程支持 https。
 * 这里只把协议升级为 https 后再过白名单与请求；绝不放宽 isAllowedUpstreamUrl，
 * 因为同一个白名单也守护音频流的 SSRF 校验。
 */
function normalizeCoverUrl(raw) {
  const text = String(raw === null || raw === undefined ? '' : raw);
  let target;
  try {
    target = new URL(text);
  } catch (err) {
    return text; // 解析失败仍交给白名单校验拒绝，行为与修复前一致
  }
  if (target.protocol !== 'http:') return text;
  target.protocol = 'https:';
  return target.toString();
}

/** 下载单张封面到本地；失败返回空串（前端用占位块），不重试风暴。 */
function downloadCover(url, songId) {
  const normalized = normalizeCoverUrl(url);
  if (!constants.isAllowedUpstreamUrl(normalized)) return Promise.resolve('');
  return new Promise((resolve) => {
    let target;
    try {
      target = new URL(normalized);
    } catch (err) {
      resolve('');
      return;
    }
    const hash = crypto.createHash('sha1').update(String(songId)).digest('hex');
    const fileName = `${hash}.jpg`;
    const finalPath = path.join(coversDir, fileName);
    const tmpPath = `${finalPath}.${process.pid}.tmp`;
    let settled = false;
    let bytes = 0;
    const chunks = [];

    const cleanup = () => {
      try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (err) { /* 忽略清理异常 */ }
    };
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const req = https.get({
      hostname: target.hostname,
      port: target.port || 443,
      path: `${target.pathname}${target.search}`,
      headers: {
        'Accept': 'image/*',
        'Accept-Encoding': 'gzip, deflate',
        'User-Agent': neteaseClient.HEADERS.USER_AGENT,
        'Referer': neteaseClient.HEADERS.REFERER
      },
      timeout: config.music.requestTimeoutMs
    }, (res) => {
      const contentType = String(res.headers['content-type'] || '');
      const declared = Number(res.headers['content-length'] || 0);
      if (res.statusCode !== 200 || !/^image\//i.test(contentType) || declared > constants.COVER_MAX_BYTES) {
        res.resume();
        cleanup();
        finish('');
        return;
      }
      res.on('data', (chunk) => {
        bytes += chunk.length;
        if (bytes > constants.COVER_MAX_BYTES) {
          res.destroy();
          cleanup();
          finish('');
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        if (settled) return;
        if (!chunks.length) { finish(''); return; }
        try {
          fs.mkdirSync(coversDir, { recursive: true });
          fs.writeFileSync(tmpPath, Buffer.concat(chunks));
          fs.renameSync(tmpPath, finalPath);
          finish(`${constants.COVER_URL_PREFIX}${fileName}`);
        } catch (err) {
          cleanup();
          finish('');
        }
      });
      res.on('error', () => { cleanup(); finish(''); });
    });
    req.setTimeout(config.music.requestTimeoutMs, () => req.destroy());
    req.on('error', () => { cleanup(); finish(''); });
    req.on('timeout', () => { cleanup(); finish(''); });
  });
}

/** 汇总缓存为后台状态接口所需结构。 */
async function cacheStatusFrom(cached, cfg) {
  if (!cached) return { updatedAt: null, trackCount: 0, stale: true };
  const age = Date.now() - Date.parse(cached.fetchedAt);
  const stale = age >= cfg.ttlHours * 60 * 60 * 1000;
  return { updatedAt: cached.fetchedAt, trackCount: cached.tracks.length, stale };
}

/** 后台状态：缓存更新时间、曲目数、是否过期。 */
async function getCacheStatus() {
  const cfg = await getPublicConfig();
  return cacheStatusFrom(readCachedPlaylist(), cfg);
}

/**
 * 强制或按需刷新歌单。单飞锁避免并发重复拉取。
 * 返回 {tracks, updatedAt, trackCount}。
 */
async function refreshPlaylist(force) {
  if (refreshing) {
    const existing = readCachedPlaylist();
    if (existing) {
      return { tracks: existing.tracks, updatedAt: existing.fetchedAt, trackCount: existing.tracks.length };
    }
  }
  refreshing = true;
  try {
    const cfg = await getPublicConfig();
    if (!cfg.playlistId) throw errors.musicNotConfigured();

    const result = await neteaseClient.playlist(cfg.playlistId);
    fs.mkdirSync(coversDir, { recursive: true });

    const tracks = [];
    for (let i = 0; i < result.tracks.length; i += 1) {
      const item = result.tracks[i];
      const hash = crypto.createHash('sha1').update(String(item.id)).digest('hex');
      const fileName = `${hash}.jpg`;
      const finalPath = path.join(coversDir, fileName);
      let cover = '';
      if (fs.existsSync(finalPath)) {
        cover = `${constants.COVER_URL_PREFIX}${fileName}`;
      } else if (item.coverUrl) {
        cover = await downloadCover(item.coverUrl, item.id);
      }
      tracks.push({
        id: item.id,
        name: item.name,
        artist: item.artist,
        album: item.album,
        cover,
        streamUrl: item.streamUrl
      });
    }

    const payload = {
      version: CACHE_VERSION,
      playlistId: cfg.playlistId,
      fetchedAt: isoNow(),
      ttlHours: cfg.ttlHours,
      tracks
    };
    writeCachedPlaylistTo(cacheDir, payload);
    return { tracks, updatedAt: payload.fetchedAt, trackCount: tracks.length };
  } finally {
    refreshing = false;
  }
}

/** 组装公开返回体；notice 绝不包含 Cookie 或上游地址。 */
function composePlaylist(cached, cfg, stale, notice) {
  return {
    enabled: true,
    playlistId: cfg.playlistId,
    tracks: cached.tracks,
    updatedAt: cached.fetchedAt,
    stale: Boolean(stale),
    notice: notice || ''
  };
}

/**
 * 公开接口：拿歌单。未配置 46001；有旧缓存永远返回旧缓存 + stale:true。
 */
async function getPlaylist() {
  const cfg = await getPublicConfig();
  if (!cfg.enabled || !cfg.playlistId) throw errors.musicNotConfigured();

  const cached = readCachedPlaylist();
  const fresh = cached && cached.playlistId === cfg.playlistId
    && (Date.now() - Date.parse(cached.fetchedAt) < cfg.ttlHours * 60 * 60 * 1000);

  const meta = await getCookieMeta();
  const notice = meta.status === constants.COOKIE_STATUS.EXPIRED
    ? '登录已失效，请联系博主重新扫码' : '';

  if (fresh) return composePlaylist(cached, cfg, false, notice);

  if (cached) {
    // stale-while-revalidate：带锁异步刷新，不让访客等上游。
    refreshPlaylist(false).catch(() => { /* 保留旧缓存，不把上游错误透给访客 */ });
    return composePlaylist(cached, cfg, true, notice);
  }

  await refreshPlaylist(false);
  const after = readCachedPlaylist();
  if (!after) throw errors.musicUpstreamFailed();
  return composePlaylist(after, cfg, false, notice);
}

/** 判断歌曲 id 是否属于当前缓存歌单（stream 接口的 SSRF/越权校验）。 */
function hasTrack(id) {
  const cached = readCachedPlaylist();
  if (!cached) return false;
  const num = Number(id);
  return cached.tracks.some((track) => Number(track.id) === num);
}

/** 读取 Cookie 白名单对象（仅服务端内部，禁止写入响应/日志）。 */
async function getCookies() {
  const raw = await readConfigValue(KEYS.SESSION_COOKIE);
  if (!raw) return {};
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    return {};
  }
  const out = {};
  constants.COOKIE_WHITELIST.forEach((key) => {
    if (parsed && parsed[key]) out[key] = String(parsed[key]);
  });
  return out;
}

/** 读取可公开的 Cookie 状态字段（不含任何敏感值）。 */
async function getCookieMeta() {
  const raw = await readConfigValue(KEYS.COOKIE_META);
  let meta = {};
  try {
    meta = raw ? JSON.parse(raw) : {};
  } catch (err) {
    meta = {};
  }
  if (!meta || typeof meta !== 'object') meta = {};
  const status = constants.COOKIE_STATUS;
  const allowed = [status.NONE, status.PENDING, status.OK, status.EXPIRED];
  return {
    status: allowed.indexOf(meta.status) >= 0 ? meta.status : status.NONE,
    updatedAt: meta.updatedAt || null,
    lastOkAt: meta.lastOkAt || null,
    nickname: String(meta.nickname || '').slice(0, 64),
    reason: String(meta.reason || '').slice(0, 200)
  };
}

/** 扫码成功后写入 Cookie 与状态；只保存白名单字段。 */
async function saveCookies(cookies, nickname) {
  const safe = {};
  constants.COOKIE_WHITELIST.forEach((key) => {
    if (cookies && cookies[key]) safe[key] = String(cookies[key]);
  });
  const now = isoNow();
  const meta = {
    status: safe.MUSIC_U ? constants.COOKIE_STATUS.OK : constants.COOKIE_STATUS.NONE,
    updatedAt: now,
    lastOkAt: safe.MUSIC_U ? now : null,
    nickname: String(nickname || '').slice(0, 64),
    reason: ''
  };
  await upsertConfig(KEYS.SESSION_COOKIE, JSON.stringify(safe), 'json');
  await upsertConfig(KEYS.COOKIE_META, JSON.stringify(meta), 'json');
}

/** 清空登录会话：删除 Cookie 值，状态回到 none。 */
async function clearCookies() {
  const [rows] = await db.query('SELECT id FROM config WHERE cfg_key = ? LIMIT 1', [KEYS.SESSION_COOKIE]);
  if (rows.length) {
    await db.query('UPDATE config SET value = ?, type = ? WHERE cfg_key = ?', ['', 'json', KEYS.SESSION_COOKIE]);
  }
  const meta = {
    status: constants.COOKIE_STATUS.NONE,
    updatedAt: isoNow(),
    lastOkAt: null,
    nickname: '',
    reason: ''
  };
  await upsertConfig(KEYS.COOKIE_META, JSON.stringify(meta), 'json');
}

/** 标记 Cookie 失效（不删除 Cookie 值，管理员可重扫覆盖）。 */
async function markExpired() {
  const current = await getCookieMeta();
  const meta = {
    status: constants.COOKIE_STATUS.EXPIRED,
    updatedAt: isoNow(),
    lastOkAt: current.lastOkAt,
    nickname: current.nickname,
    reason: '登录已失效，请重新扫码'
  };
  await upsertConfig(KEYS.COOKIE_META, JSON.stringify(meta), 'json');
}

/**
 * 取播放直链：先查内存缓存，未命中则带 Cookie 请求上游。
 * 未登录 46002；无可用音源判定为失效 46003；上游失败 46004。
 */
async function getPlayerUrl(id) {
  const songId = Number(id);
  const now = Date.now();
  const hit = playUrlCache.get(songId);
  if (hit && hit.expiresAt > now) return hit.url;

  const cfg = await getPublicConfig();
  const cookies = await getCookies();
  if (!cookies.MUSIC_U) throw errors.musicNotLoggedIn();

  const url = await neteaseClient.playerUrl(songId, cookies, cfg.quality);
  if (!url) {
    markExpired().catch(() => { /* 状态写入失败不影响本次错误响应 */ });
    throw errors.musicLoginExpired();
  }
  playUrlCache.set(songId, { url, expiresAt: now + constants.PLAY_URL_TTL_MS });
  return url;
}

/** 开始一次扫码会话，返回 {key, qrUrl, expiresIn}。 */
async function startQrSession() {
  const now = Date.now();
  if (lastQrStartAt && now - lastQrStartAt < constants.QR_START_DEDUPE_MS) {
    throw errors.rateLimited('二维码请求太频繁，请 10 秒后再试');
  }
  const result = await neteaseClient.qrKey();
  lastQrStartAt = now;
  const key = result.key;

  const keys = Array.from(qrSessions.keys());
  for (let i = 0; i < keys.length; i += 1) {
    const session = qrSessions.get(keys[i]);
    if (session && now - session.createdAt > constants.QR_SESSION_TTL_MS) qrSessions.delete(keys[i]);
  }

  qrSessions.set(key, { createdAt: now, lastCheckAt: 0, lastResult: null });
  return { key, qrUrl: `${QR_LOGIN_BASE}${encodeURIComponent(key)}`, expiresIn: 300 };
}

/**
 * 检查扫码会话：key 归属校验 + 5 分钟过期 + 2.5s 节流。
 * 803 成功即入库；800/803 立即失效会话。
 */
async function getQrSession(key) {
  const clean = String(key === null || key === undefined ? '' : key);
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(clean)) throw errors.badRequest('二维码参数不合法');
  const session = qrSessions.get(clean);
  if (!session) throw errors.musicQrExpired();

  const now = Date.now();
  if (now - session.createdAt > constants.QR_SESSION_TTL_MS) {
    qrSessions.delete(clean);
    throw errors.musicQrExpired();
  }
  if (session.lastResult && now - session.lastCheckAt < constants.QR_CHECK_THROTTLE_MS) {
    return session.lastResult;
  }

  const result = await neteaseClient.qrCheck(clean);
  session.lastCheckAt = now;
  const mapped = constants.mapQrCode(result.code);
  const payload = {
    state: mapped.state,
    code: result.code,
    checkedAt: isoNow(),
    nickname: result.nickname || ''
  };

  if (result.code === constants.QR_CODE.SUCCESS) {
    await saveCookies(result.cookies, result.nickname);
    qrSessions.delete(clean);
  } else if (result.code === constants.QR_CODE.EXPIRED) {
    qrSessions.delete(clean);
  }
  session.lastResult = payload;
  return payload;
}

module.exports = {
  cacheDir,
  coversDir,
  getPublicConfig,
  readConfigValue,
  upsertConfig,
  readCachedPlaylist,
  readCachedPlaylistFrom,
  writeCachedPlaylistTo,
  downloadCover,
  getCacheStatus,
  refreshPlaylist,
  getPlaylist,
  hasTrack,
  getCookies,
  getCookieMeta,
  saveCookies,
  clearCookies,
  markExpired,
  getPlayerUrl,
  startQrSession,
  getQrSession,
  isoNow,
  clampTtl
};
