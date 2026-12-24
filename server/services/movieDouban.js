'use strict';

const https = require('https');
const { AppError } = require('../errors');
const { check, poster, text } = require('./movieStore');

function subject(input) {
  const raw = Number.isSafeInteger(input) ? String(input) : input;
  check(typeof raw === 'string' && raw.length <= 1024, '请提供不超过 1024 字的豆瓣电影链接或 ID');
  const value = text(raw.replace(/\r\n?/g, '\n'), 1024);
  if (/^[1-9]\d{0,11}$/.test(value)) return value;
  const link = /(?:^|[\s（(【「《<“"'：，。])https?:\/\/(?:movie\.douban\.com\/subject|m\.douban\.com\/movie\/subject)\/([1-9]\d{0,11})\/?(?=$|[?#\s（(）)】」》>”"'，。！、,;；])/i.exec(value);
  check(link && (value.match(/https?:\/\//gi) || []).length === 1, '请输入一个豆瓣电影条目链接或数字 ID，也可粘贴含该链接的分享文本');
  return link[1];
}

function upstream(reason) {
  return new AppError(50201, `${reason}，可改用「粘贴公开资料」或手工填写`, 502);
}

async function requestJson(path, signal) {
  const url = `https://movie.douban.com/j/${path}`;
  const body = await new Promise((resolve, reject) => {
    const limit = 256 * 1024;
    const request = https.get(url, {
      signal, headers: { Accept: 'application/json', 'Accept-Encoding': 'identity' }, agent: false
    }, res => {
      const fail = reason => {
        reject(upstream(reason));
        res.destroy();
      };
      res.on('error', reject);
      res.on('aborted', () => fail('豆瓣响应中断'));
      const status = res.statusCode;
      if ([401, 403, 429].includes(status)) return fail(`豆瓣限制访问（HTTP ${status}）`);
      if (status >= 300 && status < 400) return fail('豆瓣发生跳转，可能要求登录或验证，已停止获取');
      if (status !== 200) return fail(`豆瓣返回 HTTP ${status}`);
      if (!/^application\/json(?:\s*;|$)/i.test(res.headers['content-type'])) return fail('豆瓣未返回 JSON，可能要求验证');
      if (Number(res.headers['content-length']) > limit) return fail('豆瓣响应过大');
      const chunks = [];
      let size = 0;
      res.on('data', chunk => {
        size += chunk.length;
        if (size > limit) return fail('豆瓣响应过大');
        chunks.push(chunk);
      });
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
    request.on('error', reject);
  });
  try {
    return JSON.parse(body);
  } catch {
    throw upstream('豆瓣响应格式错误');
  }
}

function parse(html) {
  const { Parser } = require('htmlparser2');
  const meta = Object.create(null);
  let script = null;
  let entry;
  const parser = new Parser({
    onopentag(tag, attrs) {
      if (tag === 'script' && attrs.type === 'application/ld+json') script = '';
      if (tag === 'meta' && attrs.content) {
        const key = attrs.property || attrs.name;
        if (key) (meta[key] ||= []).push(attrs.content);
      }
    },
    ontext(value) {
      if (script !== null) script += value;
    },
    onclosetag(tag) {
      if (tag !== 'script' || script === null) return;
      try {
        const data = JSON.parse(script);
        entry ||= [].concat(data?.['@graph'] || data).find(x => ['Movie', 'TVSeries', 'TVEpisode', 'TVSeason', 'VideoObject'].includes(x?.['@type']));
      } catch (err) {
        script = null;
      }
      script = null;
    }
  });
  parser.end(html);
  const data = entry || {};
  const names = (value, max) => [].concat(value || []).map(x => typeof x === 'string' ? x : x?.name)
    .filter(x => typeof x === 'string').join(' / ').trim().slice(0, max);
  const title = names(data.name || meta['og:title'], 180);
  if (/安全验证|异常请求|访问受限|登录豆瓣|验证码/.test(title) || /<title[^>]*>[^<]*(?:安全验证|异常请求|访问受限|登录豆瓣|验证码)/i.test(html)) {
    throw upstream('豆瓣要求验证或限制访问');
  }
  if (!title) throw upstream('豆瓣页面缺少可解析的影视资料');
  const image = [data.image?.url, data.image, ...(meta['og:image'] || [])].find(poster);
  const rating = String(data.aggregateRating?.ratingValue ?? meta['og:rating']?.[0] ?? '');
  return {
    title, poster: image || '', year: names(data.datePublished || meta['video:release_date'] || meta['og:video:release_date'] || title, 200).match(/[12]\d{3}/)?.[0] || '',
    rating: /^(?:\d(?:\.\d{1,2})?|10(?:\.0{1,2})?)$/.test(rating) ? rating : '',
    genre: names(data.genre || meta['video:genre'] || meta['og:video:genre'], 200),
    director: names(data.director || meta['video:director'] || meta['og:video:director'], 500),
    actors: names(data.actor || meta['video:actor'] || meta['og:video:actor'], 1600),
    summary: names(data.description || meta['og:description'] || meta.description, 6000)
  };
}

function abstract(data, douban) {
  const item = data?.subject;
  const url = `https://movie.douban.com/subject/${douban}/`;
  if (data?.r !== 0 || item?.id !== douban || item.url !== url || !['Movie', 'TVSeries', 'TV'].includes(item.subtype) ||
      (item.blacklisted != null && item.blacklisted !== 'available')) throw upstream('豆瓣摘要不可用或条目不匹配');
  const year = typeof item.release_year === 'string' && /^[12]\d{3}$/.test(item.release_year) ? item.release_year : '';
  let title = typeof item.title === 'string' ? item.title.trim() : '';
  if (year && title.endsWith(`(${year})`)) title = title.slice(0, -6).trim();
  if (!title || title.length > 180 || /[\x00-\x1f\x7f\ufffd]|安全验证|异常请求|访问受限|登录豆瓣|验证码/.test(title)) throw upstream('豆瓣摘要缺少有效片名或要求验证');
  const list = (values, max) => Array.isArray(values) ? values.filter(v => typeof v === 'string' && !/[\x00-\x1f\x7f]/.test(v)).join(' / ').slice(0, max) : '';
  const rating = typeof item.rate === 'string' && /^(?:[1-9](?:\.\d)?|10(?:\.0)?)$/.test(item.rate) ? item.rate : '';
  return { douban, title, year, rating, genre: list(item.types, 200), director: list(item.directors, 500), actors: list(item.actors, 1600), summary: '', poster: '' };
}

async function lookup(input) {
  const douban = subject(input);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  let info;
  try {
    info = abstract(await requestJson(`subject_abstract?subject_id=${douban}`, controller.signal), douban);
    const query = info.title.replace(/(\p{Script=Han})\s+[A-Za-z].*$/u, '$1');
    const rows = await requestJson(`subject_suggest?q=${encodeURIComponent(query)}`, controller.signal);
    const matches = Array.isArray(rows) ? rows.filter(row => row?.id === douban) : [];
    const row = matches[0];
    if (matches.length !== 1 || row.type !== 'movie' || typeof row.url !== 'string' ||
        row.url.split(/[?#]/, 1)[0] !== `https://movie.douban.com/subject/${douban}/` ||
        (info.year && row.year !== info.year) || ![query, info.title].includes(row.title) || !poster(row.img)) {
      return { ...info, warning: '未匹配到同一条目的有效海报，可手工补录' };
    }
    return { ...info, title: row.title, poster: row.img };
  } catch (err) {
    const failure = controller.signal.aborted || ['ETIMEDOUT', 'ESOCKETTIMEDOUT'].includes(err.code)
      ? new AppError(50401, '读取豆瓣超时，请稍后再试或手工填写', 504)
      : err instanceof AppError ? err : upstream('连接豆瓣失败');
    if (info) return { ...info, warning: `海报未获取：${failure.message}` };
    throw failure;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { lookup, subject, parse };
