# 朋友圈（友链文章聚合）— 系统设计与任务分解

> 文档版本：2026-12-02 ｜ 架构师：Bob ｜ 上游：friends-circle-prd-20261202.md
> 目标仓库：`A:\002Git\atblog`（Node 16 + Express 4 + MySQL 8 + 原生 ESM SPA）

---

## 第一部分 · 系统设计

### 1. 实现方式

#### 1.1 核心技术难点与对策

| 难点 | 对策 |
| --- | --- |
| Node 16 无全局 `fetch`、无 DOMParser | 抓取用内置 `http`/`https` 模块；RSS/Atom 用受控正则 + CDATA/实体解码自研轻量解析，零新增 npm 依赖 |
| 单源故障不能拖垮整页 | 逐源 `try/catch` 串行抓取；失败仅记日志并保留该源旧缓存；接口永远只读缓存，不触发抓取 |
| 后台可改条数且需即时生效 | 抓取按配置上限保留缓存，**展示条数在查询时按 `max_posts` 裁剪**（窗口函数），改完条数前台下一次请求即生效，抓取器无需感知配置变化 |
| 头像/站名可能变化 | 缓存表**不冗余**来源字段，接口 `JOIN link` 实时取 `name/logo_url/logo_text`，link 表极小，JOIN 成本可忽略 |
| 时区口径统一 | DB/接口存 UTC；接口输出 ISO 8601（带 Z）；前端统一用 `window.BeijingTime.formatDate()` 按 UTC+8 展示 |
| 少改文件 / 零注释 | CSS 追加到现有 `components.css`（不动 index.html）；抓取+调度合并为单一 `friendsService.js`；自有代码零注释 |

#### 1.2 框架与模式

- **后端**：沿用 Express 4 + mysql2；新增一个 service（抓取/解析/入库/查询/调度）+ 一个只读 route；定时器参照 `mailScheduler.js` 的 `start()/stop()` + `unref()` 模式，但**不需要邮件的水位/claimKey 幂等**。
- **前端**：沿用原生 ESM 视图工厂（`render/mount/destroy`）+ History Router；站内跳转一律用 `a[data-link]`（router 拦截），文章原文用 `target="_blank" rel="noopener noreferrer"`。
- **架构模式**：分层 —— 数据层（SQL/迁移）→ 服务层（friendsService）→ 接口层（routes）→ 视图层（views）。前台单向只读缓存。

### 2. 文件清单（相对仓库根，共 14 个实现文件）

| # | 路径 | 类型 | 改动要点 |
| --- | --- | --- | --- |
| 1 | `sql/schema.sql` | 改 | `link` 加 `max_posts`；新增 `friend_post` 表（新库建模） |
| 2 | `sql/migrations/2026-12-02-friends-circle.sql` | 新 | 幂等加列 + `CREATE TABLE IF NOT EXISTS`（存量库升级） |
| 3 | `server.js` | 改 | 引入并 `friendsService.start()`；shutdown 里 `friendsService.stop()` |
| 4 | `server/services/friendsService.js` | 新 | 抓取 + RSS/Atom 解析 + upsert + 裁剪查询 + 30min 调度 |
| 5 | `server/routes/friends.js` | 新 | `GET /api/friends/posts`，只读缓存 |
| 6 | `server/routes/index.js` | 改 | `router.use('/friends', friends)` |
| 7 | `server/routes/admin.js` | 改 | link 列表/新增/编辑 SQL 加 `max_posts` |
| 8 | `server/services/linkService.js` | 改 | `toAdminDto` 加 `maxPosts`；新增 `maxPosts()` 校验 |
| 9 | `assets/js/views/friends.js` | 新 | 朋友圈视图：标题/空状态/文章流 |
| 10 | `assets/js/main.js` | 改 | import + `router.register('/friends', createFriends, 'site')` |
| 11 | `assets/css/components.css` | 改 | 追加 `.friends-*` 样式（不新增 CSS 文件、不动 index.html） |
| 12 | `assets/js/views/links.js` | 改 | `page-sub` 与 `link-grid` 之间插入「更新」入口 |
| 13 | `assets/js/components/menu.js` | 改 | ABOUT 列加 `{ label: '朋友圈', url: '/friends' }` |
| 14 | `scripts/qa-friends-circle.js` | 新 | 真库端到端 + 静态检查 QA 脚本 |

