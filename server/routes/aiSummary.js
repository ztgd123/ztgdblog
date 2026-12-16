'use strict';

const express = require('express');

const response = require('../response');
const articleService = require('../services/articleService');
const aiSummaryService = require('../services/aiSummaryService');

const router = express.Router();

router.get('/summary/:articleId', async (req, res, next) => {
  try {
    const unlocked = articleService.isUnlocked(req, req.params.articleId);
    response.sendOk(res, await aiSummaryService.getSummary(req.params.articleId, unlocked));
  } catch (err) {
    next(err);
  }
});

module.exports = router;
