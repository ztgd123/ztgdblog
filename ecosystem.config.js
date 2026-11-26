'use strict';

/**
 * PM2 进程配置（宝塔 Node 项目直接引用本文件）。
 *
 * 关键：instances 必须为 1、exec_mode 必须为 fork。
 * 限流器的 Layer A 是进程内 Map，多实例会导致各进程各自计数、防刷被绕过；
 * Layer B 的 visit_record 唯一键只能兜住"点赞永久唯一"，兜不住"30 分钟浏览量去重"。
 * 因此单实例是架构约束，不是性能妥协。将来要多实例必须先把 Layer A 换成 DB/Redis。
 */
module.exports = {
  apps: [
    {
      name: 'ztgd-atelier-blog',
      script: './server.js',
      cwd: __dirname,
      instances: 1,
      exec_mode: 'fork',
      env: {
        NODE_ENV: 'production',
        // 进程时区（仅影响日志与本地 Date 计算；业务时间由 timezone.js 显式换算，不依赖它）
        TZ: 'Asia/Shanghai'
      },
      env_production: {
        NODE_ENV: 'production',
        TZ: 'Asia/Shanghai'
      },
      error_file: './logs/pm2-error.log',
      out_file: './logs/pm2-out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      // 代码改动后靠人工 pm2 reload，不开 watch，避免编辑时反复重启清空限流 Map
      watch: false,
      max_restarts: 10,
      min_uptime: '10s',
      restart_delay: 1000,
      kill_timeout: 5000
    }
  ]
};
