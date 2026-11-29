'use strict';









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
        
        TZ: 'Asia/Shanghai'
      },
      env_production: {
        NODE_ENV: 'production',
        TZ: 'Asia/Shanghai'
      },
      error_file: './logs/pm2-error.log',
      out_file: './logs/pm2-out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      
      watch: false,
      max_restarts: 10,
      min_uptime: '10s',
      restart_delay: 1000,
      kill_timeout: 5000
    }
  ]
};
