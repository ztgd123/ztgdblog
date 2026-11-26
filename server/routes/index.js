'use strict';

const express = require('express');
const site = require('./site');
const articles = require('./articles');
const categories = require('./categories');
const tags = require('./tags');
const notes = require('./notes');
const archive = require('./archive');
const links = require('./links');
const search = require('./search');
const comments = require('./comments');
const stats = require('./stats');
const auth = require('./auth');
const admin = require('./admin');

/**
 * 公共 API 汇总路由。
 * /api/health 常驻 server/app.js（T01 验收门依赖它），此处绝不重复定义。
 * 更具体的子路径必须在 /articles 之前挂载，否则会被列表路由吞掉。
 */
const router = express.Router();

router.use('/site', site);
router.use('/articles', articles);
router.use('/categories', categories);
router.use('/tags', tags);
router.use('/notes', notes);
router.use('/archive', archive);
router.use('/links', links);
router.use('/search', search);
router.use('/comments', comments);
router.use('/stats', stats);
// 鉴权与后台：admin 内部自己挂 requireAuth，这里不额外加中间件
router.use('/auth', auth);
router.use('/admin', admin);

module.exports = router;
