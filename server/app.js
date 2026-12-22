'use strict';

const fs = require('fs');
const path = require('path');
const express = require('express');

const config = require('./config');
const logger = require('./logger');
const response = require('./response');
const errors = require('./errors');
const cacheHeaders = require('./middleware/cacheHeaders');

const app = express();
const ROOT = path.resolve(__dirname, '..');

app.disable('x-powered-by');

if (config.trustProxy > 0) app.set('trust proxy', config.trustProxy);

app.use(cacheHeaders.globalHeaders);
app.use('/api', cacheHeaders.apiNoStore);
app.use('/rss.xml', cacheHeaders.rssShortCache);
app.use('/article-rss.xml', cacheHeaders.rssShortCache);


app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: false, limit: '2mb' }));


app.use('/assets', express.static(path.join(ROOT, 'assets'), {
  index: false,
  fallthrough: true,
  setHeaders: cacheHeaders.setStaticHeaders
}));

app.use('/uploads', express.static(config.upload.dir, {
  index: false,
  fallthrough: true,
  setHeaders: cacheHeaders.setUploadHeaders
}));
app.get('/favicon.ico', (req, res) => res.status(204).end());





app.get('/api/health', (req, res) => {
  response.sendOk(res, {
    ok: true,
    version: '1.0.0',
    node: process.version
  });
});


const legacyFile = path.join(__dirname, 'middleware', 'legacy.js');
const legacy = fs.existsSync(legacyFile) ? require(legacyFile) : null;
if (legacy) {
  app.use(legacy.redirect);
}

const routesFile = path.join(__dirname, 'routes', 'index.js');
if (fs.existsSync(routesFile)) {
  app.use('/api', require(routesFile));
  logger.debug('已挂载 /api 路由表');
} else {
  app.use('/api', errors.apiNotFound);
  logger.warn('routes/index.js 尚未就绪，/api 只提供 /health');
}

const rssFile = path.join(__dirname, 'routes', 'rss.js');
if (fs.existsSync(rssFile)) {
  const rssRoute = require(rssFile);
  app.get('/rss.xml', rssRoute);
  app.get('/article-rss.xml', rssRoute.articleOnly);
}


app.use('/api', errors.apiNotFound);






app.get('*', async (req, res, next) => {
  
  if (/\.(?:xml|css|js|map|ico|png|jpe?g|gif|webp|svg|txt|json)$/i.test(req.path)) {
    return next(errors.notFound('资源不存在'));
  }
  let known = true;
  if (legacy) {
    try {
      known = await legacy.routeExists(req.path);
    } catch (err) {
      logger.warn('路由存在性判定异常，按存在处理', err.message);
    }
  }
  res.setHeader('Cache-Control', 'no-cache');
  return res.status(known ? 200 : 404).sendFile(path.join(ROOT, 'index.html'));
});

app.use(errors.errorMiddleware);

module.exports = app;
