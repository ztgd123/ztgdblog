'use strict';

const mysql = require('mysql2/promise');
const config = require('./config');
const logger = require('./logger');

/**
 * mysql2 连接池。
 * 选 mysql2 而非 mysql 的关键：caching_sha2_password（MySQL 8.4 默认）认证在纯 JS 中实现，
 * 宝塔上不需要编译原生模块，也不依赖系统 libmysqlclient。
 */
const pool = mysql.createPool({
  host: config.db.host,
  port: config.db.port,
  user: config.db.user,
  password: config.db.password,
  database: config.db.name,
  connectionLimit: config.db.connectionLimit,
  charset: config.db.charset,
  // DB 里的 DATETIME 已是 UTC；dateStrings 让驱动原样返回字符串，
  // 避免 mysql2 按本地时区构造 Date 造成 8 小时偏移
  dateStrings: true,
  timezone: 'Z',
  // 明确禁止多语句，堵住"参数化查询 + ; DROP TABLE"式注入
  multipleStatements: false,
  namedPlaceholders: false,
  connectTimeout: 10000,
  waitForConnections: true,
  queueLimit: 0
});

/**
 * 每条新连接建立后把会话时区钉成 UTC。
 *
 * 动机：schema.sql 里 created_at / updated_at 用了 CURRENT_TIMESTAMP 默认值，
 * 而 CURRENT_TIMESTAMP 取的是 MySQL 会话时区。宝塔或容器里的 MySQL 时区不由我们控制，
 * 一旦是 +08:00，这些默认值就会写成北京时间，与「DATETIME 一律存 UTC」的约定冲突，
 * 前后台展示会整体偏 8 小时。显式 SET 一次，写入口径与 utcNow() 保持一致。
 *
 * 为什么放在 connection 事件里：连接池是懒建连的，只有每条连接各自 SET 才覆盖得到；
 * mysql2 的 promise pool 会把 on 转发给底层 pool，这里拿到的是原始连接（回调式 query），
 * 回调在连接可用后才执行，不会抢占握手。
 * 失败只告警：业务写入时间本就有 utcNow() 显式给值，不该因为一条 SET 失败拖垮站点启动。
 */
pool.on('connection', function (connection) {
  try {
    connection.query("SET SESSION time_zone = '+00:00'", function (err) {
      if (err) logger.warn('会话时区设置 UTC 失败，CURRENT_TIMESTAMP 默认值可能按服务器时区写入', err);
    });
  } catch (err) {
    logger.warn('会话时区设置 UTC 失败，CURRENT_TIMESTAMP 默认值可能按服务器时区写入', err);
  }
});

/**
 * 参数化查询入口。所有 SQL 必须走这里，用户输入一律用 ? 占位符传入。
 * @returns {Promise<[rows, fields]>}
 */
async function query(sql, params) {
  const values = params === undefined ? [] : params;
  return pool.query(sql, values);
}

/** 取单条连接，供需要连续执行或流式读取的场景使用；用后必须 release */
async function getConnection() {
  return pool.getConnection();
}

/**
 * 事务封装：自动 BEGIN / COMMIT / ROLLBACK / RELEASE。
 * fn 收到的是同一条连接，必须与外部 query() 区分，否则会跨连接导致事务失效。
 */
async function withTransaction(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    try {
      await conn.rollback();
    } catch (rollbackErr) {
      logger.error('事务回滚失败', rollbackErr);
    }
    throw err;
  } finally {
    conn.release();
  }
}

/** 启动自检：SELECT 1，失败时给出可执行的修复提示 */
async function ping() {
  const [rows] = await query('SELECT 1 AS ok');
  return rows && rows.length === 1 && Number(rows[0].ok) === 1;
}

/**
 * DB 里的 UTC 字符串 -> API 约定的 ISO 8601（不带毫秒，带 Z）。
 * dateStrings:true 下值形如 '2026-10-12 08:30:00'；Date / null 也一并兼容。
 */
function toIso(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return value.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const raw = String(value);
  // 已是 ISO 字符串则只去掉毫秒，避免二次拼接出 '2026-...Z Z'
  if (/Z$|[+-]\d{2}:?\d{2}$/.test(raw)) return raw.replace(/\.\d{3}(Z|[+-]\d{2}:?\d{2})$/, '$1');
  const match = raw.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})$/);
  return match ? `${match[1]}T${match[2]}Z` : raw;
}

/**
 * 当前 UTC 时间，格式化成 MySQL DATETIME 可直写的 'YYYY-MM-DD HH:mm:ss'。
 * 统一放这里而不是各 Service 各写一份：写入口径不一致会直接导致时间偏移一天（东八区）。
 */
function utcNow() {
  return new Date().toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, '');
}

module.exports = { pool, query, getConnection, withTransaction, ping, toIso, utcNow };