### 3. 数据结构与接口

#### 3.1 数据库设计

**`link` 表新增列**

```sql
max_posts SMALLINT UNSIGNED NOT NULL DEFAULT 5
```

- 位置：`AFTER rss_url`；语义：该友链在朋友圈最多展示条数，**0 = 不展示该来源**；范围 0–50。

**新表 `friend_post`（文章缓存）**

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | BIGINT UNSIGNED AI | 主键 |
| link_id | BIGINT UNSIGNED NOT NULL | 来源友链 id（逻辑关联 link.id，不加物理外键，沿用仓库风格） |
| title | VARCHAR(300) NOT NULL | 标题（入库前纯文本化） |
| url | VARCHAR(500) NOT NULL | 原文链接（http/https） |
| summary | VARCHAR(500) NOT NULL DEFAULT '' | 摘要（纯文本 + 截断；无摘要存 ''） |
| published_at | DATETIME NOT NULL | UTC；RSS 发布时间，缺失时降级用 fetched_at |
| fetched_at | DATETIME NOT NULL | UTC；本次抓取时间 |
| — | UNIQUE KEY `uk_link_url` (link_id, url) | 去重：同一来源同一 URL 只存一条；跨来源可重复 |
| — | KEY `idx_pub` (published_at DESC) | 混排排序 |
| — | KEY `idx_link_pub` (link_id, published_at DESC) | 按源裁剪 + 缓存上限清理 |

**关键取舍（明确回答）**

- **不冗余 `source_logo` / `source_name`**：头像与站名由接口 `JOIN link` 实时取。理由：头像/站名会变，冗余会显示旧值；link 表行数极小，JOIN 成本可忽略；少一列少一处同步。
- **去重键用 `(link_id, url)`** 而非全局 `url`：不同朋友可能转载同一文章，应各自保留；同一来源重复推送则 upsert 覆盖。
- **抓取保留上限 50 条/源**（= `max_posts` 上限），**展示裁剪在查询时按 `max_posts`**：配置改动即时生效；缓存体积有界。

#### 3.2 类图（Mermaid）

```mermaid
classDiagram
    class Link {
        +BigInt id
        +String name
        +String url
        +String rssUrl
        +Int maxPosts
        +String status
        +String logoUrl
        +String logoText
    }
    class FriendPost {
        +BigInt id
        +BigInt linkId
        +String title
        +String url
        +String summary
        +String publishedAt
        +String fetchedAt
    }
    class FriendsService {
        -Boolean running
        -Object timer
        +start() void
        +stop() void
        +fetchAll() Promise~Object~
        +fetchOne(link) Promise~Number~
        +parseFeed(xml) Array~Object~
        +decodeEntities(s) String
        +stripTags(s) String
        +list() Promise~Array~
        +trimCache(linkId) Promise~void~
    }
    class FriendsRoute {
        +getPosts(req, res, next) Promise
    }
    class AdminRoute {
        +listLinks() Promise
        +createLink(body) Promise
        +updateLink(id, body) Promise
    }
    class LinkService {
        +maxPosts(value) Number
        +toAdminDto(row) Object
    }
    class FriendsView {
        +render() Promise~String~
        +mount() void
        +destroy() void
    }
    class ServerEntry {
        +boot() void
        +shutdown(signal) Promise
    }

    FriendsService "1" --> "0..*" Link : 读取 rss_url / max_posts
    FriendsService "1" --> "0..*" FriendPost : upsert / 裁剪
    FriendsRoute --> FriendsService : list()
    FriendsView ..> FriendsRoute : GET /api/friends/posts
    AdminRoute --> LinkService : 校验 maxPosts
    ServerEntry --> FriendsService : start() / stop()
```

#### 3.3 接口约定

