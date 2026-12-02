'use strict';






require('dotenv').config();









process.env.TZ = process.env.TZ || 'Asia/Shanghai';

const config = require('./server/config');
const logger = require('./server/logger');
const app = require('./server/app');
const db = require('./server/db');
const ratelimit = require('./server/ratelimit');
const mailScheduler = require('./server/services/mailScheduler');
const friendsService = require('./server/services/friendsService');

const server = app.listen(config.port, () => {
  logger.info(`服务已启动: http://0.0.0.0:${config.port} (${config.env}, Node ${process.version})`);
  
  ratelimit.startJanitor();
  
  mailScheduler.start();
  friendsService.start();
});

server.on('error', (err) => {
  logger.error('监听失败', err);
  process.exitCode = 1;
});


async function shutdown(signal) {
  logger.info(`收到 ${signal}，开始优雅退出`);
  ratelimit.stopJanitor();
  friendsService.stop();
  mailScheduler.stop();
  server.close(() => logger.info('HTTP 服务已关闭'));
  try {
    await db.pool.end();
    logger.info('数据库连接池已关闭');
  } catch (err) {
    logger.warn('关闭连接池时出错', err);
  }
  
  setTimeout(() => process.exit(0), 200).unref();
}

process.on('SIGTERM', () => { shutdown('SIGTERM'); });
process.on('SIGINT', () => { shutdown('SIGINT'); });
process.on('unhandledRejection', (reason) => {
  logger.error('未处理的 Promise 拒绝', reason);
});
process.on('uncaughtException', (err) => {
  logger.error('未捕获异常，进程即将退出', err);
  process.exit(1);
});

module.exports = server;
