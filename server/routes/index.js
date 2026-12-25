'use strict';

const express = require('express');
const site = require('./site');
const articles = require('./articles');
const categories = require('./categories');
const tags = require('./tags');
const notes = require('./notes');
const archive = require('./archive');
const links = require('./links');
const friends = require('./friends');
const footprints = require('./footprints');
const albums = require('./albums');
const games = require('./games');
const books = require('./books');
const stories = require('./stories');
const translations = require('./translations');
const encrypted = require('./encrypted');
const search = require('./search');
const comments = require('./comments');
const music = require('./music');
const memos = require('./memos');
const aiSummary = require('./aiSummary');
const stats = require('./stats');
const auth = require('./auth');
const admin = require('./admin');






const router = express.Router();

router.use('/site', site);
router.use('/articles', articles);
router.use('/categories', categories);
router.use('/tags', tags);
router.use('/notes', notes);
router.use('/archive', archive);
router.use('/links', links);
router.use('/friends', friends);
router.use('/footprints', footprints);
router.use('/albums', albums);
router.get('/movies', require('./movies').list);
router.use('/games', games);
router.use('/books', books);
router.use('/stories', stories);
router.use('/translations', translations);
router.use('/encrypted', encrypted);
router.use('/search', search);
router.use('/comments', comments);
router.use('/music', music);
// 公开图片代理（无需后台登录）。与 admin 下的 /api/admin/memos/sync 首段不同，不会冲突。
router.use('/memos', memos);
router.use('/ai', aiSummary);
router.use('/stats', stats);

router.use('/auth', auth);
router.use('/admin', admin);

module.exports = router;
