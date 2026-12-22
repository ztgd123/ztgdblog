'use strict';

/**
 * 公开图片代理：GET /api/memos/image?name=attachments/xxx
 *
 * 为什么需要它：memos 的 /file/attachments/xxx 必须带 Bearer 令牌，访客浏览器没有令牌、直连必然
 * 401；而 markdown 里的相对地址 /file/... 又会被浏览器解析到博客域名下（同样失败）。
 * 本接口在服务端用 config 里的 memos_url + token 取图片流再转发，令牌只存在于服务端：
 * 不进 URL、不进前端、不进日志、不进错误响应。
 *
 * 安全三道闸：
 * 1. name 严格白名单（只允许 attachments/<id>），杜绝 ..、协议、绝对路径与任意 URL；
 *    目标 host 固定来自 config，绝不取请求里传入的地址 —— 防 SSRF。
 * 2. PUBLIC 门禁：name 必须出现在已同步到本地的 note 里才放行，否则 404。
 *    否则任何人都能构造 name，借服务端令牌拉取 PRIVATE memo 的附件。
 * 3. 上游错误统一映射为脱敏文案；请求超时 + 响应体大小上限防止异常上游拖垮服务。
 */

const express = require('express');
const http = require('http');
const https = require('https');

const config = require('../config');
const db = require('../db');
const errors = require('../errors');
const memosService = require('../services/memosService');

const router = express.Router();

// 白名单狠一点：只允许 attachments/ 后跟 1~128 个字母、数字、下划线或连字符。
// 这样 ..、%2e%2e、http://、//host、绝对路径、任意 URL 全部在入口被挡下。
const NAME_RE = /^attachments\/[A-Za-z0-9_-]{1,128}$/;
const REQUEST_TIMEOUT_MS = config.music.requestTimeoutMs; // 复用既有 HTTP 超时口径，不另立魔法数。
const MAX_IMAGE_BYTES = 20 * 1024 * 1024; // 单张图片上限，防御异常上游无限吐数据。

function upstreamError() {
  // 固定文案：不拼接上游 URL、状态码细节或令牌，避免任何信息通过响应外泄。
  return new errors.AppError(errors.ERROR_CODES.INTERNAL, '图片暂时不可用，请稍后重试', 502);
}

// MySQL LIKE 里 % 与 _ 是通配符、\ 是转义符；name 经 encodeURIComponent 后会含 %，
// 不转义会把 %2F 当成通配符，导致门禁被绕过或误判。
function escapeLike(value) {
  return String(value).replace(/[\\%_]/g, '\\$&');
}

/**
 * PUBLIC 门禁（防泄露核心）：只有已同步到本地 note 的图片才允许代理。
 * 为什么不直接信任白名单：白名单只防 SSRF，不防「构造一个 PRIVATE memo 的附件名」——
 * 服务端有令牌，能读到私密附件；若不校验本地镜像，就等于把私密图片公开发布。
 * 同步时只写 PUBLIC memo，因此出现在 content_html / images_json 中的 name 必然来自 PUBLIC memo。
 * 兼容两种存储形态：新版 images_json / content_html 存的是编码后的代理地址（含 %2F），
 * 旧版 content_html 存的是原始 /file/attachments/xxx，两种都查。
 */
async function isSyncedImage(name) {
  const encoded = encodeURIComponent(name);
  const needle = (value) => `%${escapeLike(value)}%`;
  const [rows] = await db.query(
    "SELECT id FROM note WHERE status = 'published' AND ("
    + "content_html LIKE ? ESCAPE '\\\\' OR content_html LIKE ? ESCAPE '\\\\' "
    + "OR images_json LIKE ? ESCAPE '\\\\' OR images_json LIKE ? ESCAPE '\\\\') LIMIT 1",
    [needle(encoded), needle(name), needle(encoded), needle(name)]
  );
  return Array.isArray(rows) && rows.length > 0;
}

