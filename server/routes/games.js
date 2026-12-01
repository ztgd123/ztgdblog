'use strict';

const express = require('express');
const response = require('../response');
const gameService = require('../services/gameService');

const router = express.Router();

router.get('/', async (req, res, next) => {
  try {
    response.sendOk(res, await gameService.list());
  } catch (err) {
    next(err);
  }
});

module.exports = router;
