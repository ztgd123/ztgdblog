# 部署与运维手册（DEPLOY）

适用：宝塔面板 + **Node.js 16.9.0** + **MySQL 8.4.4**。单机单实例（`ecosystem.config.js` 固定 `instances:1`）。

本文档覆盖：环境准备 → 建库 → 启动 → 后台使用 → 初始内容准备与旧链接兼容 → 验收门 → 备份恢复 → 故障排查。

---

## 0. 目录与产物

```text
atblog/
├─ index.html                 SPA 外壳（所有非 API 的 GET 都返回它）
├─ server.js                  唯一进程入口
├─ server/                    Express 分层
│  ├─ app.js                  中间件顺序、静态、路由挂载、SPA fallback
│  ├─ routes/                 公共只读 API + auth + admin
│  ├─ services/               article/note/comment/archive/meta
│  ├─ middleware/             cacheHeaders / legacy(旧链 301)
│  └─ scripts/seed-admin.js   创建管理员
├─ assets/
│  ├─ css/                    tokens/base/layout/components/motion + admin(按需)
│  └─ js/                     main.js(前台) / admin.js(后台) / views/ / components/
├─ sql/                       schema.sql + seed.sql
├─ uploads/                   运行期生成，需写权限（gitignore）
├─ scripts/verify-node16.js   交付验收门
└─ docs/                      PRD / ARCHITECTURE / DEPLOY
```

生产依赖恰好 8 个，全部精确锁版本（无 `^`/`~`）；无 MUI / Ant Design / Tailwind / 图标库 / 构建工具。

> **后台是独立的引导入口**：`main.js` 在 `/admin*` 路径上直接 `import('./admin.js')`，不初始化任何前台常驻栏组件，也顺带按需注入 `admin.css`。前台访客不会下载任何后台代码或样式。

---

## 1. 安装 Node 16.9.0（生产机）

宝塔「Node 项目」默认 Node 版本可能高于 16.9，必须显式切到 16.9：

```bash
# 方案 A：nvm（推荐）
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.7/install.sh | bash
source ~/.bashrc
nvm install 16.9.0
nvm use 16.9.0
node -v    # 必须输出 v16.9.0
npm -v     # 通常是 7.x / 8.x
```

```bash
# 方案 B：Docker（无需污染宿主环境）
docker run --rm -it -v "/$(pwd)":/app -w /app node:16.9.0 bash
# Windows Git Bash 若挂载路径异常，改用 Windows 风格：
# docker run --rm -it -v "//a/002Git/atblog":/app -w /app node:16.9.0 bash
```

> `.npmrc` **没有**开启 `engine-strict`，这是刻意的：传递依赖偶尔会声明比 16.9 更高的 `engines.node`（本项目曾踩到 `lru-cache@8` 要求 `>=16.14`，`engine-strict=true` 会让 `npm ci` 在部署第一步就 `EBADENGINE` 硬失败，且报错信息指向一个你根本没直接依赖过的包）。
> 现在把这道关交给 `scripts/verify-node16.js` 第 3 项：它以 **16.9.0 为基准**做真实的区间比较（解析 `>=X.Y.Z` / `^X.Y` / `||` 多区间），不满足就 FAIL 并打印「包名@版本 + engines 原文」。比 engine-strict 更严格也更好读——它不阻断安装，但阻断交付。

---

## 2. 安装依赖

```bash
cd /www/wwwroot/ztgdblog.icu/atblog
npm ci
```

- `package-lock.json` 为 `lockfileVersion: 2`，Node 16.9 自带 npm 7 可直接读取。
- 本机 Node 22 开发时也用 `npm ci`，它会严格按 lockfile 安装，不会重写版本。
- 若 `npm ci` 报 lockfile 与 package.json 不同步，说明有人改过依赖，先 `npm install --package-lock-only` 重新生成再提交。
- `mysql2` 钉在 **3.11.5**：从 3.11.2 起它不再依赖 `lru-cache`（后者要求 `>=16.14`，是 Node 16.9 装不上依赖的根因）。升级前请确认 `npm run verify` 第 3 项仍 PASS。

