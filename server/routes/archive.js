'use strict';

const express = require('express');
const archiveService = require('../services/archiveService');
const response = require('../response');

const router = express.Router();

router.get('/', async (req, res, next) => {
  try {
    response.sendOk(res, await archiveService.build());
  } catch (err) {
    next(err);
  }
});

router.get('/years', async (req, res, next) => {
  try {
    response.sendOk(res, await archiveService.years());
  } catch (err) {
    next(err);
  }
});

module.exports = router;
