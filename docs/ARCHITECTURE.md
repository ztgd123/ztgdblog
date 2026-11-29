# ZTGD 的小窝 · 系统架构设计与任务分解（ARCHITECTURE v1.0）

| 项目 | 内容 |
| --- | --- |
| 文档语言 | 简体中文 |
| 架构师 | 高见远（Gao） |
| 上游输入 | `docs/PRD.md`（v1.0，26 项需求 / P0 15 项）、`DESIGN_SPEC.md`（v1.0）、`design-preview.html`、现状 `index.html` 空壳 |
| 下游读者 | 软件工程师（按第 6 章任务表逐项实现）、QA（按各任务验收点验证） |
| 硬环境 | 生产：宝塔面板 + **Node.js 16.9.0** + **MySQL 8.4.4**；开发：Node 22；产物必须可由 16.9 实际跑通 |
| 硬约束 | 少装依赖：无 MUI / Ant Design / Element Plus / Tailwind / 整体图标库；原生 ES Modules + CSS 变量 + 内联 SVG |

> 本文是**唯一实现依据**。凡与 PRD / DESIGN_SPEC 冲突处，以本文第 5 章的明确裁决为准；凡设计未定义的工程细节，以第 8 章默认假设为准。

---

## 1. 实现方案与框架选型

### 1.1 核心技术挑战

| # | 挑战 | 应对思路 |
| --- | --- | --- |
| C1 | Node 16.9 / 本机 22 的运行时断层，且 MySQL 8.4.4 默认 `caching_sha2_password` | 全部依赖锁到 `engines.node <= 16.9` 的精确版本（已逐个查证，见 1.3）；禁列 18+ API；用 nvm / Docker 真实起 16.9 作验收门；驱动用 mysql2 的纯 JS 认证实现 |
| C2 | M01 路由进出场契约要求 SPA，而「少装依赖」排除 Vue/React；M02 与「只动 transform/opacity」字面冲突 | 原生 History API 路由 + 自建 `Router` 生命周期；M02 拆成两层纯 transform（见 5.3 裁决），不做任何例外 |
| C3 | 旧数据迁移、中文 slug、防刷三件事叠加，且不能用 Redis | slug 用 utf8mb4 原样存储 + `url_key` 唯一键 + 规范化 301；导入按 `source+source_id` 幂等；限流采用「进程内 Map 快路径 + MySQL `visit_record` 持久兜底」双层，单实例前提下成立 |
| C4 | 首屏无阻塞 + 18 项动效 + 4 断点，且不引入构建工具 | CSS 分文件按优先级 `<link>`，首屏 tokens/base/layout 同步加载、motion/admin 延迟；所有动效经统一 `MotionKit` 出口，保证 reduced-motion 一处降级、处处生效 |
| C5 | 9 类实体、10+ 页面、登录/写作/导入/审核，工程师需可并行落地 | 严格 5 任务分层：基础设施 → 数据与安全底座 → 公共 API + 全局框架 → 业务页面 → 后台与导入；依赖方向单向 |

### 1.2 技术栈总表（逐项说明为何满足 16.9 与少依赖）

| 层 | 选型 | 为什么选它 / 16.9 与少依赖论证 |
| --- | --- | --- |
| 前端渲染 | **原生 JavaScript ES Modules + 模板字符串渲染**（`type="module"`），无虚拟 DOM、无框架 | 零运行时依赖；浏览器原生模块，与 Node 版本无关。页面数 10+2，模板字符串 + 一个 `escapeHtml()` 足够，引入框架反而是净负担 |
| 前端路由 | **自建 History API 路由器** `assets/js/router.js` | M01 要求「离开动画 → 换 DOM → 进入动画」的显式生命周期，第三方路由也要包一层；自建约 150 行，可完全掌控类名契约、滚动恢复、模块 teardown。必须是 SPA（禁止 MPA 整页跳转），服务端做 History fallback |
| 样式 | **原生 CSS + CSS 自定义属性**，5 个分文件，`@media` 四断点 | 无构建步骤、无 Tailwind；设计稿色值 1:1 映射为变量，便于 v1.1 暗色切换 |
| 图标 / 纸纹 | **内联 SVG path + `feTurbulence`** 滤镜，集中放 `icons.js` / `base.css` | 零外链请求、零图标库；设计稿已给出滤镜参数 |
| 服务端 | **Node 原生 `http` 之上用 Express 4.18.2** | Express 4 是唯一服务端框架依赖，`engines.node >= 0.10`，在 16.9 上零风险；它替我们实现路由/静态/JSON body/中间件链，若手写同等能力代码量与出错面远大于「装 1 个包」。**明确不用** Express 5（要求 Node 18）、NestJS（大量依赖 + 需 18+）、Koa 2（虽可用但生态中间件更碎） |
| 数据库驱动 | **mysql2@3.9.7**（Promise 封装 `mysql2/promise`） | `engines.node >= 8.0`；`caching_sha2_password` 认证在**纯 JS 中实现**（含完整认证交换），不依赖系统 `libmysqlclient`，宝塔无需编译原生模块；同时支持参数化预处理语句，直接满足 SQL 注入防护 |
| Markdown | **marked@4.3.0** | `engines.node >= 12`；虽标记 `type:module`，但提供 `exports["."].default = ./lib/marked.cjs`，`require('marked')` 在 16.9 CJS 下可用。用 `renderer.heading` 钩子在渲染时注入 `id`，一次遍历同时产出 TOC，无需二次解析 |
| XSS 过滤 | **sanitize-html@2.13.1** | 纯 Node、无 jsdom、无浏览器环境依赖；允许精细白名单（标签/属性/协议）。运行时传递依赖 `is-plain-object@5`(>=0.10)、`htmlparser2@8` 均兼容 16.9（已查证）。不引 DOMPurify + jsdom（jsdom 新版需 18+，且体积大） |
| 鉴权 | **jsonwebtoken@9.0.2 + bcryptjs@2.4.3**，JWT 存 `HttpOnly; SameSite=Lax` Cookie | jws 9.x `node>=12`；bcryptjs **零依赖纯 JS**，避免 `bcrypt` 在宝塔上 node-gyp 编译（这是最容易被忽略的部署炸点）。Cookie 而非 localStorage，降低 XSS 窃取令牌面；Cookie 解析自己写 20 行，不装 cookie-parser |
| 文件上传 | **multer@1.4.5-lts.2** | `engines.node >= 6.0.0`；`memoryStorage` + 显式 `fileFilter` 白名单 + `limits.fileSize`，落盘逻辑自己写以便做扩展名/魔数二次校验；不引对象存储 SDK |
| 环境变量 | **dotenv@16.4.5** | `engines.node >= 12`；Node 16.9 没有 `--env-file`（20+ 才有），必须显式加载 |
| RSS / 限流 / IP 哈希 / 301 | **全部自写**，零依赖 | RSS 2.0 就是字符串模板；限流用 `Map` + MySQL 唯一索引；`sha256` 用内置 `crypto`；不引 helmet/rate-limit 等包 |
| 进程守护 | **PM2**（宝塔 Node 项目常用，`ecosystem.config.js`） | PM2 由宝塔面板提供，不列入 `dependencies`；仅提供配置模板，`exec_mode: fork`（**单实例**，与限流设计一致） |

**架构模式**：前端为「全局 Shell + 视图模块」的组件化 SPA（发布-订阅式 router 事件）；后端为经典分层 `Route → Service → DB(pool)`，中间件横切鉴权/限流/错误归一化。前后端通过 REST JSON 契约解耦，同一份 `index.html` 由 Express 对所有非 API GET 请求返回。

### 1.3 完整依赖清单（**精确版本**，禁止 `^`/`~`）

`package.json` 中全部写死版本号，配合提交的 `package-lock.json` 与 `.npmrc`（`engine-strict=true`）形成三重锁定。以下 `engines` 均已通过 npm registry / unpkg 原始 `package.json` 逐包查证。

| 包名 | 锁定版本 | 用途 | Node 16.9 兼容性依据 |
| --- | --- | --- | --- |
| `express` | `4.18.2` | HTTP 服务、路由、静态资源、JSON 解析 | `engines.node >= 0.10.0` ✅（已查证）；**禁用 5.x** |
| `mysql2` | `3.9.7` | MySQL 连接池 + 参数化查询 + `caching_sha2_password` | `engines.node >= 8.0` ✅（已查证）；纯 JS 认证，无原生编译 |
| `marked` | `4.3.0` | Markdown → HTML + heading id 注入 | `engines.node >= 12` ✅（已查证）；CJS 入口 `lib/marked.cjs` 可用 |
| `sanitize-html` | `2.13.1` | HTML / 导入内容 XSS 白名单过滤 | 无 engines 限制；传递依赖 `is-plain-object@5`(>=0.10)、`htmlparser2@8` 均兼容 ✅（已查证） |
| `jsonwebtoken` | `9.0.2` | JWT 签发与校验 | `engines.node >= 12`、`npm >= 6` ✅（已查证） |
| `bcryptjs` | `2.4.3` | 管理员密码哈希（纯 JS，零依赖） | 无 engines 限制，`dependencies: {}` ✅（已查证）；免 node-gyp |
| `multer` | `1.4.5-lts.2` | 封面 / 导入文件上传 | `engines.node >= 6.0.0` ✅（已查证） |
| `dotenv` | `16.4.5` | 加载 `.env` | `engines.node >= 12` ✅（已查证） |

