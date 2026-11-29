'use strict';

require('dotenv').config();

const readline = require('readline');
const bcrypt = require('bcryptjs');
const config = require('../config');
const db = require('../db');
const logger = require('../logger');






function argValue(name) {
  const idx = process.argv.indexOf(`--${name}`);
  return idx >= 0 && idx + 1 < process.argv.length ? process.argv[idx + 1] : '';
}

function ask(question) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(String(answer || '').trim());
    });
  });
}

async function main() {
  let username = argValue('username') || process.env.ADMIN_USERNAME || '';
  let password = argValue('password') || process.env.ADMIN_PASSWORD || '';

  if (!username) {
    if (!process.stdin.isTTY) {
      throw new Error('非交互环境请用 --username <名称> --password <密码> 提供凭据');
    }
    username = await ask('管理员用户名: ');
  }
  if (!password) {
    if (!process.stdin.isTTY) {
      throw new Error('非交互环境请用 --password <密码> 提供凭据');
    }
    password = await ask('管理员密码: ');
  }

  username = username.trim();
  if (!username || username.length > 64) throw new Error('用户名长度必须在 1~64 之间');
  if (!password || password.length < 8) throw new Error('密码长度至少 8 位');

  
  const hash = bcrypt.hashSync(password, 10);

  
  const [result] = await db.query(
    'INSERT INTO admin_user (username, password_hash) VALUES (?, ?) '
    + 'ON DUPLICATE KEY UPDATE password_hash = ?, last_login_at = NULL',
    [username, hash, hash]
  );

  const [rows] = await db.query(
    'SELECT id, username, created_at FROM admin_user WHERE username = ? LIMIT 1',
    [username]
  );
  logger.info(`管理员已就绪: id=${rows[0].id} username=${rows[0].username} affected=${result.affectedRows}`);
}

main()
  .catch((err) => {
    logger.error('创建管理员失败:', err.message);
    process.exitCode = 1;
  })
  .then(async () => {
    try {
      await db.pool.end();
    } catch (err) {
      logger.warn('关闭连接池失败', err.message);
    }
  });
