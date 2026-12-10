'use strict';

const express = require('express');
const response = require('../response');
const storyService = require('../services/storyService');

const router = express.Router();

router.get('/', async (req, res, next) => {
  try {
    response.sendOk(res, await storyService.listBooks());
  } catch (err) {
    next(err);
  }
});

module.exports = router;
