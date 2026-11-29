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


router.post('/view', async (req, res, next) => {
  try {
    const { targetType, targetId } = target(req);
    const result = await ratelimit.allowView(ipHash.from(req), targetType, targetId);
    response.sendOk(res, result);
  } catch (err) {
    next(err);
  }
});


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
