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


module.exports.xml = xml;
module.exports.rfc822 = rfc822;