---

## 3. MySQL 8.4.4 初始化

```bash
mysql -u root -p < sql/schema.sql
mysql -u root -p < sql/seed.sql
```

`schema.sql` 建库 `ztgd_atelier_blog`，含 10 张表（9 实体 + `article_tag` 关联表），统一 `utf8mb4 / utf8mb4_0900_ai_ci`。

> 中文 slug 能存能查的前提就是 `utf8mb4`。若用 `utf8`（3 字节），`/2021/03/05/好久不见` 会在入库阶段直接截断。

`seed.sql` 幂等（全部 `INSERT IGNORE`），重复执行不覆盖后台已改的配置；友链刻意不做占位，避免每次 seed 产生副本。

### 3.1 创建专用账号（推荐）

```sql
CREATE USER 'ztgd_blog'@'localhost'
  IDENTIFIED WITH caching_sha2_password BY '请替换为强密码';
GRANT SELECT, INSERT, UPDATE, DELETE ON ztgd_atelier_blog.* TO 'ztgd_blog'@'localhost';
FLUSH PRIVILEGES;
```

mysql2 在纯 JS 中实现 `caching_sha2_password` 认证交换，宝塔无需编译原生模块。验收脚本会真实连一次库验证该认证方式。

---

## 4. 配置环境变量

```bash
cp .env.example .env
vim .env
```

| 变量 | 说明 |
| --- | --- |
| `DB_HOST` / `DB_PORT` / `DB_USER` / `DB_PASSWORD` / `DB_NAME` | 与上一步账号一致 |
| `JWT_SECRET` | `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` 生成 |
| `IP_PEPPER` | 换另一串随机值；DB 只存 `sha256(ip+pepper)` 前 32 位，不存明文 IP |
| `PORT` | 如 `3000` |
| `TRUST_PROXY` | 宝塔 Nginx 反代填 `1`；直连填 `0` |
| `COOKIE_SECURE` | 全站 HTTPS 填 `true`；本地/纯 HTTP 填 `false`，否则浏览器不回传 Cookie |
| `UPLOAD_DIR` | 建议保持 `uploads`，并确保 Node 进程用户可写 |
| `SITE_URL` | RSS 生成绝对链接用，如 `https://ztgdblog.icu` |

生产环境缺 `JWT_SECRET` 或 `IP_PEPPER` 会**直接启动失败**（刻意为之，避免落默认值）。

### 4.1 创建管理员

```bash
# 交互式
npm run seed

# 非交互（CI / 宝塔终端）
node server/scripts/seed-admin.js --username admin --password '强密码'
```

重复执行会重置该账号密码，并把 `last_login_at` 清空。密码用 `bcryptjs`（纯 JS）哈希，成本因子 10。

---

## 5. 启动

### 5.1 PM2（生产推荐）

宝塔 Node 项目可直接选 `ecosystem.config.js`，或手工：

```bash
pm2 start ecosystem.config.js --env production
pm2 logs ztgd-atelier-blog
pm2 save && pm2 startup   # 开机自启
```

**不要改成 `cluster` / 多实例。** 限流器的 Layer A 是进程内 Map，多实例会让各进程独立计数导致防刷失效；DB 唯一键只能兜住"点赞永久唯一"，兜不住"30 分钟浏览量去重"。同理，登录失败计数（5 次 / 10 分钟）也是进程内的。

### 5.2 前台直跑（开发）

```bash
npm start
```

### 5.3 Nginx 反代要点

```nginx
location / {
  proxy_pass http://127.0.0.1:3000;
  proxy_set_header Host $host;
  proxy_set_header X-Real-IP $remote_addr;
  # 关键：XFF 第一跳才是真实客户端，ipHash 只取最左侧
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
}
# 上传目录也可交给 Nginx 直出，减轻 Node 压力
location /uploads/ { alias /www/wwwroot/ztgdblog.icu/atblog/uploads/; expires 30d; }
```

