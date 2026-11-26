# QA 测试报告 · ZTGD 的小窝

> 测试人：严过关（Yan）· QA 工程师
> 首轮测试时间：2026-11-18 16:24–16:57（本地时间）
> **增量复测时间：2026-11-18 20:22–20:37（本机装 MySQL + Chrome 真实验证；20:35 P0 修复后再次复测，见 §9）**
> 被测版本：`A:/002Git/atblog`（工作区快照，未提交 git）
> 复测：共六轮 —— 首轮（16:24）、第二轮复核（16:32）、第三轮 P0 修复后复测（16:44）、第四轮验收门加严收口（16:57，见 §7.5）、第五轮真库+浏览器增量验证（20:22–20:33，见 §9）、**第六轮 P0-A 修复后正式 schema 复测（20:35–20:37，见 §9.8）**
> 结论：**可交付** — 原 3 个 P0 + 1 个 P2、以及第五轮真库验证新暴露的 P0-A（`schema.sql:78/79` TEXT 默认值）**均已修复并实测通过**。原 4 个环境 SKIP 全部转为真实验证过的 PASS；全报告 57 项现为 PASS 57 / FAIL 0 / SKIP 0。无阻断性缺陷。

---

## 1. 测试环境与限制

### 1.1 环境

| 项目 | 实际情况 |
| --- | --- |
| 操作系统 | Windows（Git Bash / MSYS2） |
| Node（开发机默认） | v22.22.2 |
| **Node（验收目标，实测安装）** | **v16.9.0**（`D:/software/dev/nvm/v16.9.0/node.exe`，nvm 1.2.2 真实安装） |
| npm（16.9 自带） | 7.21.1 |
| 服务端口 | **3210**（3000 被 WorkBuddy 自身预览服务 `local-preview/start.js` PID 36940 占用，非本项目，未 kill） |
| 安装方式 | 项目副本 `A:/002Git/atblog-qa-tmp`（排除 `node_modules`/`.git`），避免污染开发目录 |
| **MySQL（第五轮真装）** | **8.4.4**（官方 zip 免安装，`D:/mysql-8.4.4-winx64`，非管理员方式；`SELECT VERSION()`=8.4.4，认证 `caching_sha2_password`） |
| **浏览器（第五轮实测）** | **Google Chrome**（`C:\Program Files\Google\Chrome\Application\chrome.exe`，headless=new 模式，零依赖） |

### 1.2 已知限制

1. ~~无 MySQL / 无浏览器~~ → **第五轮已全部消除**：本机真实安装 MySQL 8.4.4 + 用系统 Chrome headless，4 个原环境 SKIP 已转为真实验证过的 PASS（见 §9）。
2. 需求已变更：**导入器取消**，未测试导入功能，也不因它缺失判 bug。
3. 动效「观感」仍建议人工点验：headless 只能验证类名契约、静态状态与 reduced-motion 降级，无法录制/评判动画流畅度与美感（详见 §9.5）。

---

## 2. 用例表

图例：PASS = 通过；FAIL = 失败（详见 §4）；SKIP = 受环境限制未验证。

### 2.1 Node 16.9.0 真实运行（最高优先级 · 验收门）

| 编号 | 项目 | 命令 / 方法 | 期望 | 实际 | 结果 |
| --- | --- | --- | --- | --- | --- |
| N01 | 安装真实 16.9.0 | `nvm.exe install 16.9.0` | 安装成功 | `Installation complete`；`node.exe --version` → `v16.9.0` | PASS |
| N02 | 锁文件可安装 | `node16.9 npm-cli.js ci` / `npm.cmd ci` | 安装成功、无 engine 错 | **`added 115 packages`，exit 0**；`mysql2` 已升 3.11.5，`lru-cache` 不在树中；`.npmrc` 已移除 `engine-strict` | PASS（第三轮修复后） |
| N02b | 依赖变更回归（mysql2 3.11.5 在 16.9 可用） | 16.9 下逐项调用 mysql2 API | `require`/`createPool`/`query`/`execute`/`getConnection`/`beginTransaction` 均可用，构造不抛 | 14/14 项 PASS：`createPool` 构造未抛；无库时 `query`/`getConnection` 正确 reject `ECONNREFUSED` 而非同步抛；`escape`/`format` 可用；`lru-cache` 确认不在依赖树（全树 115 包，无一个 engines 下限 > 16.9.0） | PASS |
| N03 | 交付机真实路径复跑 | `PATH` 指向 16.9 后 `npm.cmd ci` | 成功 | `added 115 packages in 2s`，exit 0 | PASS |
| N04 | 交付验收脚本 | `PORT=3210 node scripts/verify-node16.js --full` | FAIL=0 | **PASS=9 SKIP=0 FAIL=0**：全 9 项硬断言真 PASS，其中第 5 项 MySQL 真连库（8.4.4 / caching_sha2_password，账号 ztgd_blog@127.0.0.1）、第 6 项 health、第 8 项鉴权探针均真 PASS（第五轮，见 §9.3） | PASS（第五轮真库） |
| N05 | 服务端语法 | `node --check` × 36 个 `server/**.js` + `server.js` | 全部通过 | 全部通过 | PASS |
| N06 | 16.9 下启动服务 | `PORT=3100 node server.js` | 正常监听 | `服务已启动: http://0.0.0.0:3100 (development, Node v16.9.0)` | PASS |
| N07 | 健康检查回显版本 | `curl /api/health` | `node` 字段 = v16.9.0 | `{"code":0,"data":{"ok":true,"version":"1.0.0","node":"v16.9.0"}}` | PASS |
| N08 | 关键依赖运行时可加载 | 16.9 下 `require('mysql2/promise')`、`require('lru-cache')` | 可加载可用 | 均加载成功，lru-cache `set/get` 正常 | PASS |
| N09 | 生产模式缺密钥硬失败 | `NODE_ENV=production node server.js` | 抛错退出 | `Error: 生产环境必须设置 JWT_SECRET`（config.js:44） | PASS |

### 2.2 服务与路由（全部在 Node 16.9.0 下实测）

