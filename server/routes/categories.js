'use strict';

const express = require('express');
const db = require('../db');
const response = require('../response');

const router = express.Router();

/** 分类计数只算已发布文章，草稿不进前台 chip 数字 */
router.get('/', async (req, res, next) => {
  try {
    const [rows] = await db.query(
      'SELECT c.id, c.name, c.slug, COUNT(a.id) AS count FROM category c '
      + "LEFT JOIN article a ON a.category_id = c.id AND a.status = 'published' "
      + 'GROUP BY c.id ORDER BY c.sort_order ASC, c.id ASC'
    );
    response.sendOk(res, rows.map((row) => ({
      id: Number(row.id), name: row.name, slug: row.slug, count: Number(row.count) || 0
    })));
  } catch (err) {
    next(err);
  }
});

module.exports = router;