---

## 6. 后台使用手册

入口：`https://<域名>/admin` → 自动跳 `/admin/login`。未登录访问任何 `/api/admin/*` 一律 `401 / code=40100`。

左侧固定 9 项菜单，后台不显示前台的头像常驻栏、顶栏导航与页脚：

| # | 菜单 | 路径 | 说明 |
| --- | --- | --- | --- |
| 01 | 仪表盘 | `/admin` | 文章/说说/待审评论/累计阅读 4 张统计卡 + 最近文章 |
| 02 | 写文章 | `/admin/posts/new` | Markdown 工具栏 + 预览 + 发布设置 |
| 03 | 文章管理 | `/admin/posts` | 按状态筛选、分页、编辑、删除 |
| 04 | 说说管理 | `/admin/notes` | 新建/编辑/删除，支持图片地址与标签 |
| 05 | 评论管理 | `/admin/comments` | 待审核优先排序，通过 / 撤下 / 垃圾 / 删除 |
| 06 | 分类标签 | `/admin/taxonomy` | 两栏增删改，带已发布文章计数 |
| 07 | 友链管理 | `/admin/links` | 增删改，`http(s)` 强制校验 |
| 08 | 站点设置 | `/admin/settings` | 18 项 config，JSON 字段保存前本地校验 |
| 09 | 媒体与备份 | `/admin/media` | 图片上传 + 媒体库 + 一键下载 JSON 备份 |

### 6.1 写文章的落库规则

保存时服务端一次完成：

1. `markdown.render(contentMd)` → `content_html`（sanitize 白名单）+ `toc_json`（只收 h2/h3）；
   - 编辑器里按回车的单个换行会渲染成 `<br>`（marked `breaks: true`，与 textarea 输入一致），代码块内换行原样保留；
2. `metaService.compute` → `word_count`（中文按字、英文按词）+ `reading_minutes = ceil(字数/300)`；
3. `slug` 留空时取标题（中文原样保留），`url_key = YYYY/MM/DD/slug`，冲突自动 `-2`、`-3`；
4. 摘要留空时取正文纯文本前 120 字；
5. 标签全量替换（先清空 `article_tag` 再写入），编辑器里删掉的标签会真的消失。

> **发布时间按北京时间录入**，输入框已标注 `（北京时间）`；保存时前端会减 8 小时转成带 `Z` 的 UTC ISO 再提交，DB 里存的仍是 UTC。
> URL 的年月日仍按 UTC 计算（`slug.dateParts` 用 `getUTC*`），所以晚 8 点之后发布的文章，地址上的日期可能比输入框里显示的早一天——这是设计，不是 bug。
> 全站「给人看的时间」统一按北京时间展示，换算只走 `assets/js/timezone.js` 这一份 UMD 实现（固定 +8 算术，不依赖服务器 tzdata）。

编辑器预览调 `POST /api/admin/preview`，由服务端用同一套 marked + sanitize 渲染——浏览器端不重复实现 Markdown，预览与落库 HTML 必然一致。`Ctrl/Cmd + S` 存草稿。

### 6.2 评论审核

前台提交一律 `pending`。后台点「通过」时，服务端在同一次请求里重算该目标的已审核评论数并写回 `article.comment_count` / `note.comment_count`，前台卡片计数立即 +1。

---

## 7. 初始内容准备与旧链接兼容

### 7.1 初始内容准备

文章**不在数据库里灌，全部通过后台「写文章」逐篇录入**。首次部署只需三步：

```bash
node server/scripts/seed-admin.js --username admin --password '强密码'   # ① 建管理员
pm2 start ecosystem.config.js --env production                          # ② 启动
# ③ 浏览器打开 https://<域名>/admin ，登录后开始写
```