**`GET /api/friends/posts`**（挂载点 `server/routes/index.js` → `/friends` → `friends.js` 的 `/posts`）

- 响应（沿用 `response.sendOk`：`{ code, data, message }`）：
  ```json
  {
    "code": 0,
    "message": "ok",
    "data": {
      "list": [
        {
          "title": "文章标题",
          "url": "https://friend.example/post/1",
          "summary": "纯文本摘要（最长约 200 字，前端再截 100）",
          "publishedAt": "2026-12-01T09:30:00Z",
          "sourceName": "朋友的博客",
          "sourceLogoUrl": "https://friend.example/logo.png",
          "sourceLogoText": "朋"
        }
      ]
    }
  }
  ```
- 查询语义：仅 `status='active'` 且 `max_posts>0` 的来源；按 `published_at DESC` 全局混排；每源 `ROW_NUMBER() OVER (PARTITION BY link_id ORDER BY published_at DESC, id DESC) <= max_posts`；`LIMIT 200` 兜底。
- 空状态：`list: []`（无数据 / 全部来源 max_posts=0 / 全部源被隐藏），前端展示空状态文案。
- 只查缓存，**不触发抓取**；`publishedAt` 由 `db.toIso()` 输出 ISO 8601 UTC。

### 4. 程序调用流程（Mermaid）

```mermaid
sequenceDiagram
    participant Boot as server.js
    participant Svc as friendsService
    participant Link as link 表
    participant Net as 友链 RSS
    participant Cache as friend_post 表
    participant View as friends.js 视图
    participant Route as friends.js 路由
    participant UI as 访客浏览器

    Note over Boot,Cache: ① 启动与定时抓取
    Boot->>Svc: start()
    Svc->>Svc: 立即异步 fetchAll() + setInterval(30min, unref)
    loop 每个 rss_url 非空的 active 友链
        Svc->>Link: SELECT id,name,logo,max_posts,rss_url
        Svc->>Net: http/https GET(rss_url, 超时10s, 上限2MB)
        alt 成功且 http(s) 200
            Net-->>Svc: XML
            Svc->>Svc: parseFeed → item/entry → 纯文本化+截断
            Svc->>Cache: INSERT ... ON DUPLICATE KEY UPDATE
            Svc->>Cache: 保留该源最新 50 条（清理多余）
        else 超时/非http(s)/解析失败
            Net-->>Svc: 错误
            Svc->>Svc: catch 记日志，保留旧缓存，继续下一源
        end
    end

    Note over UI,Route: ② 前台只读渲染
    UI->>View: 进入 /friends
    View->>Route: GET /api/friends/posts
    Route->>Svc: list()
    Svc->>Cache: JOIN link + ROW_NUMBER 按 max_posts 裁剪 + 倒序
    Cache-->>Svc: rows
    Svc-->>Route: list（ISO UTC）
    Route-->>View: {code:0,data:{list}}
    View->>View: escapeHtml 输出；BeijingTime.formatDate 展示

    Note over UI,Link: ③ 后台改条数
    UI->>Link: PUT /api/admin/links/:id {maxPosts:2}
    Note right of Link: 下次前台请求即按新值裁剪，无需等待抓取
```

### 5. 不清楚的地方与已采用默认值

无真正阻塞项。以下按"能合理默认则默认"原则确定，若产品有异议可调整但不阻塞实现：

| 事项 | 采用值 | 理由 |
| --- | --- | --- |
| 启动是否立即抓一次 | 是（启动后立即异步抓取，随后每 30min） | 新部署能尽快看到内容 |
| 展示来源范围 | 仅 `status='active'` 的友链 | 与前台友链页口径一致，避免待审核/隐藏外泄 |
| 摘要入库/展示长度 | 入库纯文本化截断 200 字；前端展示截断 100 字 | 留余量，前端规则独立 |
| 缓存保留上限 | 每源 50 条（= max_posts 上限） | 覆盖最大配置且有界 |
| 抓取并发 | 串行逐源 | 降低对朋友博客压力，隔离更简单 |
| 单源超时 / 响应体上限 | 10s / 2MB | 防挂死与异常大响应 |

