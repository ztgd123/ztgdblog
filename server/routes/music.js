'use strict';

/**
 * 公开音乐路由（无鉴权）：
 *   GET /playlist  —— 读取歌单（stale-while-revalidate）
 *   GET /stream    —— 同源流式代理音频（唯一产生音频字节的入口）
 *
 * 安全：song id 必须是正整数且属于当前缓存歌单；上游 URL 必须过域名白名单；
 * 不跟随重定向；响应头只透传安全字段，不含上游 URL / Cookie。
 */

const express = require('express');
const https = require('https');

const errors = require('../errors');
const response = require('../response');
const cache = require('../services/musicCacheService');
const client = require('../services/neteaseClient');

const router = express.Router();

const RANGE_RE = /^bytes=(\d*)-(\d*)$/;

/** 校验并规范化 Range 头；非法时返回 null（当作全量请求）。 */
function normalizeRange(header) {
  const raw = String(header === null || header === undefined ? '' : header).trim();
  if (!raw) return null;
  const matched = RANGE_RE.exec(raw);
  if (!matched) return null;
  const start = matched[1] === '' ? null : Number(matched[1]);
  const end = matched[2] === '' ? null : Number(matched[2]);
  if (start === null && end === null) return null;
  if (start !== null && (!Number.isSafeInteger(start) || start < 0)) return null;
  if (end !== null && (!Number.isSafeInteger(end) || end < 0)) return null;
  if (start !== null && end !== null && end < start) return null;
  return raw;
}

/**
 * 流式转发上游音频。
 * 仅透传 Content-Type / Content-Length / Content-Range / Accept-Ranges，
 * 响应固定 no-store；任何 3xx 直接失败（不跟随跳转）。
 */
function pipeAudio(url, range, res) {
  return new Promise((resolve, reject) => {
    let target;
    try {
      target = new URL(String(url));
    } catch (err) {
      reject(errors.musicUpstreamFailed());
      return;
    }
    const headers = {
      'Accept': 'audio/*,*/*;q=0.8',
      'Accept-Encoding': 'identity',
      'User-Agent': client.HEADERS.USER_AGENT,
      'Referer': client.HEADERS.REFERER
    };
    if (range) headers.Range = range;

    let settled = false;
    const failOnce = () => {
      if (settled) return;
      settled = true;
      reject(errors.musicUpstreamFailed());
    };

    const upstream = https.request({
      hostname: target.hostname,
      port: target.port || 443,
      path: `${target.pathname}${target.search}`,
      method: 'GET',
      headers,
      timeout: client.TIMEOUT_MS
    }, (upstreamRes) => {
      const status = upstreamRes.statusCode || 0;
      if (status >= 300 && status < 400) {
        // 绝不跟随重定向（防止 SSRF 跳转到白名单外域名）。
        upstreamRes.resume();
        failOnce();
        return;
      }
      if (status !== 200 && status !== 206) {
        upstreamRes.resume();
        failOnce();
        return;
      }
      if (res.headersSent) {
        upstreamRes.resume();
        settleResolve();
        return;
      }

      settled = true;
      res.status(status);
      const contentType = String(upstreamRes.headers['content-type'] || '');
      res.setHeader('Content-Type', /^[\w.+-]+\/[\w.+-]+(?:;.*)?$/.test(contentType)
        ? contentType : 'audio/mpeg');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'no-store');
      if (upstreamRes.headers['content-length']) {
        res.setHeader('Content-Length', upstreamRes.headers['content-length']);
      }
      if (upstreamRes.headers['content-range']) {
        res.setHeader('Content-Range', upstreamRes.headers['content-range']);
      }
      upstreamRes.pipe(res);
      upstreamRes.on('error', () => {
        if (!res.writableEnded) res.destroy();
      });
      upstreamRes.on('end', resolve);
    });

    function settleResolve() {
      if (settled) return;
      settled = true;
      resolve();
    }

    upstream.setTimeout(client.TIMEOUT_MS, () => upstream.destroy());
    upstream.on('error', failOnce);
    upstream.on('timeout', failOnce);
    upstream.end();
  });
}

router.get('/playlist', async (req, res, next) => {
  try {
    response.sendOk(res, await cache.getPlaylist());
  } catch (err) {
    next(err);
  }
});

router.get('/stream', async (req, res, next) => {
  try {
    const raw = req.query.song;
    if (!/^[1-9]\d{0,19}$/.test(String(raw === undefined || raw === null ? '' : raw))) {
      throw errors.badRequest('歌曲参数不合法');
    }
    const songId = Number(raw);
    if (!Number.isSafeInteger(songId) || songId <= 0) throw errors.badRequest('歌曲参数不合法');
    if (!cache.hasTrack(songId)) throw errors.notFound('歌曲不在当前歌单');

    const url = await cache.getPlayerUrl(songId);
    // 再次校验域名白名单：即使缓存被污染也不会请求白名单外地址。
    client.assertHost(url);
    const range = normalizeRange(req.headers.range);
    await pipeAudio(url, range, res);
  } catch (err) {
    if (!res.headersSent) next(err);
    else if (!res.writableEnded) res.destroy();
  }
});

module.exports = router;
