'use strict';

const express = require('express');
const response = require('../response');
const translationService = require('../services/translationService');

const router = express.Router();

router.get('/', async (req, res, next) => {
  try {
    response.sendOk(res, await translationService.list());
  } catch (err) {
    next(err);
  }
});

module.exports = router;