录入时正文写 Markdown，保存即由服务端算出 `content_html` / `toc_json` / `word_count` / `reading_minutes` 并落库，前台立刻可见。分类、标签、封面、摘要都可以先留空（分类留空 = 未分类，摘要留空 = 自动取正文前 120 字），细节以后再补。

> 编辑区有本地草稿暂存：每 5 秒 / 失焦 / 关标签页前各存一份到浏览器 localStorage。误刷新后重新进编辑页会提示「恢复上次未保存内容」。这只是浏览器本地兜底，**换设备或换浏览器拿不到**，重要内容请及时保存。

### 7.2 旧链接兼容（保留，与录入方式无关）

重新录入不等于老读者该吃 404，下面这些规则全部生效：

| 旧地址形态 | 处理 |
| --- | --- |
| `/2021/03/05/好久不见` | 与详情路由同构，中文 slug 以 UTF-8 原文存 `article.slug`，`url_key` 存规范路径 → **直接 200** |
| 尾斜杠 / 重复斜杠 / 双重编码 / `%2F` | `slug.needs301()` 一次跳到最终形态，只跳一次 |
| `/shuoshuo` | 301 → `/notes` |
| `/posts` | 301 → `/articles` |
| `/categories` | 301 → `/articles`（前端没有裸 `/category` 列表页，跳过去只会得到 404 视图） |
| `/feed/`、`/category/<slug>/feed` | 301 → `/rss.xml` |
| `/?p=<id>` | 301 → `/articles`（见下方说明） |

映射表存在 `config.legacy_redirects`（JSON），后台「站点设置」可直接改，进程内缓存 5 分钟。

> 已经跑过 `seed.sql` 的库不会自动更新这一行（`INSERT IGNORE` 不覆盖已有值）。若你的库是早期版本建的，请执行：
> `UPDATE config SET value = REPLACE(value, '"/categories":"/category"', '"/categories":"/articles"') WHERE cfg_key = 'legacy_redirects';`
> 否则 `/categories` 仍会跳到前端并不存在的 `/category`（表现为 404 视图却返回 200）。

`/?p=<id>` 是 WordPress 的数字永久链接。早期设计想按 `article.source='wordpress' AND source_id=<id>` 反查出真实文章再精确 301，但本期不做导入器、文章全部在后台逐篇录入，`source` / `source_id` 两列已从表结构删除，也就没有可靠的 id → 文章映射来源了。用 `article.id` 顶替会跳到**另一篇**文章，比 404 更糟，所以保留 301 行为、只把目标降级为文章列表：老访客点旧链仍能落到站内。`legacy_redirects` 的 key 是路径（不含查询串），因此表达不了 `?p=` 这种查询式旧链；真要做精确映射需要改代码，个人站不建议为此保留一张映射表。

### 7.3 上线后自查

1. 打开 3 篇老文章，确认中文 URL 直接 200、正文排版与 TOC 正常；
2. 访问 `/shuoshuo` 与 `/feed/`，确认 301 到 `/notes` 与 `/rss.xml`；
3. 给任意文章地址补一个尾斜杠，确认 301 去掉尾斜杠；
4. 后台保存一篇文章后，前台列表与详情页字数/阅读时长/目录是否与编辑器里一致。

---

## 8. 验收门（verify-node16.js）

```bash
npm run verify          # 开发期：静态检查全判；环境项未就绪只标 SKIP
npm run verify:full     # 交付期：Node 版本 / DB 认证 / 健康冒烟 / 后台鉴权全部硬断言
```

八项检查：

