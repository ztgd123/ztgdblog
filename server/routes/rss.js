'use strict';

const config = require('../config');
const articleService = require('../services/articleService');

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

module.exports = async function rss(req, res, next) {
  try {
    const result = await articleService.list({ page: 1, pageSize: 20 });
    const baseUrl = requestBaseUrl(req);
    const title = 'ZTGD 的小窝';
    const description = '关于生活、读书、前端与偶尔的胡思乱想。';

    const items = result.list.map((article) => {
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
    }).join('\n');

    const body = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<rss version="2.0">',
      '  <channel>',
      `    <title>${xml(title)}</title>`,
      `    <link>${xml(baseUrl + '/')}</link>`,
      `    <description>${xml(description)}</description>`,
      `    <language>zh-CN</language>`,
      `    <lastBuildDate>${xml(new Date().toUTCString())}</lastBuildDate>`,
      items,
      '  </channel>',
      '</rss>',
      ''
    ].join('\n');

    res.status(200);
    res.type('application/rss+xml; charset=utf-8');
    return res.send(body);
  } catch (err) {
    return next(err);
  }
};

module.exports.xml = xml;
module.exports.rfc822 = rfc822;
module.exports.requestBaseUrl = requestBaseUrl;
