'use strict';

const express = require('express');
const response = require('../response');
const footprintService = require('../services/footprintService');

const router = express.Router();

router.get('/list', async (req, res, next) => {
  try {
    response.sendOk(res, await footprintService.listPublic());
  } catch (err) {
    next(err);
  }
});

module.exports = router;
