'use strict';

const config = require('../config');
const articleService = require('../services/articleService');
const noteService = require('../services/noteService');
const markdown = require('../markdown');

function xml(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function rfc822(iso) {
  const date = new Date(String(iso || '').replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return new Date().toUTCString();
  return date.toUTCString();
}

function firstHeader(value) {
  const raw = Array.isArray(value) ? value[0] : value;
  return String(raw === null || raw === undefined ? '' : raw).split(',')[0].trim();
}

function splitHostPort(host) {
  const matched = /^(.+):(\d{1,5})$/.exec(host);
  if (!matched) return { name: host, port: -1 };
  return { name: matched[1], port: Number.parseInt(matched[2], 10) };
}

function requestBaseUrl(req) {
  const headers = req && req.headers && typeof req.headers === 'object' ? req.headers : {};
  const trusted = Number(config.trustProxy || 0) > 0;
  const fallbackHost = `localhost:${String(process.env.PORT || 3000)}`;
  const forwarded = trusted ? firstHeader(headers['x-forwarded-proto']) : '';
  let protocol = /^https?$/i.test(forwarded) ? forwarded.toLowerCase() : '';
  if (!protocol && req && typeof req.protocol === 'string' && /^https?$/i.test(req.protocol)) {
    protocol = req.protocol.toLowerCase();
  }
  if (!protocol) protocol = 'http';
  let host = firstHeader(headers.host);
  if (!host && trusted) host = firstHeader(headers['x-forwarded-host']);
  if (!host && req && typeof req.hostname === 'string') host = req.hostname;
  const supplied = Boolean(host);
  host = String(host || fallbackHost).trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d{1,5})?$/.test(host) || host.indexOf('..') !== -1) {
    host = fallbackHost;
  }
  const parts = splitHostPort(host);
  if (supplied && parts.port === 443) protocol = 'https';
  if ((protocol === 'https' && parts.port === 443) || (protocol === 'http' && parts.port === 80)) {
    host = parts.name;
  }
  return `${protocol}://${host}`;
}

function absoluteUrl(baseUrl, target) {
  const value = String(target === null || target === undefined ? '' : target).trim();
  if (!value) return '';
  if (/^https?:\/\//i.test(value)) return value;
  if (value.charAt(0) === '/') return `${baseUrl}${value}`;
  return `${baseUrl}/${value}`;
}

function noteTitle(note) {
  const plain = markdown.stripTags(note.contentHtml || note.content || '')
    .replace(/\s+/g, ' ').trim();
  const text = plain || '碎碎念';
  return text.length > 60 ? `${text.slice(0, 60)}…` : text;
}

function noteDescription(note, baseUrl) {
  const images = Array.isArray(note.images)
    ? note.images.map((src) => `<img src="${xml(absoluteUrl(baseUrl, src))}" alt="" />`).join('')
    : '';
  const html = `${note.contentHtml || ''}${images}`.replace(/\]\]>/g, ']]]]><![CDATA[>');
  return `<![CDATA[${html}]]>`;
}

function articleItem(article, baseUrl) {
  const link = `${baseUrl}${article.url}`;
  return [
    '    <item>',
    `      <title>${xml(article.title)}</title>`,
    `      <link>${xml(link)}</link>`,
    `      <guid isPermaLink="true">${xml(link)}</guid>`,
    `      <pubDate>${xml(rfc822(article.publishedAt))}</pubDate>`,
    `      <description>${xml(article.summary)}</description>`,
    '    </item>'
  ].join('\n');
}

function noteItem(note, baseUrl) {
  const link = `${baseUrl}/notes#note-${note.id}`;
  return [
    '    <item>',
    `      <title>${xml(noteTitle(note))}</title>`,
    `      <link>${xml(link)}</link>`,
    `      <guid isPermaLink="true">${xml(link)}</guid>`,
    `      <pubDate>${xml(rfc822(note.publishedAt))}</pubDate>`,
    `      <description>${noteDescription(note, baseUrl)}</description>`,
    '    </item>'
  ].join('\n');
}

function isoValue(item) {
  return String(item && item.publishedAt ? item.publishedAt : '').replace(' ', 'T');
}

function buildItems(articles, notes, baseUrl) {
  const items = [];
  (articles || []).forEach((article) => {
    items.push({ at: isoValue(article), xml: articleItem(article, baseUrl) });
  });
  (notes || []).forEach((note) => {
    items.push({ at: isoValue(note), xml: noteItem(note, baseUrl) });
  });
  items.sort((a, b) => {
    if (a.at > b.at) return -1;
    if (a.at < b.at) return 1;
    return 0;
  });
  return items.map((item) => item.xml).join('\n');
}

function renderFeed(baseUrl, itemsXml, options) {
  const opts = options || {};
  const title = opts.title || 'ZTGD 的小窝';
  const description = opts.description || '关于生活、读书、前端与偶尔的胡思乱想。';
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0">',
    '  <channel>',
    `    <title>${xml(title)}</title>`,
    `    <link>${xml(baseUrl + '/')}</link>`,
    `    <description>${xml(description)}</description>`,
    `    <language>zh-CN</language>`,
    `    <lastBuildDate>${xml(new Date().toUTCString())}</lastBuildDate>`,
    itemsXml,
    '  </channel>',
    '</rss>',
    ''
  ].join('\n');
}

async function renderRss(req, res, includeNotes, feedOptions) {
  const baseUrl = requestBaseUrl(req);
  const withNotes = includeNotes === true;
  const [articleResult, noteResult] = await Promise.all([
    articleService.list({ page: 1, pageSize: 20 }),
    withNotes ? noteService.list({ page: 1, pageSize: 20 }) : Promise.resolve({ list: [] })
  ]);
  const itemsXml = buildItems(articleResult.list, noteResult.list, baseUrl);
  const defaults = withNotes
    ? { title: 'ZTGD 的小窝', description: '关于生活、读书、前端与偶尔的胡思乱想。' }
    : { title: 'ZTGD 的小窝 · 文章', description: '仅文章更新。' };
  const overrides = feedOptions || {};
  const options = {
    title: overrides.title || defaults.title,
    description: overrides.description || defaults.description
  };
  const body = renderFeed(baseUrl, itemsXml, options);
  res.status(200);
  res.type('application/rss+xml; charset=utf-8');
  return res.send(body);
}

async function rss(req, res, next) {
  try {
    // 暂时只输出文章，碎碎念太多会淹没文章更新；恢复时把 false 改回 true 即可。
    // 同时保留主 feed 原有的标题和描述，避免 RSS 阅读器里订阅源标题突然变化。
    return await renderRss(req, res, false, {
      title: 'ZTGD 的小窝',
      description: '关于生活、读书、前端与偶尔的胡思乱想。'
    });
  } catch (err) {
    return next(err);
  }
}

async function articleOnly(req, res, next) {
  try {
    return await renderRss(req, res, false);
  } catch (err) {
    return next(err);
  }
}

module.exports = rss;
module.exports.articleOnly = articleOnly;
module.exports.xml = xml;
module.exports.rfc822 = rfc822;
module.exports.requestBaseUrl = requestBaseUrl;
