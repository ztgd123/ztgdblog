'use strict';

const express = require('express');
const articleService = require('../services/articleService');
const response = require('../response');

/** 注意挂载顺序：recent / by-path / :id/neighbors 必须在根路径 / 之前 */
const router = express.Router();

router.get('/recent', async (req, res, next) => {
  try {
    response.sendOk(res, await articleService.recent(req.query.limit));
  } catch (err) {
    next(err);
  }
});

router.get('/by-path', async (req, res, next) => {
  try {
    const { year, month, day, slug } = req.query;
    response.sendOk(res, await articleService.getByPath(year, month, day, slug));
  } catch (err) {
    next(err);
  }
});

router.get('/:id/neighbors', async (req, res, next) => {
  try {
    response.sendOk(res, await articleService.neighbors(req.params.id));
  } catch (err) {
    next(err);
  }
});

router.get('/', async (req, res, next) => {
  try {
    response.sendOk(res, await articleService.list(req.query));
  } catch (err) {
    next(err);
  }
});

module.exports = router;
