'use strict';

const crypto = require('crypto');
const config = require('./config');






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

  
  ip = String(ip || '').replace(/^::ffff:/i, '').trim();
  if (!ip) ip = 'unknown';

  return crypto.createHash('sha256')
    .update(ip + config.ipPepper)
    .digest('hex')
    .slice(0, 32);
}

module.exports = { from };
