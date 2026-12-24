'use strict';

const https = require('https');

function fail(message) {
  throw Object.assign(new Error(message), { movieInput: true });
}

function identity(type, id) {
  if (!['movie', 'tv'].includes(type) || typeof id !== 'string' || !/^[1-9]\d{0,9}$/.test(id) || Number(id) > 4294967295) fail('请指定电影或剧集和有效的 TMDB 数字 ID');
  return { tmdbType: type, tmdbId: id };
}

function parse(input, type) {
  if (typeof input !== 'string' || input.length > 512) fail('请输入 TMDB 条目链接或类型和 ID');
  const value = input.trim();
  const match = /^https:\/\/(?:www\.)?themoviedb\.org\/(movie|tv)\/(\d+)(?:-[^/?#\s\\]+)?\/?(?:[?#][^\s]*)?$/.exec(value) || /^(movie|tv)[:/](\d+)$/.exec(value);
  if (match) return identity(match[1], match[2]);
  return identity(type, value);
}

function poster(value) {
  return typeof value === 'string' && value.length <= 512 && /^https:\/\/image\.tmdb\.org\/t\/p\/(?:original|w(?:92|154|185|342|500|780))\/[\w-]+\.(?:jpg|jpeg|webp|png)$/.test(value);
}

async function privateQuery(sql, params = []) {
  try {
    const [rows] = await require('../db').pool.execute(sql, params);
    return rows;
  } catch {
    fail('无法访问 TMDB 私密设置，请检查数据库迁移和权限');
  }
}

async function tokenStatus() {
  const rows = await privateQuery("SELECT 1 FROM movie_tmdb_private WHERE id = 1 AND read_token <> ''");
  return { configured: rows.length > 0 };
}

async function saveToken(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail('请提交 TMDB 设置');
  const { token = '', clear = false } = body;
  if (typeof token !== 'string' || typeof clear !== 'boolean' || (clear && token.trim())) fail('请选择替换或清除令牌');
  if (clear) {
    await privateQuery('DELETE FROM movie_tmdb_private WHERE id = 1');
    return { configured: false };
  }
  const value = token.trim();
  if (!value || value === '******') return tokenStatus();
  if (value.length > 4096 || !/^[A-Za-z0-9._~+/-]+=*$/.test(value)) fail('请填写原始 TMDB 令牌，不含 Bearer 前缀');
  await privateQuery('INSERT INTO movie_tmdb_private (id, read_token) VALUES (1, ?) ON DUPLICATE KEY UPDATE read_token = ?', [value, value]);
  return { configured: true };
}

function upstream(message, status = 502, retry = false) {
  return Object.assign(new Error(message), { tmdbStatus: status, retry });
}

function networkError({ code } = {}, hostname) {
  switch (code) {
    case 'EAI_AGAIN': return upstream('服务器 DNS 解析 TMDB 暂时失败（EAI_AGAIN）', 502, true);
    case 'ENOTFOUND': return upstream(`服务器 DNS 无法解析 ${hostname}（ENOTFOUND）`, 502, true);
    case 'ETIMEDOUT': return upstream('服务器连接 TMDB 超时（ETIMEDOUT），请检查出站 HTTPS', 504, true);
    case 'ECONNRESET': case 'EPIPE': return upstream(`TMDB 连接中断（${code}）`, 502, true);
    case 'ECONNREFUSED': case 'ENETUNREACH': case 'EHOSTUNREACH':
      return upstream(`服务器无法连接 TMDB（${code}），请检查出站网络与 443 端口`, 502, true);
    default:
      if (/TLS|SSL|CERT|SELF_SIGNED/.test(code)) return upstream('TMDB TLS 握手或证书验证失败，请检查服务器时间与证书链');
      return upstream('服务器访问 TMDB 失败，请检查出站 HTTPS 网络');
  }
}

function httpError(status, auth) {
  switch (status) {
    case 401: return upstream('TMDB 拒绝了已保存的令牌（401），请检查 Read Token');
    case 403: return upstream('TMDB 拒绝访问（403），请检查令牌权限或服务器出口限制');
    case 404: if (!auth) return upstream('未找到该条目，请核对类型与 ID', 404); break;
    case 429: return upstream('TMDB 请求已限流（429），请稍后再试', 429);
    case 504: return upstream('TMDB 上游网关超时（504）', 504);
  }
  return upstream(`TMDB 服务返回 HTTP ${status}`);
}

function getJson(url, token, timeout) {
  return new Promise((resolve, reject) => {
    let req;
    let done = false;
    let phase = '建立连接';
    const timer = setTimeout(() => finish(upstream(`服务器访问 TMDB 超时（${phase}），请检查服务器出站网络`, 504, true)), timeout);
    function finish(error, data) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (error) {
        reject(error);
        req?.destroy();
      } else resolve(data);
    }
    const network = err => finish(networkError(err, url.hostname));
    try {
      req = https.get(url, { rejectUnauthorized: true, headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } }, res => {
        phase = '读取响应';
        res.on('error', network);
        res.on('aborted', () => network({ code: 'ECONNRESET' }));
        if (res.statusCode !== 200) return finish(httpError(res.statusCode, url.pathname === '/3/authentication'));
        let body = '';
        res.setEncoding('utf8');
        res.on('data', chunk => {
          if (done) return;
          body += chunk;
          if (body.length > 4000000) finish(upstream('TMDB 响应过大'));
        });
        res.on('end', () => {
          if (done) return;
          try {
            const data = JSON.parse(body);
            if (JSON.stringify(data).includes(token)) return finish(upstream('TMDB 返回内容异常'));
            finish(null, data);
          } catch { finish(upstream('TMDB 返回格式异常')); }
        });
      });
      req.on('error', network);
      req.on('socket', socket => {
        if (!socket.connecting) phase = '等待响应';
        else {
          phase = 'DNS 解析';
          socket.once('lookup', () => { phase = 'TCP 连接'; });
          socket.once('connect', () => { phase = 'TLS 握手'; });
          socket.once('secureConnect', () => { phase = '等待响应'; });
        }
      });
    } catch (err) { network(err); }
  });
}