---

## 第二部分 · 任务分解

### 6. 依赖包

**不新增任何 npm 依赖**（沿用 `express@4`、`mysql2`、Node 16 内置 `http`/`https`/`url`）。这是硬性偏好。

### 7. 任务列表（4 个任务，按共享契约可并行，均只依赖 T01）

#### T01 · 数据层与服务入口接线（P0）
- **文件**：`sql/schema.sql`、`sql/migrations/2026-12-02-friends-circle.sql`、`server.js`
- **依赖**：无
- **要点**：
  1. `schema.sql`：`link` 加 `max_posts SMALLINT UNSIGNED NOT NULL DEFAULT 5 AFTER rss_url`；新增 `friend_post` 表（字段/索引见 3.1，`ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`）。
  2. 迁移 SQL：参照 `2026-11-26-link-apply.sql` 用 `information_schema.COLUMNS` 判断幂等加列（`PREPARE/EXECUTE/DEALLOCATE`），再 `CREATE TABLE IF NOT EXISTS friend_post`；重复执行安全。
  3. `server.js`：顶部 `const friendsService = require('./server/services/friendsService');`；`listen` 回调内 `mailScheduler.start()` 之后加 `friendsService.start()`；`shutdown()` 内加 `friendsService.stop()`（放在 `mailScheduler.stop()` 旁）。

#### T02 · 服务端抓取、接口与后台字段（P0）
- **文件**：`server/services/friendsService.js`、`server/routes/friends.js`、`server/routes/index.js`、`server/routes/admin.js`、`server/services/linkService.js`
- **依赖**：T01（表结构 / start-stop 契约）
- **要点**：
  1. `friendsService.js`（零注释，CommonJS）：
     - `start()/stop()`：`setTimeout` 递归 + `unref()`，间隔 `30*60*1000`，`running` 防重入；`start()` 先立即 `fetchAll()` 再排下一次。
     - `fetchAll()`：读 `SELECT id,name,logo_url,logo_text,rss_url FROM link WHERE status='active' AND rss_url<>'' AND max_posts>0`；串行 `for...of` 调 `fetchOne`，整包 `try/catch`。
     - `fetchOne()`：`new URL(rss_url)` 仅允许 `http/https`；`http.get/https.get` + `req.setTimeout(10000)` + 响应累计字节 >2MB 则 `destroy()`；非 2xx 抛错；成功调 `parseFeed`。
     - `parseFeed(xml)`：正则匹配 `<item>...</item>` 与 `<entry>...</entry>`（`/gi`），逐块取 `title`、`link`（Atom 兼容 `<link href=".."/>` 与 `<link>..</link>`）、`pubDate|published|updated`、`description|summary|content`；`decodeEntities()` 解 `&amp;&lt;&gt;&quot;&apos;&#39;&nbsp;` 及数字实体；CDATA 去包裹；`stripTags()` 去 HTML 标签并压缩空白；摘要截断 200 字；时间 `new Date(s)` 无效则 `fetchedAt`；URL 非 http(s) 跳过该条。
     - upsert：`INSERT INTO friend_post (...) VALUES (?,?,?,?,?,?) ON DUPLICATE KEY UPDATE title=VALUES(title), summary=VALUES(summary), published_at=VALUES(published_at), fetched_at=VALUES(fetched_at)`。
     - `trimCache(linkId)`：取该源 id 按 `published_at DESC` 排序，超过 50 的 id 批量 `DELETE`。
     - `list()`：执行 3.3 的 JOIN + 窗口函数 SQL，`published_at` 经 `db.toIso()` 输出。
     - 导出 `{ start, stop, fetchAll, parseFeed, decodeEntities, stripTags, list }`（纯函数导出供 QA 复用）。
  2. `routes/friends.js`：`router.get('/posts', ...)` 调 `friendsService.list()` → `response.sendOk(res, { list })`。
  3. `routes/index.js`：在 `router.use('/links', links)` 之后加 `router.use('/friends', require('./friends'))`。
  4. `admin.js`：`GET /links` 的 SELECT、`POST /links` 的 INSERT、`PUT /links/:id` 的 UPDATE 均加 `max_posts`，值取 `linkService.maxPosts(body.maxPosts)`。
  5. `linkService.js`：`toAdminDto` 加 `maxPosts: Number(row.max_posts) || 0`（注意 0 不能被 `||` 吞掉，用显式判空）；新增 `maxPosts(value)`：空→5，`Number` 转换 NaN→5，`Math.floor` 后 clamp 到 0–50；导出。

