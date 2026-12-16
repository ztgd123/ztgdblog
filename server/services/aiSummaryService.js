'use strict';

const crypto = require('crypto');
const https = require('https');

const db = require('../db');
const errors = require('../errors');
const logger = require('../logger');
const aiConstants = require('./aiConstants');

// 为什么用模块级 Map 去重：同一篇文章并发点击/重复刷新只应消耗一次上游额度；
// Promise 结束后必须删除，否则后续内容更新会一直命中旧 Promise。
const inflight = new Map();

const MAX_RESPONSE_CHARS = 100000;


function normalizeText(value) {
  // 为什么统一换行：Windows 后台编辑过的正文会带 CRLF，不归一化会让同样内容算出不同 hash。
  return String(value === null || value === undefined ? '' : value).replace(/\r\n?/g, '\n');
}

function computeHash(title, contentMd) {
  // 为什么把标题纳入 hash：只改标题也属于「文章内容变更」，应触发重新总结。
  const source = `${normalizeText(title)}\n${normalizeText(contentMd)}`;
  return crypto.createHash('sha256').update(source, 'utf8').digest('hex');
}

function configMap(rows) {
  const map = Object.create(null);
  (rows || []).forEach((row) => {
    if (row && row.cfg_key) map[row.cfg_key] = row.value;
  });
  return map;
}

function configString(map, key) {
  const value = map && map[key];
  return String(value === null || value === undefined ? '' : value).trim();
}

function configEnabled(map) {
  // 为什么缺省视为开启：配置项未落库时按钮也应可用，未配置 Key 时接口会给友好提示。
  const value = configString(map, aiConstants.CONFIG_KEYS.ENABLED);
  if (!value) return true;
  return value === '1' || value === 'true' || value === 'yes';
}

function configMaxChars(map) {
  const raw = Number(configString(map, aiConstants.CONFIG_KEYS.MAX_CHARS));
  if (!Number.isFinite(raw) || raw <= 0) return aiConstants.DEFAULT_MAX_CHARS;
  return Math.min(aiConstants.MAX_MAX_CHARS, Math.max(aiConstants.MIN_MAX_CHARS, Math.floor(raw)));
}

function sanitizeDetail(text, secret) {
  // 为什么做二次替换：上游 errorMessage 可能回显请求头，日志里绝不能出现 Key。
  let safe = String(text === null || text === undefined ? '' : text);
  if (secret) safe = safe.split(secret).join('[REDACTED]');
  return safe.slice(0, 300);
}

function callUpstream(options) {
  const apiKey = options.apiKey;
  const model = options.model;
  const payload = JSON.stringify({
    model,
    messages: [
      { role: 'system', content: aiConstants.SYSTEM_PROMPT },
      {
        role: 'user',
        content: `文章标题：${options.title}\n\n文章内容：\n${options.content}`
      }
    ],
    temperature: 0.3,
    max_tokens: 1200
  });
  const upstream = new URL(`${aiConstants.BASE_URL}${aiConstants.CHAT_COMPLETIONS_PATH}`);

  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = () => {
      // 为什么固定错误对象：对前端只暴露统一中文提示，不泄露上游地址、响应体或鉴权头。
      if (settled) return;
      settled = true;
      reject(errors.aiUpstreamFailed());
    };
    const done = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    const requestOptions = {
      protocol: 'https:',
      hostname: upstream.hostname,
      port: upstream.port || 443,
      method: 'POST',
      path: upstream.pathname,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
        Authorization: `Bearer ${apiKey}`
      },
      timeout: aiConstants.UPSTREAM_TIMEOUT_MS
    };

    const req = https.request(requestOptions, (res) => {
      const status = Number(res && res.statusCode) || 0;
      let body = '';
      if (res && typeof res.setEncoding === 'function') res.setEncoding('utf8');

      if (res && typeof res.on === 'function') {
        res.on('data', (chunk) => {
          body += String(chunk);
          if (body.length > MAX_RESPONSE_CHARS) {
            body = body.slice(0, MAX_RESPONSE_CHARS);
            if (typeof req.destroy === 'function') req.destroy();
            fail();
          }
        });
        res.on('error', fail);
        res.on('end', () => {
          if (settled) return;
          if (status < 200 || status >= 300) {
            // 为什么只记状态码与上游 code/message：既方便排障，又避免把请求头写入日志。
            let upstreamCode = '';
            let upstreamMessage = '';
            try {
              const parsed = JSON.parse(body);
              upstreamCode = parsed && parsed.error && parsed.error.code ? String(parsed.error.code) : '';
              upstreamMessage = parsed && parsed.error && parsed.error.message
                ? sanitizeDetail(parsed.error.message, apiKey)
                : '';
            } catch (parseErr) {
              upstreamMessage = sanitizeDetail(body.slice(0, 200), apiKey);
            }
            logger.warn(`AI 总结上游返回异常 status=${status} code=${upstreamCode} message=${upstreamMessage}`);
            fail();
            return;
          }

          try {
            const parsed = JSON.parse(body);
            const choice = parsed && parsed.choices && parsed.choices[0];
            const content = choice && choice.message ? choice.message.content : '';
            if (typeof content !== 'string' || !content.trim()) {
              logger.warn(`AI 总结上游返回空内容 status=${status}`);
              fail();
              return;
            }
            done(content.trim());
          } catch (parseErr) {
            logger.warn(`AI 总结上游响应无法解析 status=${status}`);
            fail();
          }
        });
      } else {
        fail();
      }
    });

    if (typeof req.on === 'function') {
      req.on('timeout', () => {
        if (typeof req.destroy === 'function') req.destroy();
        fail();
      });
      req.on('error', () => fail());
    }
    if (typeof req.write === 'function') req.write(payload);
    if (typeof req.end === 'function') req.end();
  });
}