| # | 检查 | `--full` 下 |
| --- | --- | --- |
| 1 | 扫描 `server.js`、`server/**`、`scripts/**`，禁用 Node 18+ API（全局 `fetch`、`structuredClone`、`AbortSignal.timeout`、`crypto.randomUUID`、`Array.prototype.at`、`Object.hasOwn`、`node:test`、`findLast`、CJS 顶层 await） | 始终硬断言 |
| 2 | 全量语法：服务端 CJS 走 `node --check`，前端 `assets/js/**` 走 `node --input-type=module --check`（ESM 双模式，避免漏检 import/export 文件的语法错误） | 始终硬断言 |
| 3 | 遍历 `node_modules`，以 **16.9.0 为基准**做真区间比较，揪出不接受 16.9 的 `engines.node`（不只是拦 18+） | 始终硬断言 |
| 4 | 打印 `process.version`，断言 `16.9.x` | 硬断言 |
| 5 | 用 `.env` 账号连 MySQL 8.4.4，`SELECT 1` + `CURRENT_USER()` 验证 `caching_sha2_password` | 硬断言 |
| 6 | 请求 `/api/health`，校验 HTTP 200 + `code=0` + 我方 payload 特征 | 硬断言 |
| 7 | 核对 40 个前台/后台产物是否齐全 | 硬断言 |
| 8 | 后台鉴权探针：`/api/admin/stats` 未登录必须 401/40100；`/api/auth/me` 必须 200 + `user:null` | 硬断言 |

> 第 2 项是补上的盲区：前端是原生 ESM，用 `node --check` 会因为 `import` 直接报错而跳过，必须用 `--input-type=module --check` 才能真正解析。曾因此漏掉 `editor.js` 一个未闭合字符串。
>
> 第 6 项特意校验 payload 形状（`data.ok === true && data.version && data.node`）：同端口上别的服务也可能返回 `{code:0}`，只看 code 会造成假阳性。

### 8.1 交付机完整执行序列

```bash
# ① Node 16.9.0
nvm install 16.9.0 && nvm use 16.9.0 && node -v   # 必须 v16.9.0

# ② 依赖（严格按 lockfile，不重写版本）
cd /www/wwwroot/ztgdblog.icu/atblog
npm ci

# ③ MySQL 8.4.4 建库建表 + 种子
mysql -u root -p < sql/schema.sql
mysql -u root -p < sql/seed.sql
mysql -u root -p -e "SELECT COUNT(*) FROM ztgd_atelier_blog.article;"   # 表已就绪

# ④ 环境变量（生产必须填 JWT_SECRET / IP_PEPPER，否则启动即失败）
cp .env.example .env && vim .env

# ⑤ 管理员
node server/scripts/seed-admin.js --username admin --password '强密码'

# ⑥ 启动并跑硬断言（服务必须在跑，第 5/7 项要探活）
pm2 start ecosystem.config.js --env production
sleep 3
npm run verify:full
# 期望：PASS=7 SKIP=0 FAIL=0 → 验收通过
```

无 16.9 本机时的等效做法：

```bash
# 方案 A：nvm 全流程
nvm install 16.9.0 && nvm use 16.9.0 && npm ci && npm start &
sleep 3 && npm run verify:full

# 方案 B：容器里跑验收（挂载宿主目录，DB 用 127.0.0.1 需改 DB_HOST=host.docker.internal）
docker run --rm -v "/$(pwd)":/app -w /app node:16.9.0 \
  sh -c "npm ci && node scripts/verify-node16.js --full"

# 方案 C：临时数据库（镜像默认就是 caching_sha2_password）
docker run --rm -d --name atblog-mysql -p 3306:3306 \
  -e MYSQL_ROOT_PASSWORD=root -e MYSQL_DATABASE=ztgd_atelier_blog mysql:8.4.4
docker exec -i atblog-mysql mysql -uroot -proot < sql/schema.sql
docker exec -i atblog-mysql mysql -uroot -proot < sql/seed.sql
```

单独跑某一项时可加 `--skip-db` / `--skip-health` 跳过对应环境检查（第 7 项跟随 `--skip-health`）。

---

## 9. 安全与限流速查