#### T03 · 前台朋友圈页面与路由（P0）
- **文件**：`assets/js/views/friends.js`、`assets/js/main.js`、`assets/css/components.css`
- **依赖**：T01（接口契约，可与 T02 并行按契约开发）
- **要点**：
  1. `views/friends.js`：`createFriends()` 工厂；`render()` 调 `api.get('/api/friends/posts')`，捕获异常按空数据处理；结构：`<section class="friends-view"><h2 class="page-title">MOMENTS</h2><p class="page-sub">朋友圈</p>` + 文章流或空状态 `</section>`；每条：头像（`sourceLogoUrl` 图片，缺失降级 `sourceLogoText`/`sourceName` 首字，`alt` 为来源名）、标题 `<a href="url" target="_blank" rel="noopener noreferrer">`（不新增到朋友圈外的跳转入口，标题跳原文属文章本身）、摘要（有则显示，`Array.from(summary).slice(0,100).join('')` + 省略号）、时间 `window.BeijingTime.formatDate(publishedAt)`；所有动态文本 `escapeHtml()`。`mount()` 用 `MotionKit.observeList` 轻量入场，`destroy()` 清理。
  2. `main.js`：`import createFriends from './views/friends.js'`；`registerViews()` 内 `router.register('/friends', createFriends, 'site')`（紧跟 `/links`）。
  3. `components.css`：追加 `.friends-view`、`.friends-list`、`.friends-item`、`.friends-item__logo`、`.friends-item__body`、`.friends-item__title`、`.friends-item__summary`、`.friends-item__meta`、`.friends-empty` 等类，复用现有 `tokens.css` 变量与 `.page-title/.page-sub` 风格；含两档响应式（参考 `link-grid` 的 1179/1189 断点）。

#### T04 · 两处入口与 QA 验证（P0）
- **文件**：`assets/js/views/links.js`、`assets/js/components/menu.js`、`scripts/qa-friends-circle.js`
- **依赖**：T01（入口文案/路由契约，可与 T02/T03 并行）
- **要点**：
  1. `links.js`：`page-sub` 与 `<div class="link-grid">` 之间插入 `<p class="friends-entry">看看朋友们都<a href="/friends" data-link class="friends-entry__link">更新</a>了些什么吧</p>`（仅「更新」两字可点，`data-link` 走 SPA 跳转；不新增其他入口）。
  2. `menu.js`：`column('ABOUT', [...])` 内在 `{ label: '友链', url: '/links' }` 之后加 `{ label: '朋友圈', url: '/friends' }`（站内路径以 `/` 开头，`linkAttrs()` 自动返回 `data-link`）。不改 `index.html` 左栏。
  3. `qa-friends-circle.js`：参照 `docs/qa-e2e.js` 真库风格（无 mock、Node16 兼容、不用 fetch/randomUUID/.at），断言见第 8 节。

### 8. 验证方案（QA 断言清单）

新增 `scripts/qa-friends-circle.js`，分两组：