/** 把上游图片流透传给浏览器；令牌只走 Authorization 头。 */
function pipeImage(siteRoot, name, token, res, next) {
  let target;
  try {
    // 目标 host 完全由 config 决定，name 已过白名单，不存在请求方控制目标地址的可能。
    target = new URL(`${siteRoot}/file/${name}`);
  } catch (err) {
    next(upstreamError());
    return;
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    next(upstreamError());
    return;
  }
  const client = target.protocol === 'https:' ? https : http;
  let settled = false;
  const fail = (err) => {
    if (settled) return;
    settled = true;
    if (res.headersSent || res.writableEnded) {
      res.destroy();
      return;
    }
    // 上游可能在报错前给过 Content-Length；错误响应的长度交给 errorMiddleware 重算。
    res.removeHeader('Content-Length');
    next(err || upstreamError());
  };

  const request = client.request({
    hostname: target.hostname,
    port: target.port || undefined,
    path: `${target.pathname}${target.search}`,
    method: 'GET',
    headers: {
      Accept: 'image/avif,image/webp,image/*,*/*;q=0.8',
      'Accept-Encoding': 'identity',
      Authorization: `Bearer ${token}`, // 令牌只走请求头，绝不进 URL / 日志 / 错误响应。
      'User-Agent': 'ZTGD-AtBlog-MemosImageProxy/1.0'
    },
    timeout: REQUEST_TIMEOUT_MS
  }, (upstreamRes) => {
    const status = Number(upstreamRes.statusCode) || 0;
    if (status < 200 || status >= 300) {
      // 上游 401/404/超时/5xx 一律映射成同一句脱敏文案，排空响应以复用连接。
      upstreamRes.resume();
      fail(upstreamError());
      return;
    }
    if (settled) {
      upstreamRes.resume();
      return;
    }
    settled = true;

    const contentType = String(upstreamRes.headers['content-type'] || '');
    // 透传 Content-Type，但只接受 image/*；异常上游返回 HTML/JS 时降级，配合 nosniff 防嗅探 XSS。
    res.setHeader('Content-Type', /^image\/[\w.+-]+(?:;.*)?$/i.test(contentType)
      ? contentType : 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const len = Number(upstreamRes.headers['content-length']);
    if (upstreamRes.headers['content-length'] && Number.isFinite(len) && len >= 0) {
      res.setHeader('Content-Length', String(len));
    }
    // 透传上游缓存策略（app 对 /api 默认 no-store，这里按上游值覆盖）。
    const cacheControl = upstreamRes.headers['cache-control'];
    if (cacheControl && String(cacheControl).length <= 200 && !/[\r\n]/.test(String(cacheControl))) {
      res.setHeader('Cache-Control', String(cacheControl));
    }

    let size = 0;
    upstreamRes.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_IMAGE_BYTES) {
        // 体积上限：流式转发虽不缓存整块，也要防止异常上游无限吐数据拖住连接与带宽。
        upstreamRes.destroy();
        if (!res.writableEnded) res.destroy();
      }
    });
    upstreamRes.on('error', () => { if (!res.writableEnded) res.destroy(); });
    upstreamRes.on('end', () => { settled = true; });
    upstreamRes.pipe(res);
  });

  request.setTimeout(REQUEST_TIMEOUT_MS, () => fail(upstreamError()));
  request.on('error', () => fail(upstreamError()));
  request.on('timeout', () => fail(upstreamError()));
  // 访客滚动时浏览器会取消未进入视口的懒加载图片，及时断掉上游连接，避免浪费服务端资源。
  res.on('close', () => { if (!settled) request.destroy(); });
  request.end();
}

router.get('/image', async (req, res, next) => {
  try {
    const raw = req.query.name;
    // 只接受字符串；?name=a&name=b 会解析成数组，一律拒绝。
    const name = typeof raw === 'string' ? raw : '';
    // SSRF 第一闸：严格白名单，目标地址不接受请求里传入的任何 URL。
    if (!NAME_RE.test(name)) throw errors.badRequest('图片参数不合法');
    // PUBLIC 门禁：不在本地镜像中的 name 直接 404，防止借服务端令牌拉到私密附件。
    if (!await isSyncedImage(name)) throw errors.notFound('图片不存在');

    const { siteRoot, token } = await memosService.loadConfig();
    pipeImage(siteRoot, name, token, res, next);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
