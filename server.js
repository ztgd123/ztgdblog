'use strict';

/**
 * 唯一进程入口。
 * 顺序很重要：dotenv 必须先于 config/app 加载，否则 config 在模块求值阶段
 * 读到的全是 undefined，端口/密钥会静默落到默认值。
 */
require('dotenv').config();

/**
 * 进程时区兜底。
 * 注意：这不是业务时间口径——业务时间一律走 assets/js/timezone.js 的显式 +8 换算，
 * 不依赖进程 TZ（服务器时区由宝塔/容器决定，不可控）。这里只影响日志时间戳、
 * 以及将来万一出现的「本地 Date」类计算，默认对齐博客读者所在的北京时间。
 * 必须放在 require('./server/config') 之前：config 在模块求值阶段就可能读环境。
 * 用 || 而不是直接赋值：运维在 PM2 或系统里显式设了 TZ 时应当尊重那个值。
 */
process.env.TZ = process.env.TZ || 'Asia/Shanghai';

const config = require('./server/config');
const logger = require('./server/logger');
const app = require('./server/app');
const db = require('./server/db');
const ratelimit = require('./server/ratelimit');

const server = app.listen(config.port, () => {
  logger.info(`服务已启动: http://0.0.0.0:${config.port} (${config.env}, Node ${process.version})`);
  // 启动即做一次 visit_record 清理；失败只告警，绝不因为清理失败拖垮站点启动
  ratelimit.startJanitor();
});

server.on('error', (err) => {
  logger.error('监听失败', err);
  process.exitCode = 1;
});

/** 优雅退出：先停 janitor 定时器，再排空连接池，最后关 server */
async function shutdown(signal) {
  logger.info(`收到 ${signal}，开始优雅退出`);
  ratelimit.stopJanitor();
  server.close(() => logger.info('HTTP 服务已关闭'));
  try {
    await db.pool.end();
    logger.info('数据库连接池已关闭');
  } catch (err) {
    logger.warn('关闭连接池时出错', err);
  }
  // 给 server.close 已接受的请求一点收尾时间，PM2 的 kill_timeout 给了 5s 余量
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