**合计 8 个生产依赖，0 个开发依赖，0 个构建步骤。** 不引入 TypeScript 编译、不引入 Vite/webpack、不引入测试框架（QA 用 Node 内置 `node:test`/断言脚本即可）。

**lockfile 策略**：`package-lock.json` 必须在 Node 16.9 对应的 npm（7.x）下用 `npm install --package-lock-only` 生成并提交；工程师本机 Node 22 安装时用 `npm ci`（严格按 lockfile，不重写）。`.npmrc` 写入 `engine-strict=true` + `save-exact=true`，一旦有人误引高版本依赖，`npm ci` 立即失败而非上线后炸。

### 1.4 Node 16.9 禁用 API 清单（写进 `scripts/verify-node16.js` 静态扫描）

| 禁用 | 16.9 下的替代 |
| --- | --- |
| 全局 `fetch` / `FormData` / `Headers` | 服务端无出站 HTTP 需求；如导入需读远程则用 `https.get` 封装，或只读本地上传文件 |
| `structuredClone()` | `JSON.parse(JSON.stringify(x))`（本项目数据均为 JSON 安全类型） |
| `AbortSignal.timeout()` | `new AbortController()` + 自写 `setTimeout(() => ac.abort(), ms)` + `clearTimeout` |
| `crypto.randomUUID()`（16.17+ 才稳定） | `crypto.randomBytes(16).toString('hex')` |
| `Array.prototype.at()` / `Object.hasOwn()`（边界版本） | `arr[arr.length - 1]` / `Object.prototype.hasOwnProperty.call(o, k)` |
| `node:test`（18+ 稳定） | QA 用 `assert` + 自建脚本，或 `node --test` 仅在 Node 22 本机跑，不作为生产依赖 |
| Top-level `await` 在 CJS | 服务端全 CJS；前端 ESM 可用（浏览器支持与 Node 无关） |

**「用 16.9 实际跑通」验收门（R15）**：CI/交付前必须执行 `scripts/verify-node16.js`，内容为 (a) 静态扫描上述 API，(b) 打印 `process.version` 断言 `16.9.x`，(c) 连 MySQL 8.4.4 执行 `SELECT 1` 并完成一次 `caching_sha2_password` 登录，(d) 冒烟请求 `/api/health`。本机无 16.9 时的替代方案：
- **方案 A（推荐）**：`nvm install 16.9.0 && nvm use 16.9.0`，然后 `npm ci && npm start`；
- **方案 B**：`docker run --rm -v "$PWD":/app -w /app node:16.9.0 node scripts/verify-node16.js`（Windows Git Bash 用 `/$(pwd)` 挂载写法，见 `docs/DEPLOY.md`）；
- **方案 C**：数据库用 `docker run mysql:8.4.4`（该镜像默认即 `caching_sha2_password`），与生产认证行为一致。

---

## 2. 目录与文件清单

> 路径相对仓库根 `A:/002Git/atblog/`。**现有 `index.html` 空壳重写**（保留三段式 DOM 骨架与类名，修正 hash 路由为真实路径、`<script>` 改为 module）；`assets/data.js` / `assets/app.js` 两个占位引用删除，由下述模块取代。`design-preview.html`、`DESIGN_SPEC.md`、`docs/PRD.md` 只读保留。

```text
atblog/
├─ index.html                         # 重写：SPA 外壳、三段式框架、module 入口、layout 钩子
├─ package.json                       # 8 个精确版本依赖 + scripts(start/verify/seed)
├─ package-lock.json                  # Node16.9/npm7 生成并提交
├─ .npmrc                             # engine-strict=true / save-exact=true
├─ .env.example                       # DB_* / PORT / JWT_SECRET / UPLOAD_DIR / IP_PEPPER / TRUST_PROXY
├─ .gitignore                         # .env / uploads/* / node_modules / logs
├─ ecosystem.config.js                # PM2 单实例 fork 配置（宝塔）
├─ server.js                          # 唯一进程入口：dotenv → app → listen
├─ server/
│  ├─ app.js                          # Express 装配：中间件顺序、静态、路由挂载、SPA fallback
│  ├─ config.js                       # 环境变量解析、限流阈值、白名单常量
│  ├─ db.js                           # mysql2/promise 连接池 + query/withTransaction
│  ├─ logger.js                       # 极简分级日志（无依赖）
│  ├─ errors.js                       # AppError、错误码表、统一 error middleware
│  ├─ response.js                     # ok()/fail() → {code,data,message}
│  ├─ auth.js                         # JWT 签发/校验、Cookie 读写（自写）、requireAuth
│  ├─ ipHash.js                       # 取 XFF 首跳 → sha256(ip+pepper) 截 32 位
│  ├─ ratelimit.js                    # Layer A 进程内 Map 滑动窗口 + Layer B DB 查询/唯一键封装
│  ├─ markdown.js                     # marked 渲染 + heading id + TOC 提取 + sanitize-html
│  ├─ slug.js                         # url_key 生成/解析/去重、中文编解码、301 规范化判定
│  ├─ upload.js                       # multer 配置 + 扩展名/魔数白名单 + 落盘命名
│  ├─ middleware/
│  │  ├─ cacheHeaders.js              # API no-store / 静态协商缓存 / RSS 短缓存
│  │  └─ legacy.js                    # 旧 WP URL、尾斜杠、百分号编码规范化 301
│  ├─ routes/
│  │  ├─ index.js                     # 汇总挂载 /api
│  │  ├─ site.js                      # 站点配置、健康检查、SPA fallback、旧链 301
│  │  ├─ articles.js                  # 列表/详情/上下篇/最近5篇
│  │  ├─ categories.js                # 分类列表 + 每类计数
│  │  ├─ tags.js                      # 标签云 + 每标签计数
│  │  ├─ notes.js                     # 说说分页 + 按年统计
│  │  ├─ archive.js                   # 年/月聚合
│  │  ├─ comments.js                  # 已审核列表 + 提交（限流）
│  │  ├─ stats.js                     # 阅读量+1 / 点赞（限流、幂等）
│  │  ├─ search.js                    # 标题/正文/标签/说说联合检索
│  │  ├─ links.js                     # 友链列表
│  │  ├─ rss.js                       # /rss.xml 输出（非 /api）
│  │  ├─ auth.js                      # 登录/登出/当前用户
│  │  └─ admin.js                     # /api/admin/* 全部管理端点（子路由集中）
│  ├─ services/
│  │  ├─ articleService.js            # 文章 CRUD、状态过滤、上下篇、meta 计算落库
│  │  ├─ noteService.js               # 说说 CRUD
│  │  ├─ commentService.js            # 评论查询/审核/计数回写
│  │  ├─ metaService.js               # 字数/阅读时长/评论数聚合
│  │  ├─ archiveService.js            # 归档聚合
│  │  └─ importer.js                  # （已作废，见 §9）WordPress WXR(XML)/JSON 解析 → 清洗 → 幂等 upsert
│  └─ scripts/
│     ├─ seed-admin.js                 # 交互式创建管理员（bcryptjs）
│     └─ verify-node16.js              # 版本/API 扫描/DB 认证/冒烟四合一验收门
├─ assets/
│  ├─ css/
│  │  ├─ tokens.css                   # 全部 CSS 变量：色/字/缓动/时长/尺寸
│  │  ├─ base.css                     # reset、纸纹、正文排版、内联 SVG 滤镜
│  │  ├─ layout.css                   # 三段式栅格 + 4 断点
│  │  ├─ components.css               # 按钮/chip/卡片/徽章/角饰/表单
│  │  ├─ motion.css                   # M01–M18 关键帧与类名（延迟加载）
│  │  └─ admin.css                    # 后台布局（延迟加载）
│  └─ js/
│     ├─ main.js                      # 引导：加载配置 → 挂全局组件 → 启路由
│     ├─ router.js                    # History 路由 + M01 进出场生命周期
│     ├─ motion.js                    # MotionKit：stagger/observe/reduced-motion 总闸
│     ├─ api.js                       # fetch 封装、{code,data,message} 解包、错误提示
│     ├─ dom.js                       # h()/escapeHtml()/模板工具
│     ├─ store.js                     # 站点配置缓存、当前用户态
│     ├─ scroll.js                    # 单一 rAF 滚动调度器（顶栏压缩/进度/TOC 共用）
│     ├─ icons.js                     # 全部内联 SVG path 字符串
│     ├─ components/
│     │  ├─ topbar.js                 # M02 压缩、M12 进度、导航态
│     │  ├─ rails.js                  # 左常驻栏 + 右标语栏/标签云/NOW READING
│     │  ├─ menu.js                   # 全屏分栏菜单 M03–M06（6 栏 + 三方式关闭）
│     │  ├─ searchPanel.js            # 搜索面板 M18 + ESC
│     │  ├─ footer.js
│     │  ├─ toc.js                    # M11 TOC 高亮 + 移动端抽屉
│     │  ├─ floating.js               # M13 回顶等浮动工具
│     │  └─ comments.js               # 评论列表 + 提交表单
│     ├─ views/
│     │  ├─ home.js
│     │  ├─ articles.js               # /articles、/category/:slug、/tag/:slug 共用
│     │  ├─ articleDetail.js
│     │  ├─ archive.js
│     │  ├─ notes.js
│     │  ├─ about.js
│     │  ├─ links.js
│     │  ├─ search.js
│     │  ├─ notFound.js
│     │  └─ admin/
│     │     ├─ login.js
│     │     ├─ dashboard.js
│     │     ├─ editor.js              # Markdown 写作 + 工具栏 + 发布设置
│     │     └─ manage.js              # 说说/评论/分类标签/友链/设置 管理页（P1）
│     └─ admin.js                     # 后台引导（不加载常驻栏组件）
├─ sql/
│  ├─ schema.sql                      # 10 张表 DDL（9 实体 + 1 关联表），utf8mb4
│  └─ seed.sql                        # config 默认行 + 占位分类/标签
├─ uploads/                           # 运行期生成，gitignore（封面/导入图片）
├─ docs/
│  ├─ PRD.md                          # 只读
│  ├─ ARCHITECTURE.md                 # 本文
│  ├─ sequence-diagram.mermaid        # 本文第 4 章时序图抽取
│  ├─ class-diagram.mermaid           # 本文 3.4 类图抽取
│  └─ DEPLOY.md                       # 宝塔部署 + Node16.9 验证 + 导入操作手册
└─ design-preview.html                # 只读视觉参考
```

