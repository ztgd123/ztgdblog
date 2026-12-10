'use strict';

/**
 * 音乐后台路由（全部继承 admin.js 的 requireAuth）。
 *
 *   GET  /status         —— 公开状态（不含 Cookie 明文）
 *   POST /qr/start       —— 生成扫码 unikey 与本地二维码 URL
 *   GET  /qr/check       —— 轮询扫码状态（key 归属 + 2.5s 节流）
 *   POST /session/clear  —— 清空登录会话
 *   POST /refresh        —— 强制刷新歌单
 */

const express = require('express');

const errors = require('../errors');
const response = require('../response');
const cache = require('../services/musicCacheService');

const router = express.Router();

router.get('/status', async (req, res, next) => {
  try {
    const [cfg, login, cacheInfo] = await Promise.all([
      cache.getPublicConfig(),
      cache.getCookieMeta(),
      cache.getCacheStatus()
    ]);
    response.sendOk(res, {
      playlistId: cfg.playlistId,
      enabled: cfg.enabled,
      cacheTtlHours: cfg.ttlHours,
      quality: cfg.quality,
      login: {
        status: login.status,
        updatedAt: login.updatedAt,
        lastOkAt: login.lastOkAt,
        nickname: login.nickname
      },
      cache: {
        updatedAt: cacheInfo.updatedAt,
        trackCount: cacheInfo.trackCount,
        stale: cacheInfo.stale
      }
    });
  } catch (err) {
    next(err);
  }
});

router.post('/qr/start', async (req, res, next) => {
  try {
    response.sendOk(res, await cache.startQrSession());
  } catch (err) {
    next(err);
  }
});

router.get('/qr/check', async (req, res, next) => {
  try {
    const key = req.query.key;
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(String(key === undefined || key === null ? '' : key))) {
      throw errors.badRequest('二维码参数不合法');
    }
    response.sendOk(res, await cache.getQrSession(key));
  } catch (err) {
    next(err);
  }
});

router.post('/session/clear', async (req, res, next) => {
  try {
    await cache.clearCookies();
    response.sendOk(res, { cleared: true });
  } catch (err) {
    next(err);
  }
});

router.post('/refresh', async (req, res, next) => {
  try {
    const cfg = await cache.getPublicConfig();
    if (!cfg.enabled || !cfg.playlistId) throw errors.musicNotConfigured();
    const result = await cache.refreshPlaylist(true);
    response.sendOk(res, { ok: true, trackCount: result.trackCount, updatedAt: result.updatedAt });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
