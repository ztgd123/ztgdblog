'use strict';

const express = require('express');
const config = require('../config');
const ratelimit = require('../ratelimit');
const ipHash = require('../ipHash');
const commentService = require('../services/commentService');
const response = require('../response');
const errors = require('../errors');

const router = express.Router();

function firstHeader(value) {
  const raw = Array.isArray(value) ? value[0] : value;
  return String(raw === null || raw === undefined ? '' : raw).split(',')[0].trim();
}

function splitHostPort(host) {
  const matched = /^(.+):(\d{1,5})$/.exec(host);
  if (!matched) return { name: host, port: -1 };
  return { name: matched[1], port: Number.parseInt(matched[2], 10) };
}

function fallbackSiteUrl() {
  return String(config.siteUrl || '').trim();
}

function requestSiteUrl(req) {
  const headers = req && req.headers && typeof req.headers === 'object' ? req.headers : {};
  const trusted = Number(config.trustProxy || 0) > 0;
  const forwarded = trusted ? firstHeader(headers['x-forwarded-proto']) : '';
  let protocol = /^https?$/i.test(forwarded) ? forwarded.toLowerCase() : '';
  if (!protocol && req && typeof req.protocol === 'string' && /^https?$/i.test(req.protocol)) {
    protocol = req.protocol.toLowerCase();
  }
  if (!protocol) protocol = 'http';

  let host = firstHeader(headers.host);
  if (!host && trusted) host = firstHeader(headers['x-forwarded-host']);
  if (!host && req && typeof req.hostname === 'string') host = req.hostname;
  host = String(host || '').trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d{1,5})?$/.test(host) || host.indexOf('..') !== -1) {
    return fallbackSiteUrl();
  }

  const parts = splitHostPort(host);
  if (parts.port > 65535) return fallbackSiteUrl();
  if (parts.port === 443) protocol = 'https';
  if ((protocol === 'https' && parts.port === 443) || (protocol === 'http' && parts.port === 80)) {
    host = parts.name;
  }
  return `${protocol}://${host}`;
}

router.get('/', async (req, res, next) => {
  try {
    const result = await commentService.list(
      req.query.targetType,
      req.query.targetId,
      req.query.page
    );
    response.sendOk(res, result);
  } catch (err) {
    next(err);
  }
});






router.post('/', async (req, res, next) => {
  try {
    const hash = ipHash.from(req);
    if (!ratelimit.allowComment(hash)) {
      throw errors.rateLimited('评论太频繁，请稍后再试');
    }
    const result = await commentService.create(req.body || {}, hash, {
      siteUrl: requestSiteUrl(req)
    });
    response.sendOk(res, result, 201);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
module.exports.requestSiteUrl = requestSiteUrl;