**关于现有空壳的处置决定**：**重写 `index.html`**。理由：现有导航用 `#/posts`、`#/shuoshuo`、`#/categories`，与 PRD 第 4 章真实路径 `/articles`、`/notes`、`/category/:slug` 不一致，且 hash 路由无法做 SEO 与 301；保留其 DOM 类名与骨架即可延续设计稿视觉，改动成本最低。

---

## 3. 数据模型与接口

### 3.1 字段级 DDL（`sql/schema.sql`，MySQL 8.4.4）

统一约定：`ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`（中文 slug 必须 utf8mb4，不能用 utf8/utf8mb3）；所有时间 `DATETIME` **按 UTC 存储**，接口输出 ISO 8601 带 `Z`；`created_at`/`updated_at` 由 DB 自动维护，**唯 `comment.created_at` 例外**（导入需保留原时间戳，由应用显式写入）。

```sql
CREATE DATABASE IF NOT EXISTS ztgd_atelier_blog
  DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
USE ztgd_atelier_blog;

-- 1. 文章
CREATE TABLE article (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  title           VARCHAR(200)  NOT NULL,
  slug            VARCHAR(200)  NOT NULL COMMENT '解码后的尾段，可含中文，如 好久不见',
  url_key         VARCHAR(255)  NOT NULL COMMENT '规范路径 YYYY/MM/DD/slug，由应用维护',
  published_at    DATETIME      NOT NULL COMMENT 'UTC',
  category_id     BIGINT UNSIGNED NULL,
  summary         VARCHAR(500)  NOT NULL DEFAULT '',
  content_md      MEDIUMTEXT    NULL,
  content_html    MEDIUMTEXT    NOT NULL COMMENT '已 sanitize-html 过滤',
  toc_json        JSON          NULL COMMENT '[{id,text,level}] level=2|3',
  word_count      INT UNSIGNED  NOT NULL DEFAULT 0,
  reading_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 1,
  view_count      INT UNSIGNED  NOT NULL DEFAULT 0,
  like_count      INT UNSIGNED  NOT NULL DEFAULT 0,
  comment_count   INT UNSIGNED  NOT NULL DEFAULT 0,
  cover_url       VARCHAR(500)  NOT NULL DEFAULT '',
  status          ENUM('draft','published') NOT NULL DEFAULT 'draft',
  allow_comment   TINYINT(1)    NOT NULL DEFAULT 1,
  source          VARCHAR(16)   NOT NULL DEFAULT 'local' COMMENT 'local|wordpress',
  source_id       VARCHAR(64)   NULL COMMENT 'WP post_id，导入幂等键',
  created_at      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_url_key  (url_key),
  UNIQUE KEY uk_source   (source, source_id),
  KEY idx_status_pub (status, published_at DESC),
  KEY idx_cat_pub    (category_id, status, published_at DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 2. 分类
CREATE TABLE category (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name        VARCHAR(64)  NOT NULL,
  slug        VARCHAR(120) NOT NULL,
  description VARCHAR(255) NOT NULL DEFAULT '',
  sort_order  SMALLINT     NOT NULL DEFAULT 0,
  source      VARCHAR(16)  NOT NULL DEFAULT 'local',
  source_id   VARCHAR(64)  NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_slug   (slug),
  UNIQUE KEY uk_source (source, source_id),
  KEY idx_sort (sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 3. 标签
CREATE TABLE tag (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name       VARCHAR(64)  NOT NULL,
  slug       VARCHAR(120) NOT NULL,
  source     VARCHAR(16)  NOT NULL DEFAULT 'local',
  source_id  VARCHAR(64)  NULL,
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_slug   (slug),
  UNIQUE KEY uk_source (source, source_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 3b. 文章-标签关联（第 9 实体的关联表，物理表共 10 张）
CREATE TABLE article_tag (
  article_id BIGINT UNSIGNED NOT NULL,
  tag_id     BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (article_id, tag_id),
  KEY idx_tag_article (tag_id, article_id),
  CONSTRAINT fk_at_article FOREIGN KEY (article_id) REFERENCES article(id) ON DELETE CASCADE,
  CONSTRAINT fk_at_tag     FOREIGN KEY (tag_id)     REFERENCES tag(id)     ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 4. 说说
CREATE TABLE note (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  content       TEXT         NOT NULL COMMENT '原始文本（可含 Markdown）',
  content_html  TEXT         NOT NULL DEFAULT '',
  images_json   JSON         NULL COMMENT '[''/uploads/xxx.jpg'']',
  label         VARCHAR(64)  NOT NULL DEFAULT '' COMMENT '如 随便啦（十）',
  view_count    INT UNSIGNED NOT NULL DEFAULT 0,
  like_count    INT UNSIGNED NOT NULL DEFAULT 0,
  comment_count INT UNSIGNED NOT NULL DEFAULT 0,
  published_at  DATETIME     NOT NULL COMMENT 'UTC',
  status        ENUM('draft','published') NOT NULL DEFAULT 'published',
  source        VARCHAR(16)  NOT NULL DEFAULT 'local',
  source_id     VARCHAR(64)  NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_source (source, source_id),
  KEY idx_status_pub (status, published_at DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 5. 评论（created_at 不加 ON UPDATE，且由应用显式写入以保留 WP 原时间）
CREATE TABLE comment (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  target_type  ENUM('article','note') NOT NULL,
  target_id    BIGINT UNSIGNED NOT NULL,
  parent_id    BIGINT UNSIGNED NULL,
  author_name  VARCHAR(64)  NOT NULL,
  author_email VARCHAR(128) NOT NULL DEFAULT '',
  author_url   VARCHAR(255) NOT NULL DEFAULT '',
  content      TEXT         NOT NULL COMMENT '入库前已 sanitize-html',
  status       ENUM('pending','approved','spam') NOT NULL DEFAULT 'pending',
  ip_hash      VARCHAR(64)  NOT NULL DEFAULT '',
  source       VARCHAR(16)  NOT NULL DEFAULT 'local',
  source_id    VARCHAR(64)  NULL,
  created_at   DATETIME     NOT NULL COMMENT '导入时写 WP 原时间（UTC）',
  updated_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_source (source, source_id),
  KEY idx_target   (target_type, target_id, status, created_at),
  KEY idx_status_t (status, created_at),
  KEY idx_ip_time  (ip_hash, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 6. 友链
CREATE TABLE link (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name        VARCHAR(64)  NOT NULL,
  url         VARCHAR(500) NOT NULL,
  description VARCHAR(255) NOT NULL DEFAULT '',
  logo_text   VARCHAR(8)   NOT NULL DEFAULT '',
  logo_url    VARCHAR(500) NOT NULL DEFAULT '',
  sort_order  SMALLINT     NOT NULL DEFAULT 0,
  status      ENUM('active','hidden') NOT NULL DEFAULT 'active',
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_sort_status (sort_order, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 7. 站点配置（cfg_key 避开 MySQL 保留字 key）
CREATE TABLE config (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  cfg_key    VARCHAR(64)  NOT NULL,
  value      TEXT         NULL,
  type       ENUM('string','json','number','boolean') NOT NULL DEFAULT 'string',
  updated_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_cfg_key (cfg_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 8. 管理员
CREATE TABLE admin_user (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  username      VARCHAR(64)  NOT NULL,
  password_hash VARCHAR(255) NOT NULL COMMENT 'bcryptjs',
  last_login_at DATETIME     NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_username (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 9. 防刷访问记录（kind=view|like；评论限流复用 comment.idx_ip_time）
CREATE TABLE visit_record (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  ip_hash     VARCHAR(64)  NOT NULL,
  target_type ENUM('article','note') NOT NULL,
  target_id   BIGINT UNSIGNED NOT NULL,
  kind        ENUM('view','like') NOT NULL,
  dedupe_key  VARCHAR(128) NULL COMMENT '仅 like 写入；view 为 NULL 以便同一 IP 多次留痕',
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_dedupe (dedupe_key),
  KEY idx_lookup (kind, ip_hash, target_type, target_id, created_at),
  KEY idx_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
```

**外键取舍说明**：仅 `article_tag` 使用真正的 FK（两张主表删除时级联清理关联，语义明确）。`article.category_id` **不加 FK**——WordPress 导入要求乱序插入（文章可能先于分类到达），且后台删分类时业务上期望「文章保留、分类置空」由 Service 显式处理，比 `ON DELETE SET NULL` 更可控。`comment.target_type + target_id` 是多态关联，**无法建 FK**；`visit_record` 为高频写入，用应用保证目标存在。全部写操作走**参数化查询**，禁止字符串拼 SQL。

