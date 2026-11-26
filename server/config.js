'use strict';

const path = require('path');
const logger = require('./logger');

/**
 * 统一读取并归一化环境变量。
 * 这里不依赖 config 之外的模块（只依赖 logger），刻意避免 config <-> errors/db 循环引用。
 */

/** 读取字符串，空串视为未设置 */
function readString(name, fallback) {
  const raw = process.env[name];
  return raw === undefined || raw === '' ? fallback : raw;
}

/** 读取非负整数；非法值回退默认值而不是抛错，便于本地快速起服务 */
function readInt(name, fallback, min) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < (min === undefined ? 0 : min)) {
    logger.warn(`环境变量 ${name}=${raw} 非法，回退为 ${fallback}`);
    return fallback;
  }
  return parsed;
}

/** 读取布尔：只有 0/false/no/off 视为假，其余非空值视为真 */
function readBool(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return !/^(0|false|no|off)$/i.test(raw);
}

const nodeEnv = readString('NODE_ENV', 'development');
const isProd = nodeEnv === 'production';
const jwtSecret = readString('JWT_SECRET', '');
const ipPepper = readString('IP_PEPPER', '');

if (!jwtSecret) {
  if (isProd) {
    // 生产缺密钥必须硬失败：否则每台机器都用一个可猜的默认值，JWT 形同虚设
    throw new Error('生产环境必须设置 JWT_SECRET');
  }
  logger.warn('JWT_SECRET 未设置，使用开发专用占位密钥（切勿用于生产）');
}
if (!ipPepper) {
  if (isProd) {
    throw new Error('生产环境必须设置 IP_PEPPER');
  }
  logger.warn('IP_PEPPER 未设置，使用开发专用占位盐（切勿用于生产）');
}

const config = {
  env: nodeEnv,
  isProd,
  port: readInt('PORT', 3000, 1),
  // 0=不信任 XFF；>=1=信任前 N 跳。宝塔反代固定为 1
  trustProxy: readInt('TRUST_PROXY', 1, 0),
  siteUrl: readString('SITE_URL', 'http://localhost:3000'),

  db: {
    host: readString('DB_HOST', '127.0.0.1'),
    port: readInt('DB_PORT', 3306, 1),
    user: readString('DB_USER', 'root'),
    password: readString('DB_PASSWORD', ''),
    name: readString('DB_NAME', 'ztgd_atelier_blog'),
    connectionLimit: readInt('DB_POOL_SIZE', 10, 1),
    charset: 'utf8mb4'
  },

  jwt: {
    secret: jwtSecret || 'dev-only-jwt-secret-please-change-me',
    expiresIn: '7d'
  },

  cookie: {
    name: readString('COOKIE_NAME', 'atblog_token'),
    maxAge: 7 * 24 * 60 * 60 * 1000, // Max-Age=604800，单位毫秒（Express 约定）
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: readBool('COOKIE_SECURE', isProd)
  },

  ipPepper: ipPepper || 'dev-only-ip-pepper-please-change-me',

  upload: {
    dir: path.resolve(process.cwd(), readString('UPLOAD_DIR', 'uploads')),
    maxBytes: readInt('UPLOAD_MAX_MB', 5, 1) * 1024 * 1024
  },

  rateLimit: {
    // 浏览量：同 IP 同目标 30 分钟内只计一次
    viewWindowMs: 30 * 60 * 1000,
    // 评论：同 IP 30 秒内只允许一条（对应 QA 清单"评论 30s 间隔"）
    commentWindowMs: 30 * 1000,
    // 友链申请：同 IP 5 分钟只允许一次；公开写入且审核是人工的，限流要比评论更保守
    linkWindowMs: 5 * 60 * 1000,
    // 点赞在本机 Map 里缓存一天的负结果，DB 唯一键才是永久保证
    likeWindowMs: 24 * 60 * 60 * 1000,
    janitorIntervalMs: 24 * 60 * 60 * 1000,
    visitRetentionDays: 30,
    cleanupBatch: 1000
  },

  // 上传白名单集中在这里，upload.js 与 error 文案共用
  allowedImageExt: ['.jpg', '.jpeg', '.png', '.webp', '.gif'],

  logLevel: readString('LOG_LEVEL', isProd ? 'info' : 'debug')
};

module.exports = config;
