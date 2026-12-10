'use strict';

const path = require('path');
const logger = require('./logger');







function readString(name, fallback) {
  const raw = process.env[name];
  return raw === undefined || raw === '' ? fallback : raw;
}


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
    maxAge: 7 * 24 * 60 * 60 * 1000, 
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

  // 音乐功能运行期配置。cacheDir 默认落在上传目录下的 music 子目录，
  // 与 uploads/* 的 git 忽略规则一致，无需改动数据库结构。
  music: {
    cacheDir: path.resolve(process.cwd(), readString('UPLOAD_DIR', 'uploads'), 'music'),
    defaultTtlHours: 12,
    maxTtlHours: 24,
    maxTracks: 300,
    requestTimeoutMs: 10000
  },

  rateLimit: {
    
    viewWindowMs: 30 * 60 * 1000,
    
    commentWindowMs: 30 * 1000,
    
    linkWindowMs: 5 * 60 * 1000,
    
    likeWindowMs: 24 * 60 * 60 * 1000,
    janitorIntervalMs: 24 * 60 * 60 * 1000,
    visitRetentionDays: 30,
    cleanupBatch: 1000
  },

  
  allowedImageExt: ['.jpg', '.jpeg', '.png', '.webp', '.gif'],

  logLevel: readString('LOG_LEVEL', isProd ? 'info' : 'debug')
};

module.exports = config;