### 3.2 中文 slug 与旧 URL 策略（对应风险 3）

1. **存储**：`slug` 存 Unicode 原文（如 `好久不见`），`url_key = YYYY/MM/DD/slug` 由 `slug.js` 在保存时生成并写 `uk_url_key`。DB 用 `utf8mb4_0900_ai_ci`，注意该排序规则**中文不区分音调但区分汉字**，若出现同音不同字冲突由 `uk_url_key` 拒绝。
2. **解码**：Express 的 `req.params` 已做 `decodeURIComponent`。`/2026/10/12/%E5%A5%BD%E4%B9%85%E4%B8%8D%E8%A7%81` 直接得到 `好久不见`，用 `url_key` 精确查。
3. **规范化 301**（`middleware/legacy.js`，只对 GET 生效）：
   - 尾斜杠 `/2026/10/12/好久不见/` → 301 到无尾斜杠形式；
   - 双重编码（`%25E5...`）/ 含 `%2F` → 解码一次后 301 到 `encodeURI(url_key)` 的规范形式；
   - `encodeURI` 而非 `encodeURIComponent` 生成对外链接（保留 `/` 分隔符，中文与空格被编码）。
4. **去重**：新文章或导入检测到 `uk_url_key` 冲突且 `source_id` 不同时，尾段追加 `-2`、`-3`… 直到唯一；`source + source_id` 相同则视为同一篇走 **UPSERT**（更新而非新建），保证重复导入幂等。
5. **旧 WP 链接兼容**：新详情路由与 WP 永久链接**同构**（`/YYYY/MM/DD/slug`），绝大多数老链接直接命中、无需跳转。其余旧模式在 `config` 的 `legacy_redirects`（JSON）中维护并支持后台编辑，内置默认：`/?p=<id>` → 按 `source='wordpress' AND source_id=<id>` 查 `url_key` 后 301；`/feed/`、`/category/<slug>/feed` → 301 `/rss.xml`；`/shuoshuo` → 301 `/notes`；`/posts` → 301 `/articles`；`/categories` → 301 `/category` 列表首页。未命中且非 `/api` 的 GET → 返回 `index.html` 由前端 404 视图处理（HTTP 状态由前端 router 通过 `/api/site/route-exists` 校正为 404，见 7.4）。

### 3.3 REST API 清单

**统一响应**：成功 `HTTP 2xx` + `{ "code": 0, "data": ..., "message": "ok" }`；失败 `HTTP 4xx/5xx` + `{ "code": <错误码>, "data": null, "message": "<可展示文案>" }`。分页 `data` 固定 `{ list, total, page, pageSize, pages }`。

#### 公共接口（无需鉴权）

| 方法 | 路径 | 入参 | 出参 `data` | 备注 |
| --- | --- | --- | --- | --- |
| GET | `/api/health` | — | `{ok:true, version, node}` | 验收门用 |
| GET | `/api/site/config` | — | `{site:{...}, categories:[...], tags:[...], recent:[...]}` | 首屏一次拿全，减少请求 |
| GET | `/api/articles` | `page,pageSize,categorySlug,tagSlug,keyword` | 分页：`{id,title,slug,url,summary,coverUrl,category{name,slug},tags[],publishedAt,wordCount,readingMinutes,viewCount,commentCount}` | 供首页/列表/分类/标签/搜索页 |
| GET | `/api/articles/recent` | `limit=5` | `[{date:'MM.DD',title,url}]` | 左栏 UPDATE + NOW READING |
| GET | `/api/articles/by-path` | `year,month,day,slug` | 文章详情完整对象 | 中文参数由 query 传递更稳 |
| GET | `/api/articles/:id/neighbors` | — | `{prev:{title,url},next:{title,url}}` | 按 `published_at,id` |
| GET | `/api/categories` | — | `[{id,name,slug,count}]` | chip 与全屏菜单 |
| GET | `/api/tags` | — | `[{id,name,slug,count}]` | 标签云 |
| GET | `/api/notes` | `page,pageSize` | 分页：`{id,label,contentHtml,images,publishedAt,viewCount,likeCount,commentCount,year}` | 说说页 |
| GET | `/api/notes/stats` | — | `[{year,count}]` | 说说按年统计 |
| GET | `/api/archive` | — | `[{year,count,months:[{month,items:[{day,title,url}]}]}]` | 归档页 + 右栏年份 |
| GET | `/api/links` | — | `[{name,url,description,logoText,logoUrl}]` | 友链页 |
| GET | `/api/search` | `q` | `{keyword,hitCount,articles:[...],notes:[...],tags:[...]}` | 面板与结果页共用 |
| GET | `/api/comments` | `targetType,targetId,page` | 分页（仅 `status=approved`） | 文章/说说评论区 |
| POST | `/api/comments` | `{targetType,targetId,authorName,authorEmail,authorUrl,content,parentId}` | `{id,status:'pending'}` | 限流；XSS 过滤；落 `ip_hash` |
| POST | `/api/stats/view` | `{targetType,targetId}` | `{counted:boolean,viewCount}` | 30 分钟同 IP 去重 |
| POST | `/api/stats/like` | `{targetType,targetId}` | `{counted:boolean,likeCount}` | 同 IP 永久唯一（DB 唯一键） |
| GET | `/rss.xml` | — | `application/rss+xml`，RSS 2.0 | 最近 20 篇 published |

#### 后台接口（除登录外均需 `Cookie: atblog_token=...`，`requireAuth` 中间件）

| 方法 | 路径 | 入参 | 出参 `data` | 备注 |
| --- | --- | --- | --- | --- |
| POST | `/api/auth/login` | `{username,password}` | `{token,user:{id,username}}` | bcryptjs 比对，签发 7d JWT，写 HttpOnly Cookie |
| POST | `/api/auth/logout` | — | `{ok:true}` | 清 Cookie |
| GET | `/api/auth/me` | — | `{id,username,lastLoginAt}` | 前端鉴权 hydrated |
| GET | `/api/admin/dashboard` | — | `{counts:{articles,notes,comments,pending},views30d:[{date,count}],recentArticles:[...]}` | 4 统计卡 + 表 |
| GET | `/api/admin/articles` | `page,pageSize,status` | 分页（含 draft 全字段摘要） | 文章管理 |
| POST | `/api/admin/articles` | 写文章 payload（见下） | `{id,url}` | 新建 |
| GET | `/api/admin/articles/:id` | — | 全字段含 `contentMd`、`tocJson` | 编辑回填 |
| PUT | `/api/admin/articles/:id` | 同上 | `{id,url}` | 更新；重算 meta |
| DELETE | `/api/admin/articles/:id` | — | `{ok:true}` | 级联清 `article_tag` |
| POST | `/api/admin/upload` | `multipart: file` | `{url,width?,height?}` | 白名单 jpg/png/webp/gif，≤5MB |
| GET | `/api/admin/comments` | `page,status` | 分页 | 审核列表 |
| POST | `/api/admin/comments/:id/moderate` | `{status:'approved'|'spam'}` | `{ok:true,commentCount}` | 审核后回写目标计数 |
| GET | `/api/admin/{notes,categories,tags,links,config}` | `page?` | 列表 / 配置对象 | 管理菜单（P1） |
| POST/PUT/DELETE | `/api/admin/{notes,categories,tags,links,config}` | 对应实体 | `{ok:true,id?}` | 增删改（P1） |
| POST | `/api/admin/import/wordpress` | `multipart: file`（WXR XML 或 WP JSON） | `{articles:{ok,fail,updated},categories, tags,notes,comments,skipped:[]}` | 同步返回统计；单文件上限 30MB |

**写文章 payload**（前后端共享契约）：
`{ title, slug, publishedAt(ISO), categoryId, tagIds:[], summary, contentMd, coverUrl, status:'draft'|'published', allowComment }`。
服务端 `articleService.save()` 依次执行：`marked+sanitize` → 生成 `contentHtml` 与 `tocJson` → `metaService` 算 `wordCount`/`readingMinutes` → `slug.js` 生成 `url_key`（冲突加后缀）→ 事务内 upsert article + 同步 `article_tag`。**前端不传字数/TOC**，避免双端算法漂移。

### 3.4 数据结构的类图（Mermaid `classDiagram`）

> 同步抽取到 `docs/class-diagram.mermaid`。

