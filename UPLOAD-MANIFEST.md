# atblog 上传包清单（atblog-deploy.zip）

生成日期：2026-11-18
用途：上传到宝塔服务器 `/www/wwwroot/<域名>/atblog/` 解压即可，配合 `docs/BAOTA-DEPLOY.md` 使用。

## 包内文件（12 个顶层项 / 81 个文件）

| 顶层项 | 说明 |
| --- | --- |
| `index.html` | SPA 外壳，所有非 API 的 GET 都返回它 |
| `server.js` | 唯一进程入口 |
| `package.json` / `package-lock.json` | 8 个生产依赖精确锁版本；lockfile v2，Node 16.9 的 npm 7 可读 |
| `.npmrc` | 未开 engine-strict，版本兼容由验收脚本把关 |
| `.env.example` | 环境变量样例，上传后在面板复制为 `.env` 并填真实值 |
| `ecosystem.config.js` | PM2 配置，`instances: 1`（不可改多实例） |
| `server/` | Express 后端：路由/服务/中间件/种子脚本 |
| `assets/` | 前端 CSS（6）+ JS（30，含 views/components） |
| `sql/` | `schema.sql`（已修复 TEXT 默认值，8.4 可执行）+ `seed.sql` |
| `scripts/` | `verify-node16.js` 验收门 |
| `uploads/` | 仅含 `.gitkeep` 占位，运行期由应用写入图片 |

## 已排除（故意不传）

| 项 | 原因 |
| --- | --- |
| `.env` | 含本机真实密钥，且服务器需按生产值重填（NODE_ENV=production、COOKIE_SECURE=true、域名等） |
| `node_modules/` | 在服务器上用 Node 16.9 跑 `npm ci` 按 lockfile 安装 |
| `.git/` | 版本历史与本地工作区无关 |
| `.workbuddy-ai/` | AI 工作区元数据 |
| `docs/` | 设计与测试资产（PRD/架构/QA 报告/截图/e2e 脚本），开发用，不进生产 |
| `DESIGN_SPEC.md`、`design-preview.html` | 设计稿，不进生产 |
| `uploads/images/*.png` | QA 上传测试残留（70 字节占位图） |

## 上传后最少步骤（详见 BAOTA-DEPLOY.md）

1. 解压到站点根目录
2. 软件商店切 Node 16.9.0，终端 `npm ci`
3. 建库 `ztgd_atelier_blog`，字符集 `utf8mb4`；导入 `sql/schema.sql`、`sql/seed.sql`
4. `.env.example` → `.env`，填 DB 账号、生成两个不同的随机密钥，`NODE_ENV=production`、`COOKIE_SECURE=true`、`TRUST_PROXY=1`、`SITE_URL=https://<域名>`
5. `node server/scripts/seed-admin.js --username admin --password '<强密码>'`
6. Node 项目用 `ecosystem.config.js` 启动（PM2 实例数 1）
7. 网站反代到 `127.0.0.1:<PORT>`，申请 SSL 并强制 HTTPS
8. 终端 `npm run verify:full`，期望 `PASS=9 SKIP=0 FAIL=0`
