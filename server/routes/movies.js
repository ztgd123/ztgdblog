'use strict';

const express = require('express');
const response = require('../response');
const library = require('../services/movieStore');
const tmdb = require('../services/movieTmdb');

const admin = express.Router();

function handle(fn) {
  return async (req, res, next) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') library.check(req.is('application/json'), '请使用 JSON 提交');
      response.sendOk(res, await fn(req));
    } catch (err) {
      if (err.tmdbStatus) return response.sendFail(res, err.tmdbStatus * 100, err.message, err.tmdbStatus);
      if (err.movieInput) return response.sendFail(res, 40000, err.message, 400);
      next(err);
    }
  };
}

const list = handle(() => library.read(false));
admin.get('/', handle(() => library.read(true)));
admin.get('/articles', handle(req => library.articles(library.text(req.query.q, 100))));
admin.get('/token', handle(() => tmdb.tokenStatus()));
admin.put('/token', handle(req => tmdb.saveToken(req.body)));
admin.post('/token/test', handle(() => tmdb.testConnection()));
admin.post('/search', handle(req => tmdb.search(req.body?.query)));
admin.post('/lookup', handle(req => tmdb.lookup(req.body?.input, req.body?.type)));

function modify(kind, action) {
  return handle(req => library.modify(kind, action, req.params.id, { ...req.body }));
}

for (const kind of ['categories', 'items']) {
  admin.post(`/${kind}`, modify(kind, 'create'));
  admin.put(`/${kind}/:id`, modify(kind, 'update'));
  admin.delete(`/${kind}/:id`, modify(kind, 'delete'));
}

module.exports = { admin, list };
