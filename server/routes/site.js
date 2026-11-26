'use strict';

const express = require('express');
const db = require('../db');
const response = require('../response');
const articleService = require('../services/articleService');

/**
 * 站点配置 + 首屏聚合。
 * seed.sql 用的是 camelCase 键，但 A9 假设里出现过 snake_case（now_reading / special_links），
 * 所以这里同时产出别名，后台将来两种写法都能读。
 */
const router = express.Router();

const DEFAULTS = Object.freeze({
  siteName: 'ZTGD 的小窝',
  siteNameJp: 'ZTGD の小窝',
  siteNameSub: '錬金術士のノート',
  avatarUrl: '',
  avatarRing: true,
  verticalSlogan: '不思議と出逢う、夢を見た。',
  introZh: '这里存放一些不成体系的记录。',
  introJp: '',
  since: '2021',
  skills: [],
  contacts: [],
  nowReading: { title: '等待新的一本书', author: '——', cover: '' },
  specialLinks: [],
  notice: '',
  rssUrl: '/rss.xml',
  githubUrl: 'https://github.com/',
  footerText: '与不可思议相逢，做了一个梦',
  // 页脚备案区：新增字段走 config 表 KV，无需 ALTER TABLE；缺省值开箱即用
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

/** GET /api/site/config：首屏一次拿全，减少瀑布请求 */
router.get('/config', async (req, res, next) => {
  try {
    const [configRows, categoryRows, tagRows, recent] = await Promise.all([
      db.query('SELECT cfg_key, value, type FROM config'),
      db.query(
        'SELECT c.id, c.name, c.slug, COUNT(a.id) AS count FROM category c '
        + "LEFT JOIN article a ON a.category_id = c.id AND a.status = 'published' "
        + 'GROUP BY c.id ORDER BY c.sort_order ASC, c.id ASC'
      ),
      db.query(
        'SELECT t.id, t.name, t.slug, COUNT(at.article_id) AS count FROM tag t '
        + 'LEFT JOIN article_tag at ON at.tag_id = t.id '
        + 'LEFT JOIN article a ON a.id = at.article_id AND a.status = \'published\' '
        + 'GROUP BY t.id ORDER BY count DESC, t.id ASC'
      ),
      articleService.recent(5)
    ]);

    const site = buildSite(configRows[0]);
    // siteUrl 由部署环境变量决定，不进 config 表；RSS 生成绝对链接要用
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

/**
 * GET /api/site/route-exists?path=...
 * 服务端 fallback 已用轻量查询给出真实 404 状态；这个接口保留给前端做二次确认与旧逻辑兼容。
 */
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
