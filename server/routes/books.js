'use strict';

const express = require('express');
const response = require('../response');
const bookService = require('../services/bookService');

const router = express.Router();

router.get('/', async (req, res, next) => {
  try {
    response.sendOk(res, await bookService.list());
  } catch (err) {
    next(err);
  }
});

module.exports = router;