**A. 真库/接口（启动测试服务 + 直连 MySQL）**
1. 迁移后 `information_schema` 存在 `link.max_posts`，`friend_post` 表存在；重复跑迁移不报错。
2. `parseFeed()` 对 RSS2 `<item>` 与 Atom `<entry>` 各返回正确条数，title/link/pubDate/summary 提取正确；CDATA 与 `&amp;` 正确解码；非法 URL 被跳过；无 pubDate 降级 fetched_at。
3. `maxPosts` 校验：空→5、负数→0、>50→50、0 保持 0。
4. 单源失败隔离：插入一个 `rss_url` 指向不可达地址的 active 友链，执行 `fetchAll()` 不抛错，其他源缓存条数不减少。
5. 条数裁剪：某源 `max_posts=2` 且缓存有 5 条 → `/api/friends/posts` 中该源恰好 2 条；改为 0 → 该源 0 条；跨源按 `publishedAt` 全局倒序。
6. 接口只读：`GET /api/friends/posts` 前后 `fetched_at` 不变（不触发抓取）；空库返回 `list: []`。
7. 后台持久化：`POST/PUT /api/admin/links` 带 `maxPosts` 后，DB `link.max_posts` 值正确，GET 回显 `maxPosts` 正确（含 0）。
8. 路由可达：`GET /friends` 返回 200 HTML；`/api/friends/posts` 符合 `{code,data,message}`。

**B. 静态检查（读源码正则）**
9. 入口存在性：`links.js` 含 `看看朋友们都` + `>更新</a>` + `href="/friends"` 且全文仅一处；`menu.js` 含 `label: '朋友圈', url: '/friends'`；`index.html`/`leftnav` 无新增朋友圈入口。
10. 零注释：本次新增/修改的自有 `.js`/`.sql` 实现代码无行/块注释（QA 脚本自身除外，允许文件头说明）。
11. Node16 兼容：源码无 `fetch(`、`?.`、`??`、`.at(`、`randomUUID`。
12. 依赖不变：`package.json` 未被本次改动（无新增依赖）。

### 9. 共享知识（跨文件约定）

| 主题 | 约定 |
| --- | --- |
| 字段映射 | DB `snake_case` → 接口/前端 `camelCase`：`max_posts→maxPosts`、`published_at→publishedAt`、`logo_url→logoUrl` 等 |
| 来源字段 | 接口 `sourceName/sourceLogoUrl/sourceLogoText` 来自 `link.name/logo_url/logo_text`，实时 JOIN，缓存表不冗余 |
| 时间 | DB `DATETIME` UTC（用 `db.utcNow()`）；接口 `db.toIso()` → `YYYY-MM-DDTHH:mm:ssZ`；展示 `window.BeijingTime.formatDate()` → `YYYY-MM-DD`（UTC+8） |
| 空值 | `summary=''` 不渲染摘要；`logo_url=''` 降级首字；`published_at` 永不为空（无 pubDate 用 fetched_at）；`list` 永远是数组 |
| 条数语义 | `max_posts`：0=不显示、1–50=条数上限；默认 5；服务端 clamp 0–50，前端 input `min=0 max=50 step=1` |
| 转义责任 | 服务端入库做纯文本化（去标签+实体解码+截断）但**不做 HTML 转义**；接口返回原始文本；**前端展示统一 `escapeHtml()`**（含 href/src/alt 属性） |
| 链接安全 | 抓取与前端原文链接均校验 `http(s)`；站内跳转 `a[data-link]`；原文 `target="_blank" rel="noopener noreferrer"` |
| 类名/常量 | 前端样式前缀 `.friends-*`；调度间隔 `30*60*1000`、超时 `10000`、响应上限 `2*1024*1024`、缓存上限 `50`、摘要入库 `200`/展示 `100`，均定义在 `friendsService.js` 顶部常量与视图常量 |
| 口志/幂等 | 抓取失败只 `logger.warn`，不清缓存；迁移幂等；定时器 `unref()` 不阻塞退出；单源失败不中断循环 |

### 10. 任务依赖图（Mermaid）

```mermaid
graph LR
    T01[T01 数据层+入口接线] --> T02[T02 抓取/接口/后台字段]
    T01 --> T03[T03 前台页面+路由]
    T01 --> T04[T04 入口+QA]
    T02 -.接口契约.-> T03
    T03 -.联调.-> T04
```

> 说明：T02/T03/T04 仅依赖 T01 的契约即可并行开发；虚线为软协同（接口联调），非硬阻塞，最终按 T01→T02→T03→T04 集成验证。