```mermaid
classDiagram
    class Article {
        +BigInt id
        +String title
        +String slug
        +String urlKey
        +Date publishedAt
        +BigInt categoryId
        +String summary
        +String contentMd
        +String contentHtml
        +Json tocJson
        +Int wordCount
        +Int readingMinutes
        +Int viewCount
        +Int commentCount
        +String status
        +String source
        +String sourceId
    }
    class Category {
        +BigInt id
        +String name
        +String slug
        +Int sortOrder
    }
    class Tag {
        +BigInt id
        +String name
        +String slug
    }
    class Note {
        +BigInt id
        +String content
        +String contentHtml
        +Json imagesJson
        +String label
        +Int likeCount
        +Date publishedAt
    }
    class Comment {
        +BigInt id
        +String targetType
        +BigInt targetId
        +BigInt parentId
        +String authorName
        +String content
        +String status
        +Date createdAt
        +String ipHash
    }
    class Link {
        +BigInt id
        +String name
        +String url
        +Int sortOrder
    }
    class Config {
        +BigInt id
        +String cfgKey
        +String value
        +String type
    }
    class AdminUser {
        +BigInt id
        +String username
        +String passwordHash
        +Date lastLoginAt
    }
    class VisitRecord {
        +BigInt id
        +String ipHash
        +String targetType
        +BigInt targetId
        +String kind
        +String dedupeKey
    }
    class DB {
        +Pool pool
        +query(sql, params) Promise
        +withTransaction(fn) Promise
    }
    class ResponseUtil {
        +ok(data) Object
        +fail(code, message) Object
    }
    class AppError {
        +Number code
        +Number httpStatus
        +String message
    }
    class Auth {
        +sign(user) String
        +verify(token) Object
        +requireAuth(req,res,next) void
        +setCookie(res, token) void
    }
    class IpHash {
        +from(req) String
    }
    class RateLimiter {
        -Map memory
        +allowView(ip, type, id) Boolean
        +allowComment(ip) Boolean
        +claimLike(ip, type, id) Boolean
        +cleanup() void
    }
    class MarkdownKit {
        +render(md) RenderResult
        +sanitize(html) String
        +injectHeadingIds(html) Object
    }
    class SlugKit {
        +buildUrlKey(date, slug) String
        +dedupe(urlKey) String
        +needs301(rawPath) String
        +publicUrl(urlKey) String
    }
    class ArticleService {
        +list(query) Page
        +getByPath(y,m,d,slug) Article
        +neighbors(id) Object
        +save(payload) Article
        +remove(id) void
    }
    class Importer {
        +parseWxr(buffer) Object
        +upsertAll(parsed) Result
    }
    class Router {
        -String currentPath
        +navigate(path, opts) Promise
        +register(pattern, viewFactory) void
        +beforeLeave(view) Promise
        +afterEnter(view) void
    }
    class MotionKit {
        +stagger(nodes, opts) void
        +observeList(nodes) void
        +isReduced() Boolean
    }
    class TocController {
        +build(tocJson) void
        +onScroll(progress) void
        +openDrawer() void
    }

    Article "1" --> "0..1" Category : category_id
    Article "1" --> "0..*" Tag : article_tag
    Note "1" --> "0..*" Comment : target_type=note
    Article "1" --> "0..*" Comment : target_type=article
    VisitRecord ..> Article : target_id
    VisitRecord ..> Note : target_id

    ArticleService --> DB
    ArticleService --> MarkdownKit
    ArticleService --> SlugKit
    ArticleService --> ResponseUtil
    Importer --> ArticleService
    Importer --> MarkdownKit
    RateLimiter --> DB
    RateLimiter --> IpHash
    Auth --> DB
    Auth --> AppError
    Router --> MotionKit
    Router ..> TocController : afterEnter
```

---

## 4. 程序调用流程（Mermaid `sequenceDiagram`）

> 同步抽取到 `docs/sequence-diagram.mermaid`。前台与后台**共用同一个 Router 与 M01 契约**；`data-layout` 由路由表决定切 `site` / `admin`。

### 4.1 前台首屏渲染（含 M01 进入、左栏 UPDATE、列表分批入场）

```mermaid
sequenceDiagram
    autonumber
    participant U as 浏览器/读者
    participant E as Express app.js
    participant S as static(index.html)
    participant A as /api/site/config + /api/articles/recent + /api/articles
    participant M as main.js / Router
    participant MK as MotionKit
    participant V as home.js 视图

    U->>E: GET /  (History 深链)
    E->>S: sendFile(index.html)
    S-->>U: HTML + tokens/base/layout.css 同步, motion.css defer
    U->>M: DOMContentLoaded → main.js
    M->>A: api.get('/site/config') (并行)
    M->>A: api.get('/articles/recent?limit=5') (并行)
    M->>A: api.get('/articles?page=1') (并行)
    A-->>M: {code:0,data:{site,categories,tags,recent}} 等
    M->>M: store.setConfig() → 渲染 topbar/rails/footer/menu 骨架
    M->>M: router.start() → 匹配 '/' → layout=site
    M->>V: render(data) → 写 #view.innerHTML
    M->>MK: enterIn(#view, 'm01')  (opacity 0→1, translateY 12→0, 360ms out-quint)
    MK-->>U: 主区翻开动画
    V->>MK: observeList(cards) (IntersectionObserver, ≤8/批)
    MK-->>V: 逐批 stagger(70ms)，reduced-motion 时同时全显
    U->>E: 点击文章卡片 → router.navigate(url) (pushState, 无整页刷新)
```

### 4.2 文章详情 + TOC 高亮 + 阅读量防刷（含 M11/M12）

```mermaid
sequenceDiagram
    autonumber
    participant U as 读者
    participant R as Router
    participant API as Express routes
    participant AS as ArticleService
    participant RL as RateLimiter
    participant DB as MySQL
    participant V as articleDetail.js
    participant T as TocController
    participant SC as scroll.js (rAF)

    U->>R: 点击文章链接
    R->>R: #view 加 .is-leaving (180ms 淡出/上移) → await
    R->>API: GET /api/articles/by-path?year=2026&month=10&day=12&slug=好久不见
    API->>AS: getByPath(...)  ← 参数化查 uk_url_key
    AS->>DB: SELECT article JOIN category/tags WHERE url_key=? AND status='published'
    DB-->>AS: article + tocJson + meta
    R->>API: GET /api/comments + POST /api/stats/view (并行)
    API->>RL: allowView(ipHash, 'article', id)
    RL->>RL: Map 快路径判 30min 去重
    alt 未重复
        RL->>DB: INSERT visit_record(kind='view', dedupe_key=NULL)
        RL->>DB: UPDATE article SET view_count=view_count+1
    else 30 分钟内已计
        RL-->>API: counted=false, 不写库
    end
    API-->>R: 详情 + 评论 + {viewCount}
    R->>V: render(...) 写 #view
    R->>V: enterIn() M01 进场 (360ms)
    V->>T: build(tocJson) → 渲染 h2/h3 + 缓存 offsetTop 数组
    T->>SC: 注册 onScroll 回调
    loop 用户滚动
        SC->>T: rAF 节流传入 scrollY / progress
        T->>T: 二分查缓存数组定位当前章节
        T->>T: 指示条 translateY 到目标 (M11, 260ms)
        SC->>U: 顶栏 scaleY(.875)+内容 translateY(-3px) (M02)
        SC->>U: 进度条 scaleX(progress) (M12)
    end
```

### 4.3 后台登录 → 写文章 → 保存 → 审核评论

```mermaid
sequenceDiagram
    autonumber
    participant A as 站主
    participant L as login.js
    participant AU as /api/auth
    participant DB as MySQL
    participant ED as editor.js
    participant P as /api/admin/articles
    participant AS as ArticleService
    participant MK as MarkdownKit
    participant CM as /api/admin/comments/:id/moderate

    A->>L: /admin/login 输入账号密码
    L->>AU: POST /api/auth/login
    AU->>DB: SELECT admin_user WHERE username=?
    DB-->>AU: password_hash
    AU->>AU: bcryptjs.compare() → jwt.sign({sub,id}, 7d)
    AU-->>L: Set-Cookie atblog_token=...; HttpOnly; SameSite=Lax
    L->>R: router.navigate('/admin') → layout=admin (无头像栏)
    A->>ED: /admin/posts/new 输入 Markdown, 点预览
    ED->>ED: 本地 marked 预览（仅展示；不作为落库依据）
    A->>ED: 点「保存」
    ED->>P: POST /api/admin/articles {title,slug,contentMd,...}
    P->>P: requireAuth() 验 JWT
    P->>AS: save(payload)
    AS->>MK: render(contentMd) → sanitize → injectHeadingIds
    MK-->>AS: {contentHtml, tocJson}
    AS->>AS: metaService 算 wordCount/readingMinutes
    AS->>AS: slug.buildUrlKey + dedupe → url_key
    AS->>DB: BEGIN → UPSERT article + 同步 article_tag → COMMIT
    DB-->>AS: id, url
    AS-->>ED: {code:0,data:{id,url}}
    ED->>A: 提示「已保存草稿/已发布」
    A->>CM: 后台审核某条 pending 评论 → status=approved
    CM->>DB: UPDATE comment.status + UPDATE article.comment_count=comment_count+1
```

### 4.4 WordPress 导入 + 旧链 301（风险 3 的关键时序）**（导入部分已作废，见 §9；保留仅为设计演进记录）**

```mermaid
sequenceDiagram
    autonumber
    participant A as 站主
    participant D as dashboard.js
    participant I as /api/admin/import/wordpress
    participant IM as importer.js
    participant UL as upload.js
    participant MK as MarkdownKit
    participant SK as slug.js
    participant DB as MySQL
    participant O as 老读者

    A->>D: 选择 WXR 文件点「从 WordPress 导入」
    D->>I: POST multipart (requireAuth, ≤30MB)
    I->>UL: fileFilter 白名单 xml/json → 落临时文件
    I->>IM: parseWxr(buffer)
    IM->>IM: 提取 posts/pages/terms/comments/附件URL
    loop 每条实体
        IM->>MK: 正文 HTML → sanitize-html 白名单（去 script/onerror/javascript:）
        IM->>SK: url_key=Y/M/D/slug; 冲突加 -2; source=wordpress + source_id=WP ID
        IM->>DB: UPSERT ON (source,source_id) → 重复导入不产生副本
        IM->>DB: comment.created_at = WP comment_date (原时间戳保留)
    end
    IM-->>I: {articles:{ok,fail,updated},...skipped}
    I-->>D: 成功/失败条目数反馈
    O->>DB相关: GET /2026/10/12/好久不见 (老书签)
    Note over O,DB相关: 新站详情路由与 WP 永久链接同构 → 直接命中 200，无需 301
    O->>DB相关: GET /?p=123 或 /feed/ 或 /shuoshuo
    DB相关->>DB: 查 source_id=123 的 url_key / 读 legacy_redirects
    DB相关-->>O: 301 Location: /YYYY/MM/DD/slug 或 /rss.xml 或 /notes
```

