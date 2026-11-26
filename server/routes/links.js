'use strict';

const express = require('express');
const db = require('../db');
const response = require('../response');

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

module.exports = router;