| 项 | 实现 |
| --- | --- |
| SQL 注入 | 全部经 mysql2 `?` 占位符；表名只由白名单映射，绝不拼用户输入 |
| XSS | 所有用户提交的 HTML（评论）出站前经 `sanitize-html`；仅 `http/https/mailto` 协议，禁协议相对 URL |
| 上传 | 扩展名 + 魔数双白名单（jpg/png/webp/gif），≤5MB，`randomBytes(16)` 重命名，不保留原文件名 |
| 鉴权 | JWT 7 天，存 `HttpOnly; SameSite=Lax; Path=/` Cookie；HTTPS 下加 `Secure`；后台整表前置 `requireAuth` |
| 登录防爆破 | 同 IP 5 次失败锁 10 分钟；账号不存在也跑一次 bcrypt，拉平响应时间 |
| 浏览量 | 同 IP 同目标 30 分钟只计一次（进程内 Map 快路径） |
| 点赞 | 同 IP 永久唯一（`visit_record.uk_dedupe` 唯一键兜底） |
| 评论 | 同 IP 30 秒一条；提交落 `pending`，后台审核后前台可见 |
| 数据清理 | 启动及每 24h 分批删除 30 天前的 `visit_record`（每批 ≤1000 行） |
| 日志 | PM2 `logs/pm2-{out,error}.log`；4xx 只记一行，5xx 记完整堆栈 |

---

## 10. 备份与恢复

### 10.1 应用内导出（JSON）

后台「媒体与备份」→「下载数据备份」，导出 `article / category / tag / article_tag / note / comment / link / config` 八张表。

**刻意不导出 `admin_user`**：里面是 bcrypt 哈希，备份文件一旦外流等于把离线爆破素材送人。管理员账号请用 `seed-admin.js` 在目标机重建。

### 10.2 整库备份（宝塔计划任务）

```bash
mysqldump -u ztgd_blog -p --single-transaction --default-character-set=utf8mb4 \
  ztgd_atelier_blog > /www/backup/atblog-$(date +%F).sql
tar czf /www/backup/atblog-uploads-$(date +%F).tar.gz -C /www/wwwroot/ztgdblog.icu/atblog uploads
```

恢复：

```bash
mysql -u ztgd_blog -p ztgd_atelier_blog < /www/backup/atblog-2026-11-18.sql
tar xzf /www/backup/atblog-uploads-2026-11-18.tar.gz -C /www/wwwroot/ztgdblog.icu/atblog
pm2 restart ztgd-atelier-blog
```

---

## 11. 常见故障

| 现象 | 排查 |
| --- | --- |
| `npm ci` 报 engine 不匹配 | 说明有人引入了 18+ 依赖；查 `package.json` 是否被加了 `^`/`~` |
| 启动报「生产环境必须设置 JWT_SECRET」 | `.env` 未配或 `NODE_ENV=production` 下变量没加载；确认从项目根目录启动 |
| 登录后刷新就掉登录 | HTTPS 站点却设了 `COOKIE_SECURE=false`，或反代未传 `X-Forwarded-Proto` |
| 登录报「账号或密码不正确」但密码没错 | 确认 `admin_user` 里是该库的账号；`npm run seed` 可重置密码 |
| 登录报「登录尝试过于频繁」 | 同 IP 5 次失败会锁 10 分钟；重启进程可立即清零 |
| 后台一直跳回登录页 | `/api/auth/me` 被反代缓存了；确认 `Cache-Control: no-store` 没被 Nginx 覆盖 |
| 后台样式全丢 | `assets/css/admin.css` 404；确认 `assets/` 目录完整且 Nginx 未拦截 `/assets` |
| 保存文章报「内容已存在」 | `url_key` 撞车；换标题或手填 slug（同一时间同 slug 才会冲突） |
| 阅读量不增长 | 同 IP 30 分钟内已计过；或 DB 不可写（看 pm2-error.log） |
| 中文 URL 404 | MySQL 库/表字符集不是 `utf8mb4`；重跑 `schema.sql` 并检查 `SHOW CREATE TABLE article` |
| 写文章误刷新丢了内容 | 重新进编辑页看是否有「恢复上次未保存内容」；跨设备/跨浏览器无本地草稿，需重写 |
| 静态资源 404 | 见验收脚本第 6 项清单，缺哪个补哪个 |