---

## 5. 动效落地方案（对应风险 2）

### 5.1 SPA 路由契约（不可做成 MPA）

- **唯一入口**：`assets/js/router.js` 的 `Router` 实例。`navigate(path, {replace, pop})` 内部用 `history.pushState/replaceState`；`window.popstate` 回退也走同一函数。**站内链接一律 `<a href="/真实路径" data-link>`**，全局委托拦截 click，阻止默认整页跳转；只有 `target=_blank`、下载链接、外域链接放行。
- **生命周期**（前台与后台完全一致，只是 `data-layout` 与视图工厂不同）：

  | 阶段 | 类名 / 状态 | 动作 |
  | --- | --- | --- |
  | 1 beforeLeave | `#view.is-leaving` | 180ms：`opacity 1→0; translateY(0→-8px)`；调用当前视图 `destroy()` 解绑 observer/scroll 回调 |
  | 2 swap | `#view` | 清空并写入新视图 HTML；`document.body.dataset.layout = route.layout`（site/admin/login） |
  | 3 enter | `#view.is-entering` → 下一帧移除 | 强制 reflow 后移除类，触发 `opacity 0→1; translateY(12px→0)` 360ms out-quint = M01 |
  | 4 afterEnter | `#view.is-ready` | 调视图 `mount()`：TOC 构建、IntersectionObserver 注册、代码高亮等 |

- **并发保护**：维护 `navToken`，每次导航自增；异步数据返回时若 token 已变则丢弃结果，避免快速连点导致旧内容覆盖新内容（也满足「动效可中断」）。
- **09 全屏菜单 / 13 动效规格不是路由**：菜单由 `menu.js` 控制 `aria-hidden` + `.is-open`，不产生历史记录；13 无产品页面。全屏菜单打开时 Router 不切换视图，避免两套动画打架。
- **后台同构**：`/admin/login` 为 `layout=login`（无顶栏/常驻栏），`/admin`、`/admin/posts/new` 为 `layout=admin`（有顶栏、无常驻栏）。二者进入/离开都走上述同一套类名。

### 5.2 stagger 与 reduced-motion 的**统一降级点**

- 所有逐项延迟动画（M05 菜单分栏 60ms、M07 列表卡片 70ms、M06 收起 30ms）**必须**调用 `MotionKit.stagger(nodes, {step, duration, keyframes})`，禁止在视图里手写 `setTimeout` 或内联 `transition-delay`。
- `MotionKit.isReduced()` 读 `matchMedia('(prefers-reduced-motion: reduce)').matches` 并监听 change；降级时 `stagger()` 直接给所有节点加 `.is-shown`（`opacity:1; transform:none`，过渡仅 100ms 透明度），**同时全部显示，不保留 stagger**。菜单关闭同理瞬时完成。
- `motion.css` 保留设计稿 5.4 的全局 `@media` 兜底（`.01ms` / 1 次 / `.1s`），作为 JS 未加载时的第二道保险；两层一致，不会互相打架。
- 循环动画 M09/M10 在 reduced 下由同一媒体查询关闭；同屏循环数由 `components/rails.js` 保证 ≤2（M09+M10），进度条 M12 是滚动驱动不算循环。

### 5.3 M02 与「只动 transform/opacity」冲突的**裁决**

> **裁决：不改设计数值，也不开例外——把 M02 从「改 height」重写为「两层纯 transform 的视觉压缩」，最终视觉仍是 48→42px，且完全遵守 5.1 总原则。**

实现机制（`.topbar` 外层布局盒**始终** `height:48px; overflow:hidden`）：

| 层 | 属性 | 常态 | 滚动 >40px |
| --- | --- | --- | --- |
| `.topbar__bg` | `transform: scaleY()`，源点 `top` | `scaleY(1)` → 视觉高 48px | `scaleY(.875)` → 视觉高 **42px**（48×.875） |
| `.topbar__content` | `transform: translateY()` | `translateY(0)` | `translateY(-3px)`（内容中心由 24px 移到 21px，正好居中于 42px 带） |
| `.topbar__wash` | `opacity` | `0` | `.08`（背景透明度，设计稿要求） |

- 三属性全部 GPU 合成，外层布局盒不动 → 页面其余元素**零重排**，比直接动 `height` 性能更好，且像素结果与设计稿一致。
- 时长 240ms / `standard` 曲线不变；向上滚动 `scroll < 40px` 时反向恢复，用同一个 `.is-compact` 类切换（可中断，从当前值过渡）。
- `scroll.js` 只做 rAF 节流的状态判定，不在回调里读 `offsetTop`（M02 判定用 `window.scrollY`，O(1)）。

### 5.4 其余动效的关键落点

| 编号 | 落点 | 关键实现 |
| --- | --- | --- |
| M01 | `router.js` + `motion.css` | 见 5.1，360ms / out-quint |
| M03/M04/M05/M06 | `menu.js` | 菱形旋转 + 遮罩 opacity + `stagger(columns,{step:60})`；关闭三方式（X / 遮罩空白 / ESC），倒序 30ms |
| M07/M08 | `motion.js` + `views/*.js` | `IntersectionObserver` 分批 ≤8；分类 chip 先 `.is-fading`（160ms）再重渲染 + M07 入场 |
| M11 | `components/toc.js` | `build()` 时缓存 `getBoundingClientRect().top + scrollY` 数组；滚动用 rAF + 二分定位；指示条只 `translateY` |
| M12/M13 | `components/topbar.js` / `floating.js` | `scaleX` 以左为原点；回顶 `scrollTo({behavior:'smooth'})` 500ms |
| M14/M15/M16/M17/M18 | `components.css` / `motion.css` | hover 180ms；图片 IO 触发；说说展开；404 徽章 600ms/out-back/200ms 延迟；搜索面板遮罩 + `scaleY` |

---

## 6. 任务列表（最关键，工程师严格按序实现）

### 6.1 任务总表（**共 5 个任务**，按依赖顺序）

| 任务 | 名称 | 涉及文件（相对路径） | 做什么 | 验收点 | 依赖 |
| --- | --- | --- | --- | --- | --- |
| **T01** | 项目基础设施与启动链路 | `package.json`、`package-lock.json`、`package.json` 的 8 依赖、`.npmrc`、`.env.example`、`.gitignore`、`ecosystem.config.js`、`server.js`、`server/app.js`、`server/config.js`、`server/logger.js`、`server/errors.js`、`server/response.js`、`server/middleware/cacheHeaders.js`、`scripts/verify-node16.js`、`index.html`（外壳骨架重写）、`docs/DEPLOY.md` | 建空仓库 git init；按 1.3 精确锁版本生成 lockfile；搭 Express 骨架与中间件顺序（错误/缓存/静态/JSON）；SPA fallback `sendFile(index.html)`；统一响应与错误码；重写 `index.html` 三段式骨架（`data-layout` 钩子、module 入口、真实路径导航）；写 Node16.9 验收脚本与宝塔部署文档 | `npm ci` 在 Node 16.9 成功；`node scripts/verify-node16.js` 四项全绿；`GET /api/health` 返回 `{code:0}`；`index.html` 在浏览器打开无 404 资源；报告依赖树中无任何 18+ 包 | — |
| **T02** | 数据库、鉴权与公共服务底座 | `sql/schema.sql`、`sql/seed.sql`、`server/db.js`、`server/auth.js`、`server/ipHash.js`、`server/ratelimit.js`、`server/markdown.js`、`server/slug.js`、`server/upload.js`、`server/scripts/seed-admin.js`、`docs/DEPLOY.md`（补 DB 章节） | 执行 10 张表 DDL + config 种子；mysql2 连接池与事务封装；JWT + HttpOnly Cookie + `requireAuth`；`ipHash` 取 XFF 首跳；双层限流器（Map 窗口 + DB 唯一键）；marked+sanitize+TOC 提服务；slug 生成/去重/301 判定；multer 白名单；管理员初始化脚本 | `mysql < schema.sql` 在 8.4.4 零错误；用 `caching_sha2_password` 账号能连库；登录→拿 Cookie→`/auth/me` 通；`<script>`/`onerror`/`javascript:` 被过滤；同名 slug 加 `-2`；同一 IP 30min 内 view 只计 1 次 | T01 |
| **T03** | 公共只读 API + 全局框架与动效引擎 | `server/routes/{index,site,articles,categories,tags,notes,archive,links,search,rss}.js`、`server/services/{articleService,noteService,archiveService,metaService}.js`、`server/middleware/legacy.js`、`assets/css/{tokens,base,layout,components,motion}.css`、`assets/js/{main,router,motion,api,dom,store,scroll,icons}.js`、`assets/js/components/{topbar,rails,menu,searchPanel,footer}.js` | 实现全部 GET 只读接口与 RSS、旧链 301；把设计系统 1:1 落成 CSS 变量与四断点；`Router` 生命周期 + M01；`MotionKit` 统一 stagger/降级；顶栏 M02 两层 transform、进度 M12、全屏菜单 M03–M06、搜索面板 M18、纸纹与内联 SVG 图标 | 10 个只读接口用真实/种子数据返回正确结构；RSS 通过格式校验；`/2026/10/12/好久不见` 中文路径命中且尾斜杠/双重编码 301 正确；4 断点无溢出重叠；M01–M06/M12/M18 时长曲线一致；`prefers-reduced-motion` 下 stagger 同时全显 | T01,T02 |
| **T04** | 前台业务页面与写入交互 | `assets/js/views/{home,articles,articleDetail,archive,notes,about,links,search,notFound}.js`、`assets/js/components/{toc,floating,comments}.js`、`server/routes/{comments,stats}.js`、`server/services/commentService.js`、`assets/css/components.css`（补 TOC/评论样式） | 完成前台 9 个视图与分类原地筛选（M08）；文章详情 TOC 生成/高亮/移动抽屉（M11）+ 缓存位置数组 + rAF；评论提交与审核后展示；阅读量/点赞调限流接口；回顶 M13、图片懒加载 M15、说说展开 M16、404 徽章 M17；搜索面板与结果页联动 | 12 页逐项对 `design-preview.html` 一致；TOC 高亮与滚动同步、抽屉可用；评论提交落 pending 不前台显示；同 IP 短时重复点赞只计 1 次；列表入场分批 ≤8、滚动无掉帧；404 保留全局框架 | T03 |
| **T05** | 后台管理与交付验证 | `assets/js/admin.js`、`assets/js/views/admin/{login,dashboard,editor,manage}.js`、`assets/css/admin.css`、`server/routes/{auth,admin}.js`、`server/services/importer.js`（已作废，见 §9，不创建）、`scripts/verify-node16.js`（终版）、`docs/DEPLOY.md`（终版）、全量联调修复 | 登录页 + 仪表盘 4 统计卡 + 写文章（Markdown 工具栏/预览/发布设置/分类标签/封面 + **localStorage 草稿暂存**，见 §9.3）；后台其余管理菜单（P1）；全站 Node16.9 冒烟与 QA 交接。**WordPress 导入（R22）已取消，不实现** | 登录→写文章→保存后字数/时长/TOC 正确落库并前台可见；审核评论后计数 +1；离开编辑页后重进可恢复本地草稿；在 Node 16.9 完整跑通全部 P0 验收项 | T02,T03,T04 |

