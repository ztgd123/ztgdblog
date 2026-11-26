'use strict';

const crypto = require('crypto');
const config = require('./config');

/**
 * 客户端 IP 单向哈希。
 * 只在信任代理时读 XFF 第一跳（最左侧即原始客户端），后面几跳是各级代理，取错会把整站访客归为同一人。
 * DB 不存明文 IP：既满足隐私最小化，也让限流键可以直接当索引用（固定 32 字符）。
 */
function from(req) {
  let ip = '';

  if (config.trustProxy > 0) {
    const xff = req && req.headers ? req.headers['x-forwarded-for'] : '';
    if (typeof xff === 'string' && xff.trim()) {
      ip = xff.split(',')[0].trim();
    } else if (Array.isArray(xff) && xff.length) {
      ip = String(xff[0]).split(',')[0].trim();
    }
  }

  if (!ip && req && req.socket && req.socket.remoteAddress) {
    ip = req.socket.remoteAddress;
  }

  // IPv4-mapped IPv6（::ffff:127.0.0.1）统一成 IPv4，避免同一客户端两种写法算出两个哈希
  ip = String(ip || '').replace(/^::ffff:/i, '').trim();
  if (!ip) ip = 'unknown';

  return crypto.createHash('sha256')
    .update(ip + config.ipPepper)
    .digest('hex')
    .slice(0, 32);
}

module.exports = { from };
