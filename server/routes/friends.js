'use strict';

const express = require('express');
const response = require('../response');
const friendsService = require('../services/friendsService');

const router = express.Router();

router.get('/posts', async (req, res, next) => {
  try {
    const list = await friendsService.list();
    response.sendOk(res, { list });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