### 6.2 任务依赖图（Mermaid）

```mermaid
graph TD
    T01["T01 基础设施与启动链路<br/>配置+入口+响应契约+外壳"]
    T02["T02 数据库/鉴权/服务底座<br/>schema+JWT+限流+Markdown+slug"]
    T03["T03 公共API+全局框架+动效<br/>GET接口+CSS系统+Router+MotionKit"]
    T04["T04 前台业务页面+写入交互<br/>9视图+TOC+评论+防刷"]
    T05["T05 后台/导入/交付验证<br/>登录+编辑器+WP导入+16.9验收"]

    T01 --> T02
    T01 --> T03
    T02 --> T03
    T03 --> T04
    T02 --> T05
    T03 --> T05
    T04 --> T05
```

> 依赖设计说明：T02 与 T03 均只依赖 T01，可并行起步；T05 依赖 T04 仅为最终联调，后台 API 本身可在 T02 完成后先行开发。工程师若单人串行，按 T01→T02→T03→T04→T05 即可。

---

## 7. 共享知识（跨文件强约定，违反即联调失败）

### 7.1 CSS 变量命名（全在 `tokens.css`，其他文件禁止硬编码色值）

```
--paper:#F3EFE6; --paper-deep:#EAE3D5; --white:#FBF8F1;
--ink:#4A3B32; --ink-soft:#7A6A5D;
--rose:#B98A76; --rose-deep:#9C6F5C; --rose-pale:#D9BEAF;
--gold:#C6A262; --accent:#D44C6B; --line:rgba(120,90,70,.22);
--font-zh-title:"Songti SC","Noto Serif SC",Georgia,serif;
--font-zh-body:"PingFang SC","Microsoft YaHei",sans-serif;
--font-en:Georgia,serif; --font-code:Consolas,monospace;
--ease-standard:cubic-bezier(.2,0,0,1);
--ease-out-quint:cubic-bezier(.22,1,.36,1);
--ease-in-out-quart:cubic-bezier(.76,0,.24,1);
--ease-out-back:cubic-bezier(.34,1.56,.64,1);
--topbar-h:48px; --topbar-h-compact:42px;
--rail-left:186px; --rail-right:158px; --canvas-max:1180px;
--dur-m01:360ms; --dur-stagger-step:70ms;
```
- `accent` 全站 ≤3 处（NEW 角标等）；正文禁止 `#000`。暗色模式本期只保证变量可覆盖，不实现切换 UI。
- 命名规范：CSS `kebab-case`；JS `camelCase`；DB `snake_case`；API JSON `camelCase`（DB 行 → JSON 在 Service 层显式映射，不直接透传）。

### 7.2 API 契约

- 所有响应（含错误）`{code, data, message}`；`code=0` 成功；分页固定 `{list,total,page,pageSize,pages}`。
- 错误码表：`0` ok；`40001` 参数错误；`40100` 未登录；`40300` 无权限；`40400` 不存在；`40901` 唯一键冲突（slug/点赞重复）；`42901` 触发限流；`41301` 文件过大/类型不符；`50000` 内部错误。HTTP 状态码与 code 对应（42901→429 等）。
- 时间：DB `DATETIME` 存 UTC；API 输出 `YYYY-MM-DDTHH:mm:ssZ`；展示层统一转北京时间（唯一实现 `assets/js/timezone.js`，固定 +8 算术，不依赖服务器 tzdata），左栏 UPDATE 与卡片用 `MM.DD` / `YYYY.MM.DD`。后台录入按北京时间填写，提交前转回 UTC ISO。
- 鉴权 Cookie 名 `atblog_token`，`HttpOnly; SameSite=Lax; Max-Age=604800; Path=/`（生产加 `Secure` 由部署文档说明）；前端 `api.js` 统一 `credentials:'same-origin'`。

### 7.3 前端类名与 DOM 契约

- 视图根：`#view.view`；状态类 `.is-leaving` / `.is-entering` / `.is-ready`；布局：`body[data-layout="site|admin|login"]`。
- 动效元素统一打 `data-motion="stagger|fade|loop"` + `data-motion-group`，`MotionKit` 按 group 批量查找。
- 顶栏三组层：`.topbar__bg` / `.topbar__content` / `.topbar__wash` + 状态类 `.is-compact`（M02 三层，见 5.3）。
- TOC：`[data-toc-id]` 标题锚点，`[data-toc-link]` 目录项，`.is-active` 当前项，指示条 `.toc-indicator`（仅 `translateY`）。
- 站内链接一律带 `data-link` 属性供 Router 委托拦截；`href` 写真实路径，不用 `#`。

### 7.4 性能与 SEO 约定

- 首屏同步 CSS 仅 `tokens/base/layout/components`；`motion.css`、`admin.css` 用 `rel="preload" as="style" onload` 或动态 `<link>` 延迟注入（后台路由才加载 admin.css）。
- 列表入场 `IntersectionObserver` 每批 ≤8；滚动相关监听只挂在 `scroll.js` 的单一 rAF 循环上，其他模块注册回调，禁止各自 `addEventListener('scroll')`。
- 404：服务端对未命中且非 `/api` 的 GET 返回 `index.html`（200）由前端渲染 404 视图；前端在 `notFound.js` mount 时请求 `/api/site/route-exists?path=...` 若确不存在则用 `history.replaceState` 保持 URL 并展示 404 内容（宝塔静态层不做状态码替换，避免复杂重写）。**对 SEO 更友好的替代**（若 QA 要求真实 404 状态）：服务端在 fallback 前用一条轻量查询判断已知路由前缀，未知则 `res.status(404).sendFile(index.html)`——T03 实现时采用此方式。
- SEO：文章详情 meta description 用 `summary`；`<title>` = `标题 · ZTGD 的小窝`；`sitemap.xml` 非本期范围。

### 7.5 安全约定

- **所有** SQL 经 mysql2 占位符参数化；`LIKE` 查询用 `ESCAPE` 或escape `%`/`_`，禁止拼接用户输入进 SQL。
- 所有用户/导入产生的 HTML 出站前经 `sanitize-html`：禁 `script/iframe/object/embed/style/form`，禁 `on*` 事件属性，URL 协议仅 `http/https/mailto`。
- 上传：扩展名 + 魔数双白名单（jpg/png/webp/gif），文件大小 ≤5MB，落盘文件名用 `randomBytes` 重命名（不保留用户文件名）。
- `app.set('trust proxy', 1)`（宝塔 Nginx 反代），`ipHash` 取 `X-Forwarded-For` **第一跳**并 `sha256(ip + IP_PEPPER).slice(0,32)`，DB 不存明文 IP。
- 限流失效策略：进程内 Map 在重启后清零（可接受，DB 唯一索引兜住点赞永久唯一；view 30min 窗口重启后最多多计一次）；`visit_record` 在服务启动与每 24h 用 `DELETE ... LIMIT 1000` 循环清理 30 天前记录（分批防长锁）。单实例前提由 `ecosystem.config.js` 的 `instances:1` 保证；若未来多实例，必须把 Layer A 换成 DB/Redis。

