'use strict';

const express = require('express');

const response = require('../response');
const errors = require('../errors');
const aiSummaryService = require('../services/aiSummaryService');

const router = express.Router();

router.get('/summary/:articleId', async (req, res, next) => {
  try {
    response.sendOk(res, await aiSummaryService.getSummary(req.params.articleId));
  } catch (err) {
    next(err);
  }
});

module.exports = router;
