'use strict';

const express = require('express');
const response = require('../response');
const albumService = require('../services/albumService');

const router = express.Router();

router.get('/list', async (req, res, next) => {
  try {
    response.sendOk(res, { list: await albumService.listPublic() });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