---

## 8. 待明确事项（**给出默认假设，不阻塞开发**）

| # | 歧义点 | 默认假设（工程师按此实现） | 若用户改口的调整成本 |
| --- | --- | --- | --- |
| A1 | 设计稿 `index.html` 空壳把头像栏放**右侧**，DESIGN_SPEC 2.4/3.2 说是**左常驻栏** | 以 DESIGN_SPEC 为准：桌面端**左栏 186px** 常驻，右栏 158px 标语/TOC；空壳的 `.avatar-rail` class 复用但改 `order/grid-column` 到左侧 | 仅 `layout.css` 一处 |
| A2 | 文章详情路由 `/:year/:month/:day/:slug` 会与 `/category/:slug`、`/tag/:slug`、`/archive` 等前缀路由冲突 | Router 按「静态前缀路由优先，日期正则 `^\/\d{4}\/\d{2}\/\d{2}\/.+$` 兜底」注册顺序匹配；Express 侧 `/api` 与页面路由分离，无冲突 | 路由表顺序微调 |
| A3 | M01 离开动画时长未定义（设计只给进入 360ms） | 离开定 180ms（`out-quint` 反向），总切换 ≤540ms；可中断由 `navToken` 保证 | `motion.css` 一个变量 |
| A4 | 评论是否需要邮件通知 / 站点是否需要 sitemap | sitemap 仍列 v1.1；**邮件通知本期已实现**（SMTP 发信 + 前台回复，见 `docs/ARCH-MAIL-NOTIFY.md`）：新评论北京 08:00/20:00 两次汇总，回复免审核直接公开并即时通知 | 新增服务，不影响现有结构 |
| A5 | 字数统计口径（中文按字 vs 英文按词） | `wordCount = CJK 字符数 + 英文单词数（正则 [A-Za-z0-9]+ 匹配数）`；`readingMinutes = max(1, ceil(wordCount/300))`；统一在 `metaService` 实现，前端不重复计算 | 一个函数 |
| A6 | WordPress 图片是本地附件还是外链；是否下载到本地 | 默认**保留原 URL 外链**不下载（避免迁移期大量出站请求与 16.9 网络兼容问题）；若需本地化，后续在 importer 增加可选下载步骤（用 `https.get` 自写，不用全局 fetch） | importer 增一个开关 |
| A7 | 暗色模式 CSS 变量是否本期就要能切 | 只保证变量结构与 `paper/ink/rose` 可覆盖，**不提供切换入口与完整暗色值**，设计稿 2.1 的暗色值写进注释备用 | 加一份 `tokens-dark.css` |
| A8 | 后台 9 项管理菜单中媒体库/数据备份深度 | 本期提供入口 + 基础列表/上传视图（P1），完整备份导出列为后续；不阻塞 T01–T04 | `manage.js` 增页 |
| A9 | `config` 中 NOW READING / SPECIAL 专题内容来源 | 默认读 `config` 表 JSON（`now_reading`、`special_links`），后台设置页可编辑；无数据时展示设计稿占位文案 | 无 |
| A10 | 登录页是否需要验证码 / 失败锁定 | 本期不做（个人站，bcryptjs + JWT 足够）；限流只覆盖前台写操作，登录接口有需要再加 | T02 auth 模块增判断 |

---

## 附录：交付核对清单（供 QA 直接引用）

- [ ] `node -v` = 16.9.x 下 `npm ci && npm start` 成功；`verify-node16.js` 全绿
- [ ] 依赖树恰为 8 个生产依赖，无 MUI/Antd/Tailwind/图标库，无 18+ 包
- [ ] 10 张表在 MySQL 8.4.4 建表成功；`caching_sha2_password` 账号可连
- [ ] 12 个页面 + 404 + 登录页与设计稿逐项一致；4 断点无溢出
- [ ] M01–M18 时长/曲线/延迟一致；`prefers-reduced-motion` 下 stagger 同时全显
- [ ] 中文 slug 详情 200；尾斜杠/双重编码/`?p=`/`/feed/` 等 301 正确；重复导入不新增副本
- [ ] TOC 自动高亮 + 2px 指示条 + 移动抽屉；评论审核流程与计数正确
- [ ] 阅读量 30min 去重、点赞同 IP 唯一、评论 30s 间隔；无 Redis
- [ ] 首屏无阻塞资源、滚动无掉帧；Markdown/导入内容无 XSS

---

## 9. 变更记录（2026-11-18）

> 本节记录设计定稿后与实现侧的偏差，用于**保留设计演进痕迹**。原文第 1–8 章**不删除**；凡本节标注「作废」的条目，以本节为准。

### 9.1 R22 WordPress 导入器取消（作废）

经产品侧决定，本期**不交付** WordPress 导入功能，R22 由 P1 调整为不实现（v1.1 再议）。相应地以下设计条目作废：

| 作废条目 | 原位置 | 处理 |
| --- | --- | --- |
| `server/services/importer.js` | §2 文件清单第 137 行、§6.1 T05 行 | 文件不创建；两处均已标「（已作废）」 |
| `POST /api/admin/import/wordpress` | §3.3 后台接口表 | 路由删除，接口清单该项作废 |
| 仪表盘「从 WordPress 导入」UI | §4.10 / §6.1 T05 | 前端不实现 |
| `upload.js` 的 `importUpload`（导入文件专用 multer 实例） | §2 / §3.3 | 删除；`upload.js` 仅保留封面/图片上传 |
| 导入时序 | §4.4 / `docs/sequence-diagram.mermaid` 图 4 | 保留为设计演进记录，标题与文件头注释均标「已作废」 |
| `docs/DEPLOY.md` 导入操作章节 | §2 | 删除 |

**验收影响**：原 T05 验收点中「导入含中文 slug 与旧评论时间的数据无重复、无 XSS；重复导入不新增副本」随功能取消，不再作为本期验收项。

### 9.2 `source` / `source_id` 列已删除（覆盖此前「保留为预留」的裁决）

> 本节取代 2026-11-18 早先「两列保留为预留」的判断——事实已变，以本节为准。

`article`、`category`、`tag`、`note`、`comment` 五张表的 `source` / `source_id` 两列**已从 schema 中彻底删除**，连同 `uk_source (source, source_id)` 唯一键一并移除（`sql/schema.sql` 文件头说明块同步删除，`sql/seed.sql` 的 INSERT 去掉这两列）。

**为什么删**：产品侧决定改为**后台逐篇重新录入**，永远不会有 `source='wordpress'` 的数据，两列成为死字段；与其保留并长期标注「预留」，不如直接删除更干净，避免误导后续维护者以为仍存在导入链路。

**连带影响**：
1. `server/middleware/legacy.js` 中按 `WHERE source='wordpress' AND source_id=?` 反查文章的查询**已删除**；`/?p=<id>` 因无 id→文章的映射来源，**降级为 `301 /articles`**（导流到文章列表——比 404 友好，也比跳到错误文章安全）。
2. service 层 4 条 INSERT（`articleService.ensureTag` / `create`、`noteService.create`、`commentService.create`）已去掉 `source` 列、参数个数对齐；`adminToDto` 不再返回 `source`。
3. `server/markdown.js` 的 `injectHeadingIds()`（导入器专用、零调用）已删除。
4. **slug 唯一性不受影响**：仍由 `uk_url_key (url_key)` 保证；`uk_source` 删除不削弱任何约束。

### 9.3 新增：写文章页 localStorage 草稿暂存

后台写文章页（`assets/js/views/admin/editor.js`）新增本地草稿暂存能力，**不依赖任何后端接口与额外依赖**：

- **存储键**：`atblog:draft:<articleId|new>`；值 = `{title, slug, contentMd, categoryId, tagIds, summary, coverUrl, status, allowComment, savedAt}` 的 JSON。
- **写入时机**：编辑区内容变化后**每 5 秒**节流写一次；输入框 `blur`（失焦）时立即写；路由 `destroy()`（离开页面）时同步写。
- **恢复时机**：进入 `/admin/posts/new` 或 `/admin/posts/:id/edit` 时，若检测到草稿且 `savedAt` 晚于服务端 `updatedAt`，顶部弹出「发现未保存草稿（保存于 MM-DD HH:mm），是否恢复？」提示条，用户确认后回填；拒绝或保存成功后清除该键。
- **边界**：仅在 `localStorage` 可用时启用（`try/catch` 包裹，隐私模式降级为不暂存）；草稿内容不落库、不上传，纯浏览器本地；多标签页不保证同步（可接受，个人站单编辑器场景）。

### 9.4 依赖清单不变

取消导入器**不减少**依赖数量：导入器原本即**手写扫描 WXR/JSON、零 XML 解析库依赖**（未使用 `xml2js` / `fast-xml-parser` 等）。因此 §1.3 的 **8 个生产依赖保持不变**，仍无任何 XML/解析类第三方包。

### 9.5 其他未受影响章节

§1 选型、§2 其余文件、§3.1 DDL（其 `source/source_id` 列与 `uk_source` 已按 §9.2 删除，`uk_url_key` 保留）、§3.2 中文 slug、§3.3 除导入外接口、§5 动效、§6 除 T05 导入部分外的任务、§7 共享知识、§8 待明确事项（其中 A6「若需本地化后续在 importer 增加」为未来设想，随导入器作废一并搁置）均维持原样。