async function request(path, params) {
  const [row] = await privateQuery('SELECT read_token FROM movie_tmdb_private WHERE id = 1');
  const token = row?.read_token;
  if (!token) fail('请先在后台「站点设置」配置 TMDB API Read Access Token');
  const url = new URL(`https://api.tmdb.org/3/${path}`);
  if (params) url.search = new URLSearchParams({ language: 'zh-CN', ...params }).toString();
  const { performance } = require('perf_hooks');
  const deadline = performance.now() + 15000;
  try {
    return await getJson(url, token, 8000);
  } catch (err) {
    const budget = Math.floor(deadline - performance.now());
    if (!err.retry || budget < 2500) throw err;
    const fallback = new URL(url);
    fallback.hostname = 'api.themoviedb.org';
    return getJson(fallback, token, budget);
  }
}

async function testConnection() {
  const data = await request('authentication');
  if (data?.success !== true) throw upstream('TMDB 未确认认证成功，请检查已保存的令牌');
  return { connected: true };
}

function clean(value, limit) {
  return typeof value === 'string' ? value.replace(/[\x00-\x09\x0b-\x1f\x7f]/g, ' ').trim().slice(0, limit).replace(/[\uD800-\uDBFF]$/, '') : '';
}

function card(row, type) {
  const tv = type === 'tv';
  const original = clean(tv ? row.original_name : row.original_title, 180);
  const title = clean(tv ? row.name : row.title, 180) || original;
  const year = clean(tv ? row.first_air_date : row.release_date, 4);
  const image = `https://image.tmdb.org/t/p/w500${row.poster_path}`;
  return { ...identity(type, String(row.id)), title, original, year: /^[12]\d{3}$/.test(year) ? year : '', poster: poster(image) ? image : '' };
}

async function search(query) {
  if (typeof query !== 'string' || !query.trim() || query.length > 180 || /[\x00-\x1f]/.test(query)) fail('请填写中英文片名（最多 180 字）');
  const data = await request('search/multi', { query: query.trim(), include_adult: 'false' });
  if (!Array.isArray(data?.results)) fail('TMDB 搜索结果格式异常');
  return data.results.filter(row => ['movie', 'tv'].includes(row?.media_type) && Number.isSafeInteger(row.id) && row.id > 0 && row.id <= 4294967295)
    .slice(0, 20).map(row => card(row, row.media_type)).filter(row => row.title);
}

function names(rows, limit, filter = () => true) {
  if (!Array.isArray(rows)) return '';
  return clean([...new Set(rows.filter(row => row && filter(row)).map(row => clean(row.name, 180)).filter(Boolean))].slice(0, 20).join(' / '), limit);
}

async function lookup(input, type) {
  const { tmdbType, tmdbId } = parse(input, type);
  const path = `${tmdbType}/${tmdbId}`;
  const row = await request(path, { append_to_response: 'credits,translations' });
  if (row?.id !== Number(tmdbId)) fail('TMDB 返回的条目不匹配');
  const result = card(row, tmdbType);
  if (!result.title) fail('TMDB 条目缺少片名');
  const translations = row.translations?.translations;
  const overviews = Array.isArray(translations) ? ['zh', 'en', row.original_language].map(lang => translations.find(t => t?.iso_639_1 === lang && clean(t.data?.overview, 6000))?.data.overview) : [];
  const directors = names(row.credits?.crew, 500, person => person.job === 'Director');
  const score = row.vote_average;
  return { ...result, summary: clean(row.overview, 6000) || clean(overviews.find(Boolean), 6000),
    rating: row.vote_count !== 0 && Number.isFinite(score) && score >= 0 && score <= 10 ? String(Number(score.toFixed(2))) : '',
    genre: names(row.genres, 200), director: tmdbType === 'tv' ? names(row.created_by, 500) || directors : directors,
    actors: names(row.credits?.cast, 1600) };
}

module.exports = { identity, search, lookup, poster, tokenStatus, saveToken, testConnection };
