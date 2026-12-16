'use strict';

const express = require('express');
const config = require('../config');
const errors = require('../errors');
const ipHash = require('../ipHash');
const response = require('../response');
const encryptedService = require('../services/encryptedService');

const router = express.Router();

router.get('/articles', async (req, res, next) => {
  try {
    response.sendOk(res, await encryptedService.listPublished());
  } catch (err) {
    next(err);
  }
});

router.post('/unlock', async (req, res, next) => {
  try {
    const body = req.body || {};
    const id = Number(body.id);
    if (!Number.isFinite(id) || id <= 0) throw errors.badRequest('密码不对，再试一次');

    const result = await encryptedService.unlock(id, body.password, ipHash.from(req));
    // 为什么不设 maxAge：会话 Cookie 关闭浏览器即失效，符合隐私手记的克制要求。
    res.cookie(encryptedService.credentialName(result.row.id), result.token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.cookie.secure,
      path: '/'
    });
    response.sendOk(res, result.row);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
