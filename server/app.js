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
// 宝塔 Nginx 反代下 req.ip 才等于真实客户端；0 表示直连，不信任 XFF
if (config.trustProxy > 0) app.set('trust proxy', config.trustProxy);

app.use(cacheHeaders.globalHeaders);
app.use('/api', cacheHeaders.apiNoStore);
app.use('/rss.xml', cacheHeaders.rssShortCache);

// JSON body 限制 2MB：写文章正文通常 < 1MB，导入走 multipart 另设 30MB
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: false, limit: '2mb' }));

// 只暴露 public 目录，绝不把项目根挂载出去——否则 sql/schema.sql、docs/PRD.md 会被公开下载
app.use('/assets', express.static(path.join(ROOT, 'assets'), {
  index: false,
  fallthrough: true,
  setHeaders: cacheHeaders.setStaticHeaders
}));
// 上传目录可能配在 cwd 之外（如 /www/wwwroot/.../uploads），按绝对路径挂载
app.use('/uploads', express.static(config.upload.dir, {
  index: false,
  fallthrough: true,
  setHeaders: cacheHeaders.setUploadHeaders
}));
app.get('/favicon.ico', (req, res) => res.status(204).end());

/**
 * 健康检查在此处常驻，T03 的 routes/site.js 不要重复定义。
 * 独立放 app.js 的原因：验收门在 routes 尚未装配时也要能探活。
 */
app.get('/api/health', (req, res) => {
  response.sendOk(res, {
    ok: true,
    version: '1.0.0',
    node: process.version
  });
});

// 旧链 301：必须在 API 与 RSS 之前，避免 /feed/ 之类被当 SPA 路由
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
  app.get('/rss.xml', require(rssFile));
}

// 未匹配的 /api 一律 JSON 404，绝不能回 index.html，否则前端 api.js 会把 HTML 当 JSON 解析
app.use('/api', errors.apiNotFound);

/**
 * SPA fallback：仍返回 index.html 让前端渲染 404 视图，
 * 但先用一条轻量查询判定已知路由前缀，未知路由给真实 404 状态（§7.4 采用方案）。
 * DB 抖动时 legacy.routeExists 内部 fail-open 返回 true，不会整站 404。
 */
app.get('*', async (req, res, next) => {
  // RSS 与非页面静态资源不能回 HTML：否则浏览器/Podcast 阅读器会把外壳当正文解析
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