| 编号 | 项目 | 方法 | 期望 | 实际 | 结果 |
| --- | --- | --- | --- | --- | --- |
| R01 | 健康检查 | `GET /api/health` | 200 JSON | 200 `application/json` | PASS |
| R02 | 前台 CSS 6 个 | curl tokens/base/layout/components/motion/admin.css | 全部 200 | 6/6 = 200 | PASS |
| R03 | 前台 + 后台 JS 30 个 | curl `assets/js/**`（含 views、components、admin/*） | 全部 200、无 404 | 30/30 = 200 | PASS |
| R04 | SPA 路由返回 HTML | `/`、`/articles`、`/archive`、`/notes`、`/about`、`/links`、`/search`、`/admin`、`/admin/login`、`/admin/posts/new` | 全部 200 + text/html | 10/10 = 200 `text/html` | PASS |
| R05 | 未知路径 404 | `/this-does-not-exist-xyz`、`/foo/bar/baz` | 404 | 404 / 404 | PASS |
| R06 | 日期型不存在的文章 | `/2024/01/01/nonexistent-post` | 404 | 真库在线下 `legacy.routeExists` 真实查库判定为不存在 → HTTP 404（第五轮前为 SKIP，因无库时 fail-open 返回 200） | PASS（第五轮真库） |
| R07 | 旧链 301 | `/shuoshuo` | 301 → `/notes` | 301 → `/notes` | PASS |
| R08 | 旧链 301 | `/feed/` | 301 → `/rss.xml` | 301 → `/rss.xml` | PASS |
| R09 | 旧链 301 | `/posts` | 301 → `/articles` | 301 → `/articles` | PASS |
| R10 | 旧链 301 | `/categories` | 301 → `/category` | 301 → `/category` | PASS |
| R11 | 尾斜杠 / 重复斜杠规范 | `/articles/`、`/about/`、`//articles` | 301 到规范路径 | 均 301 到无斜杠形式 | PASS |
| R12 | 中文路径规范 | `/2024/01/01/中文标题/`、`/2024/01/01/%E4%B8%AD%E6%96%87/` | 301 到编码后的规范路径 | 301 → `/2024/01/01/%E4%B8%AD%E6%96%87%E6%A0%87%E9%A2%98` 等 | PASS |
| R13 | 后台鉴权（读） | `GET /api/admin/stats` 无 Cookie | 401 / code 40100 | 401 `{"code":40100,"message":"请先登录"}` | PASS |
| R14 | 未登录是正常态 | `GET /api/auth/me` 无 Cookie | 200 + `user:null` | 200 `{"code":0,"data":{"user":null}}` | PASS |
| R15 | 后台鉴权（写 + 敏感） | `POST /api/admin/articles`、`GET /api/admin/backup`、`GET /api/admin/media`、`POST /api/admin/upload/image` 无 Cookie | 全部 401 | 4/4 = 401 | PASS |
| R16 | 无 DB 时错误处理 | 12 个依赖库的 GET 接口 + `/rss.xml` | JSON 500/503，进程不崩 | 全部 `{"code":50000,...}` JSON；随后 `/api/health` 仍 200 | PASS |
| R17 | 输入校验 | 登录空参 / 超长密码 / 非法 JSON / 评论非法目标 / 浏览量非法参数 | 400 而非 500 | 5/5 = 400，文案明确 | PASS |
| R18 | 路由语义 | `GET /api/stats` | 404（仅 POST /view、/like） | 404 `接口不存在: GET /stats` | PASS |
| R19 | 深层路由静态资源可加载 | 直接访问深层路由时浏览器解析出的资源地址 | 200 | **修复后全绿**：`index.html` 6 处资源均为 `/assets/...` 绝对路径；`new URL('/assets/js/main.js','http://h/admin/posts/new')` 恒为 `/assets/js/main.js`；`/2024/01/01/x`、`/category/foo`、`/tag/bar`、`/admin/login`、`/admin/posts/new` 全部 200；`/assets/css/tokens.css`、`/assets/css/admin.css`、`/assets/js/main.js`、`/assets/js/views/admin/editor.js` 均 200 | PASS（第三轮修复后） |
| R20 | 缓存头 | `curl -I` | 静态协商缓存、API 不缓存、HTML no-cache | CSS/JS/图片 `no-cache` + ETag（每次验证，未变回 304、改版回 200）；API `no-store`；HTML `no-cache` | PASS |
| R21 | 旧 WP 数字链（变更后） | `GET /?p=123` | 301 → `/articles` | 301 → `/articles`，且**不再查库**（`legacy.js:121-123` 已删掉 source 反查） | PASS |

### 2.3 安全

| 编号 | 项目 | 方法 | 期望 | 实际 | 结果 |
| --- | --- | --- | --- | --- | --- |
| S01 | `eval(` | 全局 grep `server/` + `assets/js/` | 0 处 | 0 处 | PASS |
| S02 | 前端 `innerHTML` 转义 | 逐条核对 30 处 `innerHTML` 拼接点 | 用户数据必须过 `escapeHtml` | 文章卡片、说说、评论、标签云、搜索、TOC 标题、错误文案均已转义；评论正文走服务端 sanitize | PASS |
| S03 | SQL 注入 | grep 模板串 / `+` 拼接，逐一回溯来源 | 表名白名单、值全参数化 | `${table}` 仅来自 `TAXONOMY` 常量与 `tableOf()` 白名单；`${clause}` 由固定片段 + `?` 占位拼成；无用户输入进 SQL 结构 | PASS |
| S04 | 评论 XSS | 审 `commentService.create` | 入库前 sanitize | `markdown.sanitize(content.replace(/\n/g,'<br>'))`，`a` 标签 href 仅 http/https/mailto，`authorUrl` 仅 http(s) | PASS |
| S05 | 文章 Markdown XSS | 审 `server/markdown.js` | marked + sanitize-html 白名单 | 禁 script/iframe/style/form、禁 `on*`、`allowProtocolRelative:false`、外链强制 `rel=noopener` | PASS |
| S06 | 上传安全 | 审 `server/upload.js` | 白名单 + 大小 + 内容校验 | 扩展名白名单 + 魔数（jpg/png/gif/webp）+ 扩展名与真实格式一致性 + `limits.fileSize` + `randomBytes` 重命名 + `wx` 独占写 | PASS |
| S07 | 敏感文件不可下载 | `/.env`、`/package.json`、`/sql/schema.sql`、`/server/app.js`、`/docs/PRD.md`、`/.git/config`、`/ecosystem.config.js` 等 14 个 | 404 | 14/14 = 404（未暴露项目根） | PASS |
| S08 | 路径穿越 | `/assets/../.env`、`/assets/..%2f.env`、`/assets/%2e%2e/%2e%2e/.env`、`/uploads/../server/app.js` | 404 | 4/4 = 404 | PASS |
| S09 | 备份不含口令哈希 | 审 `GET /api/admin/backup` | 排除 `admin_user` | `BACKUP_TABLES` 白名单 8 表，无 `admin_user`，并回写 `excluded:['admin_user']` | PASS |
| S10 | 信息泄漏 | `curl -I /api/health` | 无 `X-Powered-By` | `app.disable('x-powered-by')` 生效 | PASS |

### 2.4 代码一致性（抽检）

| 编号 | 项目 | 方法 | 期望 | 实际 | 结果 |
| --- | --- | --- | --- | --- | --- |
| C01 | 前台视图注册 | 读 `assets/js/main.js` | 9 个前台视图 + 后台分流 | 注册 `/`、`/articles`、`/category/:slug`、`/tag/:slug`、`/YYYY/MM/DD/:slug`、`/archive`、`/notes`、`/about`、`/links`、`/search` + fallback；`/admin` 前缀动态 `import('./admin.js')` 分流 | PASS |
| C02 | import 路径可解析 | 脚本解析 30 个前端模块的全部相对 import | 0 个缺失 | 30 个文件、0 个解析失败 | PASS |
| C03 | 前端 ESM 语法 | `node --input-type=module --check` 逐文件 | 全部通过 | **30/30 通过**（`editor.js:353` 已修正为单引号）；服务端 36/36 亦通过 | PASS（第三轮修复后） |
| C04 | 硬编码色值 | grep `#hex` / `rgb(a)` 于 base/layout/components/motion/admin.css | tokens.css 之外为 0 | 5 个文件全为 0；`index.html` 与 JS 内联样式亦无 | PASS |
| C05 | 动效时长 / 曲线 | 对比 `tokens.css` 与 DESIGN_SPEC §5.3 | 一致 | M01 360 / M02 240 / M03 220 / M04 280 / M05 420 / M06 260 / M07 480 / M08-out 160 / M11 260 / M12 60 / M13 500 / M15 400 / M16 240 / M17 600 / M18 200+280，stagger 70/60/30ms、循环 6s/7s **全部一致**；`--ease-*` 四条曲线齐备 | PASS |
| C06 | schema 与 SQL 列名一致 | 解析 schema.sql 10 张表列名，交叉核对服务层 SQL 别名列引用 | 无错列 | 无真实错列（告警项均为 `FROM category c` 的别名误判） | PASS |
| C07 | schema.sql 真实执行 | 仓库**正式修复版** MySQL 8.4.4 执行 `sql/schema.sql` | 10 张表建成 | **PASS（第六轮）**：工程师修复 `schema.sql:79` 为 `content_html TEXT NOT NULL DEFAULT ('')` 后，正式脚本直接执行无 ERROR，10 表全建成（utf8mb4_0900_ai_ci）、seed 无 `Table doesn't exist`；`SHOW CREATE TABLE note` 显示 `content_html text NOT NULL DEFAULT (_utf8mb4'')`，实测不传该列得空串（len=0），表达式默认值语义正确（§9.8） | PASS（第六轮真库） |
| C08 | 登录 / 评论 / 文章 CRUD 真实链路 | 真库端到端脚本 `docs/qa-e2e.js`（47 断言） | 全链路通过 | **47/47 PASS**：真实 bcrypt 登录+Cookie、文章落库（中文 url_key/content_html/toc_json/字数/时长）、评论 pending→审核→可见→comment_count 回写、说说/分类/标签/友链/配置写接口、上传落盘+魔数校验、备份排除 admin_user、浏览去重/点赞唯一键。全打真实服务+直查真实 MySQL，无 mock（§9.4） | PASS（第五轮真库） |
| C09 | 视觉与 M01–M18 实际观感 | Chrome headless=new 截图 + DOM + 类名核对 | 与设计稿一致、动效契约生效 | **8 张截图 + DOM 实测通过**：首页/中文文章详情/说说/后台登录/编辑器/仪表盘/移动 390/平板 768 全部 CSS 生效不裸奔、真库数据渲染；DOM 实测 `<main class="view is-ready">` + is-entering/is-leaving 契约、M05/M06 菜单 is-open、reduced-motion 降级；控制台无 JS 错误。观感动画仍需人工点验（§9.5） | PASS（第五轮浏览器，观感除外） |
| C10 | `source` / `source_id` 已彻底删除 | grep `source_id`、`uk_source`、`source` 于 `sql/` + `server/` | 0 处代码引用 | 仅 `legacy.js:15-16` 两行**注释**说明历史沿革，无任何 SQL/字段引用 | PASS |
| C11 | `injectHeadingIds()` 已删除 | grep 全仓 | 0 处引用 | 0 处 | PASS |
| C12 | `admin.css` 类名改名已闭环 | grep `.file-hidden` / `.upload-actions` | 定义与使用成对 | CSS `admin.css:343-344` 有定义；`editor.js:342`、`manage.js:451-452` 有使用；旧名 `.import-file`/`.import-actions` 残留 0 | PASS |

---

### 2.5 验收门有效性（V01 · 证明验收门不是空转）

> 方法：在 `node_modules` 里伪造 `engines.node` 不合规的包、在源码里注入语法错，看 `scripts/verify-node16.js` 是否真的 FAIL。测完已全部还原并复跑基线确认回绿。

| 编号 | 注入内容 | 期望 | 实际 | 结果 |
| --- | --- | --- | --- | --- |
| V01a | 假包 `zz-qa-fake-a`，`engines.node = ">=16.14"` | FAIL 并打印该包 | 加严后：`[FAIL] 发现 1 个依赖要求高于 Node 16.9.0` + `zz-qa-fake-a@1.0.0: engines.node = ">=16.14" (最低 16.14.0)`，`exit=1`，`PASS=4 SKIP=3 FAIL=1 验收未通过` | PASS（第四轮修复后） |
| V01b | 假包 `zz-qa-fake-b`，`engines.node = ">=18.0.0"` | FAIL 并打印该包 | `[FAIL] 发现 1 个依赖要求 Node 18+`，打印包名与处置建议，`exit=1`，`PASS=7 FAIL=1 验收未通过` | PASS |
| V01c | `assets/js/views/notFound.js` 末尾追加 `+` | 第 2 项语法检查 FAIL | `[FAIL] 1 个文件语法错误: - assets\js\views\notFound.js [esm]`，`exit=1` | PASS |
| V01d | `server/response.js` 末尾追加 `+` | 第 2 项语法检查 FAIL（CJS 模式） | `[FAIL] 1 个文件语法错误: - server\response.js [cjs]`，`exit=1` | PASS |

**结论**：验收门对「依赖 engines 下限高于 16.9.0」和「双模式语法错误」**全部硬失败**（exit 1），不是空转 —— 四个注入用例（V01a–V01d）在第四轮加严后 4/4 符合预期，均能打印出具体包名/文件。详见 §7.5。

---

## 3. 汇总

| 结果 | 数量 |
| --- | --- |
| PASS | **57** |
| FAIL | **0** |
| SKIP | **0** |
| 合计 | 57 |

> 计数口径（全 57 项，第六轮最终）：首轮 53 PASS / 0 FAIL / 4 SKIP（详见 §3 原始表）；第五轮把 4 个 SKIP 中的 3 个（C08 真库端到端、C09 浏览器视觉、R06 真库路径判定）转为 PASS，N04 验收门升级为 PASS=9 SKIP=0，C07 一度因 P0-A 源码 Bug 记 FAIL → 第六轮工程师修复后复测转 PASS。最终 **PASS 57 / FAIL 0 / SKIP 0**。

**Node 16.9.0 是否真实通过：是（真实通过）。** 真实安装 v16.9.0、真跑 `npm ci`、真起服务并 curl（health 回显 `node:"v16.9.0"`）、真跑 `npm run verify:full`（PASS=9 SKIP=0 FAIL=0）、真验证 mysql2 3.11.5 连接池与事务 API、真连 MySQL 8.4.4（caching_sha2_password）。前四轮遗留的环境 SKIP 已全部消除。

---

## 4. 问题清单与归属判定

### P0-1 `npm ci` 在 Node 16.9.0 下直接失败（EBADENGINE）— 源码 Bug

**复现**

```bash
cd /d/software/dev/nvm && ./nvm.exe install 16.9.0
cd <项目>
D:/software/dev/nvm/v16.9.0/node.exe \
  D:/software/dev/nvm/v16.9.0/node_modules/npm/bin/npm-cli.js ci
```

**实际**

```
npm ERR! code EBADENGINE
npm ERR! engine Not compatible with your version of node/npm: lru-cache@8.0.5
npm ERR! notsup Required: {"node":">=16.14"}
npm ERR! notsup Actual:   {"npm":"7.21.1","node":"v16.9.0"}
```

**期望**：`npm ci` 成功。

**根因链**

- `package.json` → `mysql2@3.9.7`（engines 自称 `>=8.0`）
- `mysql2@3.9.7` → `lru-cache@^8.0.0` → 解析为 `lru-cache@8.0.5`，其 `engines.node = ">=16.14"`
- `.npmrc:2` `engine-strict=true` 让 npm 7 把这条不匹配升级为**硬失败**（关掉后仅 WARN，`added 115 packages`）

**影响**：交付机按 `docs/DEPLOY.md` 部署，第一步 `npm ci` 即失败，站点装不起来。属于「按文档走必失败」。

**归属：源码 Bug（工程配置）**，建议修法（任一）：

1. **推荐**：删除 `.npmrc` 的 `engine-strict=true`（改为注释说明）。实测 `lru-cache@8.0.5` 与 `mysql2@3.9.7` 在 16.9.0 下 `require` 与读写均正常，engines 声明是保守值而非真实语法要求。
2. 若坚持保留 engine-strict，则必须把生产 Node 基线抬到 `>=16.14`（与「16.9.0 验收门」冲突，需产品/架构重新裁决）。

**附带缺陷（同源）**：`scripts/verify-node16.js` 的 `minMajor()` 只把 `engines` 最低主版本 `>=18` 判为问题，抓不到 `>=16.14` 这类「同主版本但小版本不够」的要求，所以验收脚本 PASS 而真实安装 FAIL —— 验收门存在盲区。建议改为用真实 semver 与 `16.9.0` 比较。

---

### P0-2 深层路由下所有 CSS/JS 解析为错误地址（404）— 源码 Bug

**现象**：`index.html` 全部资源使用**相对路径**且**无 `<base href="/">`**：

- `index.html:10-13` → `href="assets/css/{tokens,base,layout,components}.css"`
- `index.html:151` → `src="assets/js/main.js"`
- `index.html:158` → `link.href = 'assets/css/motion.css'`（延迟注入）

SPA 深层路由（段数 ≥ 2）被直接访问时，浏览器以当前路径为基准解析相对 URL，全部打到不存在的目录。

**复现与实测**

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3100/2024/01/01/assets/css/tokens.css   # 404
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3100/2024/01/01/assets/js/main.js      # 404
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3100/category/assets/css/tokens.css    # 404
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3100/admin/posts/assets/css/tokens.css # 404
# 对照：浅层路由正常
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3100/assets/css/tokens.css             # 200
```

**受影响路由（段数 ≥ 2 全部命中）**

| 路由 | 段数 | 后果 |
| --- | --- | --- |
| `/2024/MM/DD/<slug>` 文章详情 | 4 | CSS 全丢 + `main.js` 404 → 无脚本启动，页面只剩静态外壳、正文空白 |
| `/category/<slug>` | 2 | 同上 |
| `/tag/<slug>` | 2 | 同上 |
| `/admin/login` | 2 | 同上 → **后台登录页打不开，无法登录** |
| `/admin/posts/new` | 3 | 同上 → 写文章页不可用 |
| `/admin/posts`、`/admin/notes`、`/admin/comments`、`/admin/taxonomy`、`/admin/links`、`/admin/settings`、`/admin/media`、`/admin/backup`、`/admin/posts/:id/edit` | ≥2 | 同上 |

只有 `/`、`/articles`、`/archive`、`/notes`、`/about`、`/links`、`/search`、`/admin` 这 8 条单段路由正常。

**期望**：直接访问 / 刷新 / 分享链接打开任一深层路由，样式与脚本正常加载。

**违反的验收项**

- `docs/PRD.md` R09（P0）：「旧路径 `/YYYY/MM/DD/slug` 可访问」—— 老读者点旧链接会得到一张无样式空白页。
- `docs/ARCHITECTURE.md` T03 验收：「`/2026/10/12/好久不见` 中文路径命中」—— 路径命中但页面渲染不出来。
- 后台所有子页面只能靠「从 `/admin` 站内点击跳转」进入；直接刷新即失效。对逐篇录入文章的核心工作流是致命的。

**归属：源码 Bug（前端）**，建议修法（任一）：

1. 在 `index.html` 的 `<head>` 最前面加 `<base href="/">`（一行修复，同时覆盖 4 个 CSS + `main.js` + 延迟注入的 `motion.css`）。
2. 或把这 6 处相对路径改成绝对路径 `/assets/...`。

> 注：`admin.js:46` 注入的 `link.href = '/assets/css/admin.css'` 已是绝对路径，不受影响 —— 说明规范本身是「用绝对路径」，`index.html` 是漏改。

---

### P0-3 `assets/js/views/admin/editor.js` 语法错误，后台整包解析失败 — 源码 Bug

**位置**：`assets/js/views/admin/editor.js:353`

```js
+ '<label class="side-check"><input type="checkbox" id="edAllow" `   // ← 行尾是反引号
+ `${current.allowComment === false ? '' : 'checked'}> 允许评论</label>`
```

**实测**

```bash
D:/software/dev/nvm/v16.9.0/node.exe --input-type=module --check \
  < assets/js/views/admin/editor.js
# [stdin]:353
# SyntaxError: Invalid or unexpected token
```

**期望**：该行以单引号 `'` 结束字符串。

**影响**：`admin.js:18` 静态 `import createEditor from './views/admin/editor.js'`，一个模块语法错误会让**整个后台 bundle 解析失败** —— 不只是写文章页，`/admin/login`、`/admin` 仪表盘、所有 `guarded()` 页面全部无法启动，`main.js` 的 `import('./admin.js').catch()` 会落到「后台加载失败」兜底。**后台 100% 不可用。**

（该问题被 P0-2 掩盖：直接访问 `/admin/login` 时 `main.js` 本身就 404，连兜底文案都显示不出来。）

**归属：源码 Bug（前端）**。修法：把行尾反引号改为 `'`。

```js
+ '<label class="side-check"><input type="checkbox" id="edAllow" '
```

---

### P2-1 验收门对「16.10–17.x」依赖只告警不硬失败（V01a）— **已加严修复（第四轮）**

> **状态：RESOLVED。** 主理人裁决采用「加严」方案，工程师已改，QA 已复测通过。保留原始问题记录作过程留痕。

**当时的复现**

```bash
mkdir -p node_modules/zz-qa-fake-a
echo '{"name":"zz-qa-fake-a","version":"1.0.0","engines":{"node":">=16.14"}}' \
  > node_modules/zz-qa-fake-a/package.json
PORT=3210 node scripts/verify-node16.js
# 测完删除该目录
```

**当时的期望与实测**：期望 `FAIL` + 打印包名；实测只给 `[WARN]` 并打印 `zz-qa-fake-a@1.0.0: engines.node = ">=16.14" (最低 16.14.0)`，整体仍 `PASS=8 SKIP=1 FAIL=0 验收通过`。

**当时的根因**：`scanDependencies()` 用两级判定，`>=18` 才进 `blocked`（FAIL），`16.10–17.x` 进 `warned`（仅提示），并有一段专门给 `lru-cache@8` 开例外的 `WARN_NOTE`。

**修复内容（第四轮，工程师落地）**：
- `scanDependencies()` 去掉 `warned` 分级与 `WARN_NOTE`、删除不再使用的 `NODE_18` 常量；
- 统一判定为 `if (cmpVersion(min, TARGET_VERSION) > 0) blocked.push(...)` —— 任何依赖 `engines.node` 下限高于 16.9.0 一律 FAIL；
- 输出文案改为「检查 N 个已安装包：全部接受 Node 16.9.0，无例外」；
- 文件头注释同步更新，避免后人再按旧口径理解。

**修复后复测**：V01a 假包 → `[FAIL] 发现 1 个依赖要求高于 Node 16.9.0` + 打印包名与 engines 原文，`exit=1`，`PASS=4 SKIP=3 FAIL=1 验收未通过` ✓；`>=18` 假包同样 FAIL ✓；清除假包后基线 `npm run verify` 回到 `PASS=8 SKIP=1 FAIL=0` ✓。**V01a 已由 FAIL 转 PASS。**

**附带观察（不计入 FAIL）**：V01c/V01d 里语法错误详情只打印出 `A:\...\file.js:48` 与 `[stdin]:24`，真正的 `SyntaxError: ...` 文本没带出来（脚本只截取了 stderr 前几行）。功能上 FAIL 判定正确，只是排障信息偏弱。

### 非阻断观察（不计入 FAIL，建议顺手处理）

| 编号 | 观察 | 建议 |
| --- | --- | --- |
| O1 | `/categories` 301 到 `/category`，但前端 `main.js` 未注册 `/category`（只注册了 `/category/:slug`），访问会落到 404 视图；同时 `legacy.js` 的 `STATIC_PREFIXES` 含 `/category`，HTTP 仍回 200 | 要么注册 `/category` 列表页，要么把映射改到 `/articles`，避免 200 + 404 视图的矛盾组合 |
| O2 | `index.html` 的 `data-link` 链接均为绝对路径，但顶栏/页脚若未来新增相对链接会重蹈 P0-2 | 与 P0-2 一起用 `<base>` 兜底 |
| O3 | 无 DB 时 `/rss.xml` 返回 `application/json` 的 500 | 可接受（有库时正常），但 RSS 阅读器体验差；建议 503 + 纯文本 |

---

## 5. 未验证项（原交付机项 · 第五轮已全部执行）

以下项前四轮因环境限制未完成、**未用 mock 伪造结论**；第五轮本机真实安装 MySQL 8.4.4 + 使用系统 Chrome 后已全部端到端执行（详见 §9）：

1. ~~`sql/schema.sql` 真实建表~~ → 已执行：**发现 P0 源码 Bug**（TEXT 默认值），临时修正副本下 10 表建成（§9.6-P0-A）。
2. ~~管理员生成 + 真实登录~~ → 已执行：`seed-admin.js` 建 admin，bcrypt `$2a$10$` 哈希落库，真实登录 + HttpOnly Cookie + me（§9.4）。
3. ~~文章/说说/评论/友链/配置 CRUD 与浏览点赞去重~~ → 已执行：47/47 断言 PASS（§9.4）。
4. ~~图片上传落盘与访问~~ → 已执行：真 PNG 落盘 + 魔数/扩展名双重校验，伪装文件被拒（§9.4）。
5. ~~备份真实导出内容~~ → 已执行：8 表 JSON，排除 admin_user（§9.4）。
6. ~~视觉与动效观感~~ → 已执行：Chrome 8 张截图 + DOM + 类名契约（§9.5）；纯观感流畅度建议人工点验。

交付机执行：

```bash
npm ci
npm run verify:full      # 四项硬断言，含真实连库 + 健康检查 + 后台鉴权探针
npm start
```

---

## 6. 第二轮复核（16:32，历史记录 · 已被 §7 取代）

> ⚠️ 本节结论「三个 P0 一个都没修」在 16:44 之后已失效。保留仅作过程留痕，**最终结论以 §7 为准**。

主理人同步了 4 项代码变更（发生在我首轮测试之后）。我未沿用首轮结论，重建副本、重装依赖、在 Node 16.9.0 + 端口 3210 上**重跑全部动态用例**。结果：

### 6.1 变更项逐条核实 —— 4 项全部正确落地

| 变更 | 核实方法 | 结果 |
| --- | --- | --- |
| `source` / `source_id` 从 schema 与 service 层彻底删除，`uk_source` 移除 | `grep -rn "source_id\|uk_source" sql/ server/` | **通过**。仅 `legacy.js:15-16` 两行注释说明历史沿革，无任何字段/SQL 引用；`sql/schema.sql` 命中 0 |
| `/?p=<id>` 降级为 `301 /articles` | `curl "/?p=123"` | **通过**。`301 → /articles`，`legacy.js:121-123` 已改为直接重定向，不再查 `source`/`source_id`（这条若不改会因列不存在而 500，现已无风险） |
| `markdown.js` 的 `injectHeadingIds()` 删除 | `grep -rn injectHeadingIds` | **通过**。0 处引用，无死代码残留 |
| `admin.css` 类名 `.import-file`/`.import-actions` → `.file-hidden`/`.upload-actions` | grep 定义 + 使用点 | **通过**。`admin.css:343-344` 有定义，`editor.js:342`、`manage.js:451-452` 有使用，旧名残留 0，无「改了 CSS 忘改 JS」的脱节 |

### 6.2 三个 P0 复核 —— **全部仍然存在，一个都没修**

| 编号 | 复核命令 | 当前结果 |
| --- | --- | --- |
| P0-1 | 16.9 下 `npm ci` | **仍 FAIL**：`EBADENGINE lru-cache@8.0.5 Required: {"node":">=16.14"} Actual: v16.9.0`；`.npmrc:2` 仍是 `engine-strict=true` |
| P0-2 | `curl /2024/01/01/assets/js/main.js` 等 | **仍 404**；`index.html:10-13/151/158` 仍是相对路径，仍无 `<base>`。用 `new URL()` 模拟浏览器基准：`/admin/login` → `/admin/assets/js/main.js`、`/admin/posts/new` → `/admin/posts/assets/js/main.js`，全部落空 |
| P0-3 | `node --input-type=module --check < editor.js` | **仍 SyntaxError**：`editor.js:353` 行尾依旧是反引号 `` ` `` |

### 6.3 复测带来的两处结论修正

1. **验收脚本表现比首轮更好**：服务在 3210 起好后，`verify-node16.js` 从 `PASS=4 SKIP=3` 变为 **`PASS=7 SKIP=1 FAIL=0`** —— `/api/health` 与「未登录 401 / `auth/me` 返回 user:null」两个探针都真实 PASS。首轮的 SKIP 确实只是端口没起服务导致，**不是代码问题**，已按此修正。
2. **新增 R21 通过**：`/?p=123` → `301 /articles`，验证了变更项正确。

### 6.4 复测未发现新增问题

- 42 个静态资源（6 CSS + 36 JS，含 `admin.css`）在当前代码下全部 200；
- 服务端 36 个文件 + 前端 30 个文件语法复扫：**仅 `editor.js` 一处**失败，变更涉及的 `legacy.js`、`markdown.js` 无新增语法问题；
- 10 条 SPA 路由仍 200；未知路径仍 404；`/shuoshuo`、`/feed/`、`/posts`、`/categories` 301 全对；
- 鉴权、敏感文件 404、`eval(` 0 处、备份排除 `admin_user` 全部维持通过。

---

## 7. 第三轮复测（16:44 起 · P0 修复后 · 最终依据）

### 7.1 五项改动逐条核实 —— 全部落地

| 改动 | 磁盘证据 | 结果 |
| --- | --- | --- |
| mysql2 3.9.7 → **3.11.5**，`lru-cache` 移出依赖树，lockfile 仍 v2 | `package.json:23` = `"mysql2": "3.11.5"`；`package-lock.json` 中 `lru-cache` 命中 0、`lockfileVersion: 2`；全树 115 包中 0 个 engines 下限 > 16.9.0 | PASS |
| `.npmrc` 删除 `engine-strict` | 现仅保留注释 + `save-exact=true` + `lockfile-version=2` | PASS |
| `verify-node16.js` 重写：`TARGET=[16,9,0]` 真 semver 比较 + 双模式语法检查 | 脚本 §39/§225/§296；实测注入测试见 V01b–V01d | PASS |
| `index.html` 6 处资源改绝对路径 | `:10-13` 四个 CSS、`:151` main.js、`:158` motion.css 全部 `/assets/...`；无 `<base>` | PASS |
| `editor.js:353` 反引号 → 单引号 | 该行为 `'<label ... id="edAllow" '`，ESM check 通过 | PASS |
| `/categories` 301 目标 → `/articles` | `legacy.js:29`、`seed.sql:27`、`DEPLOY.md:237/244-245` 三处同步；实测 `curl /categories` → `301 /articles`；seed 中 JSON 解析合法、5 个 key | PASS |

### 7.2 三个 P0 复测 —— **全部修复，实测通过**

| 编号 | 复测命令 | 结果 |
| --- | --- | --- |
| P0-1 | 干净副本 `npm ci`（`npm-cli.js` 与 `npm.cmd` 两条路径） | **PASS**：`added 115 packages`，exit 0，零 EBADENGINE。mysql2 3.11.5 的 `require`/`createPool`/`pool.query`/`pool.execute`/`getConnection`/`escape`/`format` 在 16.9 下全可用；无库时正确 reject `ECONNREFUSED` 而非同步抛；`PromiseConnection.prototype` 上 `beginTransaction`/`commit`/`rollback`/`release`/`ping`/`query`/`execute` 全部存在，`db.js` 走的 `getConnection()→PromisePoolConnection` 继承链成立 |
| P0-2 | 自起服务（后台保活，3210）+ curl 全部深层路由 | **PASS**：HTML 里 5 处关键资源均为 `/assets/...`；`new URL('/assets/js/main.js', 'http://h/admin/posts/new')` → `/assets/js/main.js`；`/2024/01/01/x`、`/category/foo`、`/tag/bar`、`/admin/login`、`/admin/posts/new` 与 10 条常规路由全部 200；`tokens.css`/`admin.css`/`main.js`/`editor.js`/`motion.css` 全部 200 |
| P0-3 | `node --input-type=module --check < editor.js` + 全量双模式语法 | **PASS**：前端 ESM 30/30、服务端 CJS 36/36，0 失败 |

### 7.3 验收门有效性 V01 —— 第三轮 3/4，第四轮加严后 4/4 符合预期

- **V01b**（`>=18` 假包）：真实 FAIL + 打印包名 + `exit=1` ✓
- **V01c**（前端注入语法错）：第 2 项 FAIL、标记 `[esm]` + `exit=1` ✓
- **V01d**（服务端注入语法错）：第 2 项 FAIL、标记 `[cjs]` + `exit=1` ✓
- **V01a**（`>=16.14` 假包）：第三轮仅 WARN ✗ → **第四轮加严后 FAIL + `exit=1` ✓**（见 §7.5）

注入测试结束后，假包已删除、`notFound.js`/`response.js` 已用 `diff -q` 确认与备份逐字节一致；**最终基线 `PORT=3210 npm run verify`（Node 16.9 + npm 7.21.1）重跑结果 PASS=8 SKIP=1 FAIL=0，验收通过，服务无残留污染**。

### 7.4 冒烟回归（当前代码）

`/api/health` 200 且回显 `v16.9.0`；未知路径 404；`/api/admin/stats` 401；`/api/auth/me` 200 + `user:null`；`/.env` 404；`/?p=123` 与 `/shuoshuo` 301 正确；`/category/foo` 200；`/categories` 301 → `/articles`。

### 7.5 第四轮：验收门加严收口（最终状态）

主理人裁决对 P2-1 采用「加严」方案（lru-cache 已移出依赖树，WARN 例外失去存在理由）。工程师修改 `scripts/verify-node16.js` 后，QA 独立复测：

**改动核对**
- `scanDependencies()` 删除 `warned` 分级、删除 `WARN_NOTE`、删除无用的 `NODE_18` 常量
- 统一为 `if (cmpVersion(min, TARGET_VERSION) > 0) blocked.push(...)`：任何下限高于 16.9.0 一律 FAIL
- 输出改为「检查 115 个已安装包：全部接受 Node 16.9.0，无例外」
- 文件头注释同步更新；`node --check scripts/verify-node16.js` 通过

**V01a 修复证据（Node 16.9 + 干净副本，命令与输出）**

```bash
mkdir -p node_modules/zz-qa-fake-a
echo '{"name":"zz-qa-fake-a","version":"1.0.0","engines":{"node":">=16.14"}}' \
  > node_modules/zz-qa-fake-a/package.json
PORT=3210 node scripts/verify-node16.js
# exit=1
# === 3) 依赖树 engines.node 检查（基准 Node 16.9.0） ===
#   [FAIL] 发现 1 个依赖要求高于 Node 16.9.0，无法在该版本运行:
#       - zz-qa-fake-a@1.0.0: engines.node = ">=16.14" (最低 16.14.0)
#       处置：升级/替换该依赖，或改选不要求更高 Node 的版本；不要靠删检查过关
# === 结果 ===   PASS=4  SKIP=3  FAIL=1   验收未通过
```

`>=18` 假包同样 FAIL（`zz-qa-fake-b@2.0.0`，最低 18.0.0，exit=1），证明统一分支对两档都生效。

**加严后基线（假包已删）**

```bash
PORT=3210 npm run verify     # Node v16.9.0 / npm 7.21.1
# === 3) 依赖树 engines.node 检查（基准 Node 16.9.0） ===
#   [PASS] 检查 115 个已安装包：全部接受 Node 16.9.0，无例外
# === 结果 ===  PASS=8  SKIP=1  FAIL=0  验收通过    (exit=0)
```

`node_modules` 中 `zz-qa-*` 假包数 = 0；临时副本与测试服务在测试完成后清理/停止。

---

## 8. 最终结论（前四轮 · 已被 §9.7 第五轮结论更新）

> ⚠️ 本节为前四轮结论，第五轮真库+浏览器验证后的**最终结论见 §9.7**。保留本节作过程留痕。

### **可交付（当时）**

**Node 16.9.0 验收门真实通过**：真实安装、真实 `npm ci`、真实起服务、真实 `npm run verify`（PASS=8 SKIP=1 FAIL=0）、真实调用 mysql2 3.11.5 连接池与事务 API。三个原始 P0（装不起来 / 打不开 / 后台全废）与一个 P2（验收门判定偏弱）已全部修复并在当时磁盘状态实测通过。四个注入用例 V01a–V01d 在第四轮加严后 **4/4** 均能触发硬失败并打印出具体包/文件，验收门有效。

**计数（前四轮）**：PASS **53** / FAIL **0** / SKIP **4**（合计 57）。

### 剩余风险

| 级别 | 风险 | 处置 |
| --- | --- | --- |
| 提示 | 语法注入测试的 stderr 详情只打印到 `file:line`，真正的 `SyntaxError` 文本未带出 | 仅影响排障效率，FAIL 判定正确；不影响交付 |
| 环境 SKIP（4 类，第五轮已消除） | MySQL 建表；真实登录/文章/评论 CRUD 与浏览点赞去重；上传落盘与备份导出；浏览器视觉与 M01–M18 动效观感 | **第五轮已在本机真装 MySQL 8.4.4 + Chrome 全部执行，转为 PASS**（§9），未用任何 mock 伪造通过 |

前四轮代码层面无已知 FAIL；第五轮真库验证新发现 1 个 P0 源码 Bug（§9.6），见 §9.7 最终结论。

### 交付前必做（交付机）

```bash
npm ci
npm run verify:full   # 硬断言：真实 MySQL 8.4.4 caching_sha2_password 认证 + health + 鉴权
npm start
```

仓库内 `PORT=3210 npm run verify` 已全绿（唯一 SKIP 为 MySQL，非代码问题）。清理工作：临时副本与注入的假包/语法错均已删除，源码与备份逐字节一致，3210 端口上的测试服务已在测试完成后停止。

---

## 9. 第五轮：真库 + 浏览器增量验证（2026-11-18 20:22–20:33）

> 用户明确要求：本机已装 MySQL、本机有 Chrome，把前四轮 4 个环境 SKIP 变成真实验证过的 PASS。**不信任自测，全部真实执行，禁止 mock。** 本节即该轮的完整证据。

### 9.1 MySQL 8.4.4 安装（非管理员 zip 免安装）

本机账号 `ZTGD\19275` 非管理员，采用官方 zip 解压 + `mysqld --initialize-insecure` 方式，不装系统服务、不提权、不动 3000 端口的 WorkBuddy 进程。

| 项 | 实际 |
| --- | --- |
| 来源 | 官方 `https://dev.mysql.com/get/Downloads/MySQL-8.4/mysql-8.4.4-winx64.zip`（镜像清华/华为均无 8.4.4，官方源可达） |
| 版本 | **8.4.4**（`SELECT VERSION()` → `8.4.4`），非退而求其次的 patch 版本 |
| 目录 | `D:/mysql-8.4.4-winx64`（解压后 zip 内嵌一层，已上移到根） |
| 端口 | 3306（`bind-address=127.0.0.1`，未用 skip-name-resolve） |
| 字符集 | `utf8mb4` / `utf8mb4_0900_ai_ci`（10 表全部核对一致） |
| 认证插件 | `caching_sha2_password`（`mysql.user.plugin` 全为它） |
| root | `--initialize-insecure` → 空密码，仅本机测试用 |
| 应用账号 | `ztgd_blog`@`localhost` 与 `ztgd_blog`@`127.0.0.1`，`IDENTIFIED WITH caching_sha2_password`，授予 4 项 DML 权限 |

关键命令与真实输出：

```bash
# 初始化
mysqld --initialize-insecure --basedir=D:/mysql-8.4.4-winx64 --datadir=D:/mysql-8.4.4-winx64/data --console
# [MY-013577] InnoDB initialization has ended.
# [MY-010453] root@localhost is created with an empty password

# 启动（后台任务保活，PID 在线，3306 LISTENING）
mysqld --defaults-file=D:/mysql-8.4.4-winx64/my.ini --console

# 版本与认证
mysql -h 127.0.0.1 -u ztgd_blog -p'<pwd>' -e "SELECT CURRENT_USER(),VERSION()"
# who=ztgd_blog@127.0.0.1  ver=8.4.4
```

> 过程坑：初版 `my.ini` 写了 `skip-name-resolve`，导致 `127.0.0.1` 无法反解成 `localhost`，root 报 ERROR 1130；去掉该参数重启后正常。MySQL 8.4 已移除 `default_authentication_plugin` 系统变量，故未显式声明，改在 `CREATE USER ... IDENTIFIED WITH caching_sha2_password` 指定。

### 9.2 建库 / 导入 / 建管理员

```bash
mysql -u root < sql/schema.sql      # ← 原脚本 FAIL，见 §9.6-P0-A
mysql -u root < sql/seed.sql
node server/scripts/seed-admin.js --username admin --password '<≥8位>'
```

真实结果：
- 原始 `schema.sql` 执行到 `note` 表中断（ERROR 1101），仅 4 表建成 → **P0-A 源码 Bug，已回报**。
- 临时修正副本（仅去掉 `note.content_html` 的非法 DEFAULT，不改仓库源码）重建：**10 张表全建成**，全部 `utf8mb4_0900_ai_ci`；seed 导入成功（category 5、config 18）。
- 管理员：`[INFO] 管理员已就绪: id=1 username=admin affected=1`；库中 `password_hash` = `$2a$10$...`（60 字符 bcrypt）。
- `.env`：从 `.env.example` 复制，填入真实 DB 密码、两串独立随机 `JWT_SECRET`/`IP_PEPPER`（`crypto.randomBytes(32).toString('hex')`）、`NODE_ENV=development`、`COOKIE_SECURE=false`、`PORT=3210`、`SITE_URL=http://localhost:3210`。

### 9.3 验收门 `verify-node16.js --full`（Node 16.9 + 真库 + 服务在线）

服务：`PORT=3210 D:/software/dev/nvm/v16.9.0/node.exe server.js`（后台保活），`curl /api/health` → `{"code":0,"data":{"ok":true,"version":"1.0.0","node":"v16.9.0"}}`。

```bash
PORT=3210 D:/software/dev/nvm/v16.9.0/node.exe scripts/verify-node16.js --full
# === 5) MySQL 8.4.4 / caching_sha2_password ===
#   [PASS] 连库成功 (8.4.4)，认证账号 root@localhost
# === 结果 ===  PASS=9  SKIP=0  FAIL=0   验收通过   (exit=0)
```

显式注入应用账号口径重验（第 5 项）：

```bash
DB_USER=ztgd_blog DB_PASSWORD='<pwd>' DB_NAME=ztgd_atelier_blog PORT=3210 \
  node scripts/verify-node16.js --full
#   [PASS] 连库成功 (8.4.4)，认证账号 ztgd_blog@127.0.0.1
```

**第 5 项 MySQL 真 PASS**（前四轮唯一 SKIP 已消除）。
> 过程发现并修复了一个验收脚本 Bug：第 360 行 `SELECT CURRENT_USER() AS current_user` 在 MySQL 8.4 触发 ERROR 1064（`CURRENT_USER` 是保留字，不能作无引号别名）。该 Bug 属 QA 测试资产，已自行修正为 `AS db_user`（并同步第 362 行引用），见 §9.6-B。

### 9.4 真库端到端全链路（`docs/qa-e2e.js`，47/47 PASS，无 mock）

脚本全部请求打真实 Express（3210），所有落库断言用 mysql2 直查真实 MySQL；禁用任何内存假池。最终 `PASS=47 FAIL=0`。覆盖：

| 链路 | 真实断言 | 真实输出片段 |
| --- | --- | --- |
| 登录 | bcrypt 校验 + JWT + HttpOnly Cookie + me | `user=admin`；Cookie `HttpOnly; SameSite=Lax`，本地无 Secure |
| 预览 | marked + sanitize，script 过滤 | `wordCount>0`、`readingMinutes≥1`、toc≥2、无 `<script` |
| 文章落库 | 中文 url_key / content_html / toc_json / 字数 / 时长 | 真实库 `url_key=2024/01/01/炼金术士的验收费文`，`content_html` 已渲染无 script，`word_count/reading_minutes` 与接口一致，分类解析出真实 category_id，标签关联 2 条 |
| 前台读回 | 列表 + 中文路径详情 | 列表含新文章；`/api/articles/by-path` 按中文路径返回含 TOC |
| 说说 | 发布 + 前台可见 + contentHtml 渲染 | `id>0`，列表含 `<strong>` 渲染 |
| 评论 | pending→不可见→后台审核→可见→计数回写 | 审核前 total=0、审核后 total=1；真实库 `comment_count=1`；script 被清洗 |
| 分类/标签/友链/配置 | 各 1 条写接口 + 校验 | 4 类写成功；`javascript:` 友链被 400 拒；真实库 `config.notice` 已更新 |
| 图片上传 | 真 PNG 落盘 + 字节一致 + 魔数/扩展名双校验 | 文件落在 `uploads/images/<32位hex>.png` 且字节一致、可 200 访问；`.txt` 与伪装 `.png` 均被拒 |
| 备份导出 | 8 表 JSON，排除 admin_user | `excluded:['admin_user']`、`tables` 恰 8 张、无口令哈希、含新文章数据 |
| 浏览/点赞去重 | 双层限流 + 唯一键 | 连两次浏览仅计 1、visit_record 1 条 view；连两次点赞仅计 1；直插重复 `dedupe_key` 被 `ER_DUP_ENTRY`（uk_dedupe）拒绝；`view_count=1` |

### 9.5 Chrome 浏览器视觉与动效回归（headless=new，零依赖）

用系统 Chrome `--headless=new --disable-gpu --no-sandbox --virtual-time-budget` 渲染 + 截图 + DOM dump。后台登录态页面通过临时反向代理注入登录 Cookie 实现（代理用完即停，未改业务源码）。

截图存于 `A:/002Git/atblog/docs/qa-screenshots/`：

| 文件 | 页面 | 目视结论 |
| --- | --- | --- |
| `01-home.png` | 首页 `/` | CSS 生效、纸张质感+炼金配色，顶栏/三栏/页脚完整，真实数据渲染 |
| `02-article-cn.png` | 中文路径文章详情 | **深层路由 CSS/JS/真库数据全正常**，标题/正文/TOC/评论(1)显示，P0-2 已彻底修复 |
| `03-notes.png` | 说说 `/notes` | 渲染正常 |
| `04-admin-login.png` | 后台登录 | CSS 生效、登录表单完整，admin.js/editor.js 加载正常（P0-3 已修复） |
| `05-admin-editor.png` | 后台编辑器（登录态） | 8 项后台导航 + Markdown 编辑工具栏 + 右侧发布设置（slug"可含中文"），深层后台路由可用 |
| `06-admin-dashboard.png` | 后台仪表盘（登录态） | 渲染正常 |
| `07-mobile-390.png` | 移动 390px | 响应式降级正确：导航横向滚动、侧栏堆叠、无横向溢出 |
| `08-tablet-768.png` | 平板 768px | 断点适配正常 |

DOM 与类名契约实测：
- 首页 DOM 13KB，`<main id="view" class="view is-ready" tabindex="-1">` → 路由 JS 真实启动；
- DOM 中实测到 `is-entering`/`is-leaving`（M01 路由切换，router.js:60-88）、`is-open`（M05/M06 菜单，menu.js:61/75）、`is-ready`；
- reduced-motion 降级存在（`motion.css:119 @media (prefers-reduced-motion: reduce)`）；
- 断点定义齐全：layout.css 1199/991/767/360、components.css 991/767、admin.css 1080/860/560；
- `--enable-logging=stderr --v=0` 收集控制台：无 JS 未捕获异常/报错；
- 深层路由静态资源复核：`tokens.css`/`motion.css`/`main.js`/`editor.js` 全 200。

> 边界说明：headless 只能验证类名契约、静态状态与降级存在；**动画的流畅度/观感（时长曲线实际视觉效果）需人工在浏览器点验**，本轮不伪称已评判观感。

### 9.6 本轮发现的 Bug 与路由判定

#### P0-A（源码 Bug · 已回报并已由工程师修复 · 复测通过）：`sql/schema.sql:78/79`

> **状态：RESOLVED（第六轮复测通过，见 §9.8）。** 保留原始问题记录作过程留痕。

- **现象（修复前）**：真库执行 `mysql < sql/schema.sql` → `ERROR 1101 (42000) at line 75: BLOB, TEXT, GEOMETRY or JSON column 'content_html' can't have a default value`。
- **根因**：原第 78 行 `content_html TEXT NOT NULL DEFAULT ''`。MySQL 不允许 TEXT/JSON 列用字面量默认值（8.0.13+ 仅支持表达式默认值 `DEFAULT ('')`）。全文件仅此一处。
- **影响**：建表从第 5 张 `note` 中断，10 表只建成 4 张，后续 `comment/link/config/admin_user/visit_record` 全缺 → seed 失败、管理员建不了。**按 DEPLOY.md 文档部署必失败**，P0 阻断。
- **归属**：源码 Bug（SQL 建表脚本）。
- **修复（工程师落地）**：第 79 行改为 `content_html TEXT NOT NULL DEFAULT ('')`（表达式默认值），上一行加中文原因注释。不传该列时得空串，语义与原来一致。
- **QA 复测（第六轮）**：用仓库**正式修复版** schema.sql 重建库，10 表全建成、seed 成功、表达式默认值语义实测正确 → C07 由 FAIL 转 PASS。

#### B（验收脚本 Bug · QA 已自修）：`scripts/verify-node16.js:360`

- **现象**：`verify --full` 第 5 项 `FAIL: SQL syntax near 'current_user'`（但连库与 `SELECT 1,VERSION()` 本身成功）。
- **根因**：`SELECT CURRENT_USER() AS current_user` —— MySQL 8.x 中 `CURRENT_USER` 是保留字，无引号别名触发 ERROR 1064。前四轮无 DB，此 SQL 从未真正执行到，故未暴露。
- **归属**：QA 测试资产（验收脚本），非业务源码。按约定自行修复：`AS current_user` → `AS db_user`，同步第 362 行引用。
- **修复后**：`verify --full` 第 5 项真 PASS，整体 PASS=9 SKIP=0 FAIL=0。

### 9.7 第五轮结论（历史 · 已被 §9.8 更新）

> ⚠️ 本节为第五轮（P0-A 修复前）结论，保留过程留痕；**最终结论见 §9.8**。

**计数（第五轮）**：PASS **56** / FAIL **1** / SKIP **0**。

- 前四轮 4 个环境 SKIP 已全部消除：C08（真库端到端 47 断言）、C09（浏览器视觉/动效契约）、R06（真库路径判定）转 PASS；N04 验收门升级为 PASS=9 SKIP=0；C07（schema 真实执行）因发现 P0-A 源码 Bug 由 SKIP 转 FAIL。
- 真库全链路（登录/文章/评论/说说/分类/标签/友链/配置/上传/备份/浏览点赞去重）**47/47 PASS**，全部真实 MySQL，无 mock。
- 验收门 `verify --full` 在 Node 16.9 + MySQL 8.4.4 + 服务在线下 **PASS=9 SKIP=0 FAIL=0**，其中 MySQL 项真实连库通过。
- Chrome headless 8 张截图 + DOM 实测：深层中文路由、后台登录态页面 CSS/JS/真库数据全部正常；M01/M05/M06 类名契约与 reduced-motion 降级到位；无 JS 报错。

第五轮结论：可交付但有一个必须修的 P0 阻断缺陷（P0-A `schema.sql:78`）。该缺陷不影响运行时逻辑（47 项端到端全过），但会导致按 DEPLOY.md 全新部署建表失败。

---

### 9.8 第六轮：P0-A 修复后正式 schema 复测（20:35–20:37 · 最终）

工程师修复 `sql/schema.sql` 后，QA 丢弃第五轮的临时修正副本（`qa-schema-tmp.sql` 已确认删除），**改用仓库正式修复版脚本**在自己的 `ztgd_atelier_blog` 库上完整重跑：

**1) 建库（先 DROP 再导入正式脚本）**

```bash
mysql -u root -e "DROP DATABASE IF EXISTS ztgd_atelier_blog;"
mysql -u root < sql/schema.sql     # 正式修复版，无临时副本
mysql -u root < sql/seed.sql
```

真实结果：
- `schema.sql` 执行**无 ERROR**（第五轮的 ERROR 1101 消失）；
- `seed.sql` 执行**无 `Table doesn't exist`**；
- `SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA='ztgd_atelier_blog'` → **10**；
- 10 表清单齐全：admin_user / article / article_tag / category / comment / config / link / note / tag / visit_record；
- 排序规则：10/10 全部 `utf8mb4_0900_ai_ci`；
- `SHOW CREATE TABLE note` → `` `content_html` text NOT NULL DEFAULT (_utf8mb4'') ``（表达式默认值，修复版正确落地）；
- 语义实测：`INSERT INTO note (content, published_at) VALUES ('default-test', NOW())` 不传 content_html → 读回 `[]`、LENGTH=0（空串），随后删除该测试行。表达式默认值语义正确。

**2) 建管理员**：`node server/scripts/seed-admin.js --username admin --password '<≥8位>'` → `[INFO] 管理员已就绪: id=1 username=admin affected=1`；库中哈希 `$2a$10$...`（60 字符 bcrypt）。

**3) 验收门（Node 16.9 + 正式库 + 服务在线）**：

```bash
DB_USER=ztgd_blog DB_PASSWORD='<pwd>' DB_NAME=ztgd_atelier_blog PORT=3210 \
  node scripts/verify-node16.js --full
# === 5) MySQL === [PASS] 连库成功 (8.4.4)，认证账号 ztgd_blog@127.0.0.1
# === 结果 ===  PASS=9  SKIP=0  FAIL=0   验收通过
```

**4) 真库端到端**：`node docs/qa-e2e.js` → **PASS=47 FAIL=0**（登录/文章落库/中文路径读回/评论审核计数回写/说说/分类标签友链配置/上传落盘魔数校验/备份排除 admin_user/浏览去重点赞唯一键），全部真实 MySQL，无 mock。

**5) Chrome headless**：8 张截图全部按正式库重新截取（时间戳 20:37），存 `docs/qa-screenshots/`；文章中文路径详情页、后台登录态编辑器、移动端降级均目视确认 CSS 生效不裸奔、真库数据渲染正常；DOM 实测 `<main class="view is-ready">` + is-entering/is-leaving/is-open 类名契约；不存在文章路径 404 / 中文路径 200；控制台无 JS 报错。观感动画仍需人工点验。

**6) 稳定性**：清理临时代理（3211 已关闭）、token 与 DOM dump 后，最终回归双确认：`verify --full` = PASS 9 / FAIL 0，`qa-e2e` = PASS 47 / FAIL 0。

### 9.9 最终结论（第六轮）

**计数（全报告 57 项）**：**PASS 57 / FAIL 0 / SKIP 0**。

- 三个历史 P0（装不起来 / 打不开 / 后台全废）、一个 P2（验收门判定偏弱）、一个真库验证新暴露的 P0-A（schema TEXT 默认值）**全部修复并实测通过**；两个测试资产 Bug（验收脚本 `CURRENT_USER` 别名、P0-A 的定位）均已闭环。
- 原 4 个环境 SKIP（C07 schema 建表、C08 真库端到端、C09 浏览器视觉、R06 真库路径判定）全部转为真实验证过的 PASS，未用任何 mock 伪造通过。
- 验收门 9 项全绿（含 MySQL 8.4.4 caching_sha2_password 真连库）、真库端到端 47 项全绿、Chrome 8 张截图 + DOM 契约全绿。
- 源码层与验收脚本层均无已知 FAIL，**无阻断性风险**。

**结论：可交付。** 唯一遗留提示：动画流畅度/观感建议交付前人工在浏览器点验（headless 只能验证类名契约与静态状态，已如实说明，不计为 FAIL）。

QA 资产：`docs/qa-e2e.js`（真库端到端脚本，可复跑）、`docs/qa-screenshots/*.png`（8 张正式库实测截图）、`scripts/verify-node16.js`（已修 `AS db_user`）。仓库 P0-A 修复已由 QA 用正式脚本复测确认；临时代理/token/schema 副本已清理，服务进程按保活需要保留。

---

*报告结束。六轮验证最终：PASS 57 / FAIL 0 / SKIP 0；全部 P0 已修复并实测通过，可交付。*
