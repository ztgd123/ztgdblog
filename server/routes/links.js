'use strict';

const express = require('express');
const db = require('../db');
const response = require('../response');
const errors = require('../errors');
const ratelimit = require('../ratelimit');
const ipHash = require('../ipHash');
const linkService = require('../services/linkService');

const router = express.Router();

router.get('/', async (req, res, next) => {
  try {
    const [rows] = await db.query(
      "SELECT name, url, description, logo_text, logo_url FROM link WHERE status = 'active' "
      + 'ORDER BY sort_order ASC, id ASC'
    );
    response.sendOk(res, rows.map((row) => ({
      name: row.name,
      url: row.url,
      description: row.description || '',
      logoText: row.logo_text || '',
      logoUrl: row.logo_url || ''
    })));
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/links/apply · 公开友链申请。
 * 只落 pending，前台列表不会出现；同 IP 5 分钟一次，站名/网址重复直接 409。
 */
router.post('/apply', async (req, res, next) => {
  try {
    const hash = ipHash.from(req);
    if (!ratelimit.allowLink(hash)) throw errors.rateLimited('申请太频繁，请 5 分钟后再试');
    const result = await linkService.createApplication(req.body || {});
    response.sendOk(res, result, 201);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
