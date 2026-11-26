'use strict';

const config = require('../config');
const articleService = require('../services/articleService');

/**
 * RSS 2.0 输出（最近 20 篇 published）。
 * 所有文本必须 XML 转义，否则文章标题里的 & / < 会让阅读器解析失败。
 */
function xml(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * RFC822 时间必须用 UTC 输出（形如 'Thu, 19 Nov 2026 16:00:00 GMT'）。
 * 阅读器按 GMT 自行换算到本地时区，所以这里与展示层用北京时间没有关系——
 * 若为了"看起来是北京时间"而改成本地时间，订阅端会整体偏移 8 小时。
 */
function rfc822(iso) {
  const date = new Date(String(iso || '').replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return new Date().toUTCString();
  return date.toUTCString();
}

module.exports = async function rss(req, res, next) {
  try {
    const result = await articleService.list({ page: 1, pageSize: 20 });
    const siteUrl = String(config.siteUrl || 'http://localhost:3000').replace(/\/+$/, '');
    const title = 'ZTGD 的小窝';
    const description = '关于生活、读书、前端与偶尔的胡思乱想。';

    const items = result.list.map((article) => {
      const link = `${siteUrl}${article.url}`;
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
      `    <link>${xml(siteUrl + '/')}</link>`,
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

// 暴露给单测
module.exports.xml = xml;
module.exports.rfc822 = rfc822;
