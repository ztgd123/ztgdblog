'use strict';

const mysql = require('mysql2/promise');
const config = require('./config');
const logger = require('./logger');






const pool = mysql.createPool({
  host: config.db.host,
  port: config.db.port,
  user: config.db.user,
  password: config.db.password,
  database: config.db.name,
  connectionLimit: config.db.connectionLimit,
  charset: config.db.charset,
  
  
  dateStrings: true,
  timezone: 'Z',
  
  multipleStatements: false,
  namedPlaceholders: false,
  connectTimeout: 10000,
  waitForConnections: true,
  queueLimit: 0
});














pool.on('connection', function (connection) {
  try {
    connection.query("SET SESSION time_zone = '+00:00'", function (err) {
      if (err) logger.warn('会话时区设置 UTC 失败，CURRENT_TIMESTAMP 默认值可能按服务器时区写入', err);
    });
  } catch (err) {
    logger.warn('会话时区设置 UTC 失败，CURRENT_TIMESTAMP 默认值可能按服务器时区写入', err);
  }
});





async function query(sql, params) {
  const values = params === undefined ? [] : params;
  return pool.query(sql, values);
}


async function getConnection() {
  return pool.getConnection();
}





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


async function ping() {
  const [rows] = await query('SELECT 1 AS ok');
  return rows && rows.length === 1 && Number(rows[0].ok) === 1;
}





function toIso(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return value.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const raw = String(value);
  
  if (/Z$|[+-]\d{2}:?\d{2}$/.test(raw)) return raw.replace(/\.\d{3}(Z|[+-]\d{2}:?\d{2})$/, '$1');
  const match = raw.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})$/);
  return match ? `${match[1]}T${match[2]}Z` : raw;
}





function utcNow() {
  return new Date().toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, '');
}

module.exports = { pool, query, getConnection, withTransaction, ping, toIso, utcNow };
