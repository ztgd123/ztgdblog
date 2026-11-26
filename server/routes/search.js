'use strict';

const express = require('express');
const db = require('../db');
const markdown = require('../markdown');
const articleService = require('../services/articleService');
const response = require('../response');

const router = express.Router();

/**
 * 搜索面板与结果页共用：同时匹配文章标题/正文、说说正文与标签名。
 * 关键词为空直接返回空结构，不做全表扫描；LIKE 通配符先转义再拼占位符。
 */
router.get('/', async (req, res, next) => {
  try {
    const keyword = String(req.query.q || '').trim();
    if (!keyword) {
      return response.sendOk(res, { keyword: '', hitCount: 0, articles: [], notes: [], tags: [] });
    }

    const like = `%${articleService.likeLiteral(keyword)}%`;

    const [articlesResult, noteRows, tagRows] = await Promise.all([
      articleService.list({ keyword, page: 1, pageSize: 20 }),
      db.query(
        "SELECT id, label, content_html, published_at FROM note "
        + "WHERE status = 'published' AND content LIKE ? ESCAPE '\\\\' "
        + 'ORDER BY published_at DESC LIMIT 20',
        [like]
      ),
      db.query(
        'SELECT id, name, slug FROM tag WHERE name LIKE ? ESCAPE \'\\\\\' ORDER BY id ASC LIMIT 20',
        [like]
      )
    ]);

    const notes = noteRows[0].map((row) => ({
      id: Number(row.id),
      label: row.label || '',
      excerpt: markdown.stripTags(row.content_html).slice(0, 120),
      publishedAt: db.toIso(row.published_at),
      url: `/notes#note-${row.id}`
    }));

    return response.sendOk(res, {
      keyword,
      hitCount: articlesResult.total + notes.length + tagRows[0].length,
      articles: articlesResult.list,
      notes,
      tags: tagRows[0].map((row) => ({ id: Number(row.id), name: row.name, slug: row.slug }))
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
