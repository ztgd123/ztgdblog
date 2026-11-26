'use strict';

const express = require('express');
const noteService = require('../services/noteService');
const response = require('../response');

const router = express.Router();

// /stats 必须在 /:id 之前（本轮没有 /:id，但保持顺序习惯，T04 加详情时不会踩坑）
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