async function createSummary(articleId) {
  // 为什么要解构第一项：mysql2 的 query 返回 [rows, fields]，直接用外层数组会取到错误的行集合。
  const [articleRows] = await db.query(
    'SELECT title, content_md, status FROM article WHERE id = ? LIMIT 1',
    [articleId]
  );
  if (!articleRows.length) throw errors.notFound('文章不存在');
  const article = articleRows[0];
  // 为什么只总结已发布文章：草稿内容会反复修改，生成缓存只会制造脏数据。
  if (String(article.status) !== 'published') throw errors.notFound('文章不存在');

  const [configRows] = await db.query(
    'SELECT cfg_key, value, type FROM config WHERE cfg_key IN (?, ?, ?, ?)',
    [
      aiConstants.CONFIG_KEYS.ENABLED,
      aiConstants.CONFIG_KEYS.API_KEY,
      aiConstants.CONFIG_KEYS.MODEL,
      aiConstants.CONFIG_KEYS.MAX_CHARS
    ]
  );
  const cfg = configMap(configRows);
  if (!configEnabled(cfg)) throw errors.aiNotConfigured();

  const apiKey = configString(cfg, aiConstants.CONFIG_KEYS.API_KEY);
  const model = configString(cfg, aiConstants.CONFIG_KEYS.MODEL);
  // 为什么在这里拦截：没有 Key 或模型时不发起任何出站请求，也不写缓存。
  if (!apiKey || !model) throw errors.aiNotConfigured();

  const title = normalizeText(article.title);
  const contentMd = normalizeText(article.content_md);
  const hash = computeHash(title, contentMd);
  const key = aiConstants.cacheKey(articleId);

  const [cachedRows] = await db.query('SELECT value FROM config WHERE cfg_key = ? LIMIT 1', [key]);
  if (cachedRows.length) {
    try {
      const cached = JSON.parse(cachedRows[0].value);
      if (cached && cached.hash === hash && typeof cached.summary === 'string' && cached.summary.trim()) {
        // 为什么先比对 hash：内容没变就直接返回旧总结，绝不重复调用上游。
        return {
          summary: cached.summary,
          cached: true,
          createdAt: cached.createdAt || null,
          model: cached.model || model,
          hash
        };
      }
    } catch (parseErr) {
      // 为什么忽略坏缓存：坏数据按未命中处理，重新生成即可自愈。
      logger.warn(`AI 总结缓存解析失败，按未命中处理 key=${key}`);
    }
  }

  const maxChars = configMaxChars(cfg);
  const summary = await callUpstream({
    apiKey,
    model,
    title,
    // 为什么截断正文：防止超长文章把请求体撑爆或超出模型上下文。
    content: contentMd.slice(0, maxChars)
  });
  const createdAt = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const cacheValue = JSON.stringify({ hash, summary, model, createdAt });

  try {
    await db.query(
      'INSERT INTO config (cfg_key, value, type) VALUES (?, ?, ?) '
      + 'ON DUPLICATE KEY UPDATE value = VALUES(value), type = VALUES(type)',
      [key, cacheValue, 'json']
    );
  } catch (writeErr) {
    // 为什么写缓存失败仍返回结果：缓存是优化，不该让用户因缓存表异常而看不到总结。
    logger.warn(`AI 总结缓存写入失败 key=${key}`);
  }

  return { summary, cached: false, createdAt, model, hash };
}

async function getSummary(articleId, unlocked) {
  const id = Number(articleId) || 0;
  if (!id) throw errors.badRequest('文章 id 不合法');

  const [articleRows] = await db.query(
    "SELECT is_encrypted FROM article WHERE id = ? AND status = 'published' LIMIT 1",
    [id]
  );
  // 为什么返回 404 而非 403：不区分「加密文章存在」与「文章不存在」，不泄露存在性。
  if (articleRows.length && Number(articleRows[0].is_encrypted) === 1 && unlocked !== true) {
    throw errors.notFound('文章不存在');
  }

  const running = inflight.get(id);
  if (running) return running;

  const task = createSummary(id);
  inflight.set(id, task);
  const clear = () => { inflight.delete(id); };
  return task.then((value) => { clear(); return value; }, (err) => { clear(); throw err; });
}

module.exports = {
  getSummary,
  normalizeText,
  computeHash,
  configEnabled,
  configMaxChars,
  _internals: { inflight }
};
