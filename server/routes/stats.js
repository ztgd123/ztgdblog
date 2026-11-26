'use strict';

const express = require('express');
const ratelimit = require('../ratelimit');
const ipHash = require('../ipHash');
const response = require('../response');
const errors = require('../errors');

const router = express.Router();

function target(req) {
  const targetType = String((req.body || {}).targetType || '');
  const targetId = Number((req.body || {}).targetId) || 0;
  if (['article', 'note'].indexOf(targetType) === -1 || !targetId) {
    throw errors.badRequest('targetType / targetId 不合法');
  }
  return { targetType, targetId };
}

/** 阅读量：同 IP 同目标 30 分钟内只计一次（Map 快路径 + visit_record 留痕） */
router.post('/view', async (req, res, next) => {
  try {
    const { targetType, targetId } = target(req);
    const result = await ratelimit.allowView(ipHash.from(req), targetType, targetId);
    response.sendOk(res, result);
  } catch (err) {
    next(err);
  }
});

/** 点赞：uk_dedupe 唯一键保证同 IP 永久唯一，进程重启也不重复 */
router.post('/like', async (req, res, next) => {
  try {
    const { targetType, targetId } = target(req);
    const result = await ratelimit.claimLike(ipHash.from(req), targetType, targetId);
    response.sendOk(res, result);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
