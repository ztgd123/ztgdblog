'use strict';

const express = require('express');
const db = require('../db');
const response = require('../response');
const articleService = require('../services/articleService');
const mailConstants = require('../services/mailConstants');






const router = express.Router();

const DEFAULTS = Object.freeze({
  siteName: 'ZTGD 的小窝',
  siteNameJp: 'ZTGD の小窝',
  siteNameSub: '錬金術士のノート',
  avatarUrl: '',
  avatarRing: true,
  // 为什么只公开开关：后台填写的 Key 和模型名属于服务端配置，前台只需要知道按钮是否显示。
  aiSummaryEnabled: true,
  verticalSlogan: '不思議と出逢う、夢を見た。',
  introZh: '这里存放一些不成体系的记录。',
  introJp: '',
  since: '2021',
  skills: [],
  contacts: [],
  nowReading: { title: '等待新的一本书', author: '——', cover: '' },
  specialLinks: [],
  notice: '',
  tiandituTk: '',
  rssUrl: '/rss.xml',
  githubUrl: 'https://github.com/',
  footerText: '与不可思议相逢，做了一个梦',
  
  sinceDate: '2024-05-07',
  copyrightLine: '© 2009-2019 Aliyun.com 版权所有',
  policeBeian: '苏公网安备32068202000631号',
  policeBeianUrl: 'https://beian.mps.gov.cn/',
  mengIcp: '萌ICP备20251118号',
  mengIcpUrl: 'https://beian.miit.gov.cn/',
  icpBeian: '苏ICP备2024141506号-1',
  icpBeianUrl: 'https://beian.miit.gov.cn/'
});

function toCamel(key) {
  return String(key).replace(/_([a-z])/g, (whole, letter) => letter.toUpperCase());
}

function parseValue(type, raw) {
  if (type === 'json') {
    try { return JSON.parse(raw); } catch (err) { return null; }
  }
  if (type === 'number') return Number(raw);
  if (type === 'boolean') return raw === '1' || raw === true || raw === 'true';
  return raw;
}

function buildSite(rows) {
  const parsed = Object.create(null);
  for (const row of rows) {
    const value = parseValue(row.type, row.value);
    parsed[row.cfg_key] = value;
    const alias = toCamel(row.cfg_key);
    if (alias !== row.cfg_key && !Object.prototype.hasOwnProperty.call(parsed, alias)) {
      parsed[alias] = value;
    }
  }
  return Object.assign({}, DEFAULTS, parsed);
}








const PUBLIC_SITE_KEYS = Object.freeze(new Set(Object.keys(DEFAULTS)));

function publicSite(site) {
  const out = Object.assign({}, DEFAULTS);
  PUBLIC_SITE_KEYS.forEach((key) => {
    if (mailConstants.isSensitiveKey(key)) return;
    if (Object.prototype.hasOwnProperty.call(site, key)) out[key] = site[key];
  });
  return out;
}


router.get('/config', async (req, res, next) => {
  try {
    const [configRows, categoryRows, tagRows, recent] = await Promise.all([
      db.query('SELECT cfg_key, value, type FROM config'),
      db.query(
        'SELECT c.id, c.name, c.slug, COUNT(a.id) AS count FROM category c '
        + "LEFT JOIN article a ON a.category_id = c.id AND a.status = 'published' "
        + 'AND a.is_encrypted = 0 '
        + 'GROUP BY c.id ORDER BY c.sort_order ASC, c.id ASC'
      ),
      db.query(
        'SELECT t.id, t.name, t.slug, COUNT(at.article_id) AS count FROM tag t '
        + 'LEFT JOIN article_tag at ON at.tag_id = t.id '
        + 'LEFT JOIN article a ON a.id = at.article_id AND a.status = \'published\' '
        + 'AND a.is_encrypted = 0 '
        + 'GROUP BY t.id ORDER BY count DESC, t.id ASC'
      ),
      articleService.recent(5)
    ]);

    const site = publicSite(buildSite(configRows[0]));
    
    site.siteUrl = process.env.SITE_URL || 'http://localhost:3000';

    response.sendOk(res, {
      site,
      categories: categoryRows[0].map((row) => ({
        id: Number(row.id), name: row.name, slug: row.slug, count: Number(row.count) || 0
      })),
      tags: tagRows[0].map((row) => ({
        id: Number(row.id), name: row.name, slug: row.slug, count: Number(row.count) || 0
      })),
      recent
    });
  } catch (err) {
    next(err);
  }
});





router.get('/route-exists', async (req, res, next) => {
  try {
    const pathname = String(req.query.path || '').split('?')[0];
    const legacy = require('../middleware/legacy');
    const exists = await legacy.routeExists(pathname);
    response.sendOk(res, { path: pathname, exists });
  } catch (err) {
    next(err);
  }
});


module.exports = router;
module.exports.publicSite = publicSite;
module.exports.PUBLIC_SITE_KEYS = PUBLIC_SITE_KEYS;
