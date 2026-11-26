'use strict';

const express = require('express');
const ratelimit = require('../ratelimit');
const ipHash = require('../ipHash');
const commentService = require('../services/commentService');
const response = require('../response');
const errors = require('../errors');

const router = express.Router();

/** 只返回审核通过的评论；pending 不泄露给前台 */
router.get('/', async (req, res, next) => {
  try {
    const result = await commentService.list(
      req.query.targetType,
      req.query.targetId,
      req.query.page
    );
    response.sendOk(res, result);
  } catch (err) {
    next(err);
  }
});

/** 提交后落 pending：前台不自见，后台审核后才公开（R14） */
router.post('/', async (req, res, next) => {
  try {
    const hash = ipHash.from(req);
    if (!ratelimit.allowComment(hash)) {
      throw errors.rateLimited('评论太频繁，请稍后再试');
    }
    const result = await commentService.create(req.body || {}, hash);
    response.sendOk(res, result, 201);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
