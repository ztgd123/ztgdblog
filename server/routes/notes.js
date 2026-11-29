'use strict';

const express = require('express');
const noteService = require('../services/noteService');
const response = require('../response');

const router = express.Router();


router.get('/stats', async (req, res, next) => {
  try {
    response.sendOk(res, await noteService.stats());
  } catch (err) {
    next(err);
  }
});

router.get('/', async (req, res, next) => {
  try {
    response.sendOk(res, await noteService.list(req.query));
  } catch (err) {
    next(err);
  }
});

module.exports = router;
