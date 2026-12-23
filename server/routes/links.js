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
      "SELECT name, url, description, logo_text, logo_url, relation FROM link WHERE status = 'active' "
      + 'ORDER BY sort_order ASC, id ASC'
    );
    response.sendOk(res, rows.map((row) => ({
      relation: row.relation || 'mutual',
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
