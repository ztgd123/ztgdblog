'use strict';

const express = require('express');
const db = require('../db');
const response = require('../response');

const router = express.Router();

/** 标签云按已发布文章命中数降序，0 篇的标签也保留（后台新建后前台可见） */
router.get('/', async (req, res, next) => {
  try {
    const [rows] = await db.query(
      'SELECT t.id, t.name, t.slug, COUNT(at.article_id) AS count FROM tag t '
      + 'LEFT JOIN article_tag at ON at.tag_id = t.id '
      + 'LEFT JOIN article a ON a.id = at.article_id AND a.status = \'published\' '
      + 'GROUP BY t.id ORDER BY count DESC, t.id ASC'
    );
    response.sendOk(res, rows.map((row) => ({
      id: Number(row.id), name: row.name, slug: row.slug, count: Number(row.count) || 0
    })));
  } catch (err) {
    next(err);
  }
});

module.exports = router;
