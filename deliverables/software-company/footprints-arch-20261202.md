# 足迹（地图打点记录页）— 系统设计与任务分解

> 文档版本：2026-12-02 ｜ 架构师：Bob ｜ 上游：`deliverables/software-company/footprints-prd-20261202.md`
> 目标仓库：`A:\002Git\atblog`（Node 16 + Express 4 + MySQL 8 + 原生 ESM SPA + History Router）
> 本文为设计文档，不含业务代码实现。

---

## 第一部分 · 系统设计

### 1. 实现方式

#### 1.1 核心难点与对策

| 难点 | 对策 |
| --- | --- |
| 天地图是全局 `T` 的老式 SDK，无模块化导入 | 官方 CDN 动态注入 `<script src="https://api.tianditu.gov.cn/api?v=4.0&tk=<tk>">`；`onload` 后判断 `window.T.Map/Marker/InfoWindow/LngLat` 齐全才初始化；8 秒超时降级；零新增 npm 依赖 |
| 用户自备 key，仓库绝不预置可用 key | 仅保留 config 项 `tiandituTk`（默认 `''`）；seed/migration 只写空占位；由 `server/routes/site.js` 公开白名单下发；后台 hint 写明申请入口与域名白名单 |
| 配置异步竞态 | `main.js` 并行加载 `/api/site/config`，视图 `render()` 不假设 `store.state.site` 已就绪：先读 store，缺失时自行请求一次并做模块级 Promise 去重；取不到 tk 按「未配置」降级 |
| 打点数据在三层出现坏值 | 后台表单（number 输入 + min/max）、服务端写入校验、公开接口 SQL `WHERE` + service 数值复核、前端打点前再校验；任一层失败只跳过该条，不影响整图 |
| InfoWindow 用自定义 HTML，存在 XSS 面 | 后端只返回 JSON 原值、不返回 HTML；前端所有文本走 `escapeHtml()`；照片 URL 先过 `^https?://` 白名单再 `escapeHtml()` 后写入 `src` |
| 相册存在两种来源 | 后台上传返回站内相对 URL `/uploads/...`；写入时允许「http(s) 绝对 URL」或「`/uploads/` 相对路径」；公开接口统一按 `SITE_URL` 解析为绝对 http(s) URL 输出，前端只认 http(s) |
| 路由切换会重复注入脚本 / 残留事件 | 视图实现 `render/mount/destroy`；`destroy()` 清 timer、移除 script 节点、关闭 InfoWindow、逐个 `removeOverLay` 并解绑 click；模块级 `sdkPromise` 复用已加载的 `T`，二次进入不重复注入 |
| 本仓库禁止改 `package.json`、自有代码零注释 | 复用 express/mysql2/`dom.js escapeHtml`/现有上传接口/现有鉴权；新增 JS 与 SQL 迁移文件均不写注释 |

#### 1.2 框架与模式

- 后端：Express 4 + mysql2 连接池；沿用 `response.sendOk`（`{code,data,message}`）、`errors.badRequest/notFound`、`auth.requireAuth`。
- 前端：原生 ES Modules 视图工厂（`render/mount/destroy`）+ History Router；站内跳转一律 `a[data-link]`。
- 分层：数据层（DDL/seed/migration + `footprintService`）→ 接口层（公开 route + admin route + site config）→ 视图层（前台地图视图 + 后台管理分区）。
- 架构模式：**单体分层 + 单向只读前台**；无新增运行时进程、无新增依赖、无前端构建步骤。

---

### 2. 文件清单（相对仓库根目录）

**新增（实现 4 个 + 设计副产物 2 个 + QA 1 个）**

| # | 路径 | 说明 |
| --- | --- | --- |
| 1 | `sql/migrations/2026-12-02-footprints.sql` | 幂等迁移：`CREATE TABLE IF NOT EXISTS footprint` + `INSERT IGNORE` 两项 config |
| 2 | `server/services/footprintService.js` | 校验 / 规范化 / DTO 映射 / 公开查询 / 后台 CRUD |
| 3 | `server/routes/footprints.js` | `GET /list` 公开只读路由 |
| 4 | `assets/js/views/footprints.js` | 地图视图：render/mount/destroy + SDK 加载 + 打点 + 弹窗 + 降级 |
| 5 | `docs/footprints-class-diagram.mermaid` | 类图副产物（本文第 3 节同步） |
| 6 | `docs/footprints-sequence-diagram.mermaid` | 时序图副产物（本文第 4 节同步） |
| 7 | `scripts/qa-footprints.js` | QA 端到端 + 静态断言脚本（由 QA 角色实现） |

**修改（11 个）**

| # | 路径 | 改动要点 |
| --- | --- | --- |
| 8 | `sql/schema.sql` | 新库建模追加 `footprint` 表（与迁移结构一致） |
| 9 | `sql/seed.sql` | 追加 `tiandituTk`（空占位）、`footprintCategories`（JSON 默认枚举）两行 `INSERT IGNORE` |
| 10 | `server/routes/index.js` | `router.use('/footprints', footprints)` |
| 11 | `server/routes/site.js` | `DEFAULTS` 增 `tiandituTk: ''`（自动进入公开白名单） |
| 12 | `server/routes/admin.js` | 5 个 footprints CRUD 路由；`BACKUP_TABLES` 增 `'footprint'` |
| 13 | `server/middleware/legacy.js` | `STATIC_PREFIXES` 增 `'/footprints'` |
| 14 | `assets/js/main.js` | import + `router.register('/footprints', createFootprints, 'site')` |
| 15 | `assets/js/components/menu.js` | ABOUT 列增唯一一项 `{ label: '足迹', url: '/footprints' }` |
| 16 | `assets/js/admin.js` | `MENU` 增「足迹管理」；注册 `/admin/footprints` |
| 17 | `assets/js/views/admin/manage.js` | 新分区 + 表单 + 上传 + CRUD 绑定；`SETTINGS_FIELDS` 增 2 项 |
| 18 | `assets/css/components.css` | 追加 `.footprints-view/.footprints-map/.footprints-popup*` 样式 |
| 19 | `assets/css/admin.css` | 追加足迹表单照片预览样式 |

> 不修改：`package.json`、`package-lock.json`、`index.html`、`server.js`、`assets/js/views/home.js`、`leftnav.js`、`footer.js`（保证「唯一菜单入口」与零新增依赖）。

---

### 3. 数据结构与接口

#### 3.1 数据库：`footprint` 表

| 字段 | 类型 | 约束 / 默认 | 说明 |
| --- | --- | --- | --- |
| `id` | BIGINT UNSIGNED | PK AUTO_INCREMENT | 主键 |
| `place_name` | VARCHAR(200) | NOT NULL | 地点名，弹窗粗体 |
| `visit_date` | DATE | NOT NULL | 存到日；展示层截断为 YYYY.MM |
| `city` | VARCHAR(100) | NOT NULL DEFAULT '' | 城市，纯文本 |
| `category` | VARCHAR(50) | NOT NULL DEFAULT '' | 分类标签，后台枚举下拉 |
| `photos` | TEXT NULL | — | JSON 数组字符串，元素为 URL |
| `reason` | TEXT NULL | — | 去的原因 |
| `latitude` | DECIMAL(10,7) | NOT NULL | 纬度 [-90,90]，CGCS2000/WGS84 |
| `longitude` | DECIMAL(10,7) | NOT NULL | 经度 [-180,180]，CGCS2000/WGS84 |
| `sort_order` | INT | NOT NULL DEFAULT 0 | 排序预留，接口按它升序 + 时间倒序 |
| `created_at` | DATETIME | NOT NULL DEFAULT CURRENT_TIMESTAMP | UTC |
| `updated_at` | DATETIME | NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP | UTC |

索引：`PRIMARY KEY(id)`、`KEY idx_sort_date (sort_order, visit_date DESC, id DESC)`。不设物理外键（沿用仓库风格）。

**迁移写法要点**（`sql/migrations/2026-12-02-footprints.sql`）：
- `CREATE TABLE IF NOT EXISTS footprint (...)` 全字段内联，不依赖旧表改列；
- 紧接 `INSERT IGNORE INTO config (cfg_key, value, type) VALUES ('tiandituTk','','string'), ('footprintCategories','["旅行","城市漫步","展览","读书","摄影"]','json');`；
- 无注释、无 `USE` 之外的多语句依赖；连续执行两次不报错、不产生重复配置、不覆盖后台已改的 tk（IGNORE 靠 `uk_cfg_key`）。

#### 3.2 接口契约

**公开**

| 方法 | 路径 | 鉴权 | 返回 `data` |
| --- | --- | --- | --- |
| GET | `/api/footprints/list` | 无 | `{ list: FootprintDto[] }` |
| GET | `/api/site/config` | 无 | `data.site.tiandituTk` 由白名单下发（未配置时为 `''`） |

`FootprintDto`：

| 字段 | 类型 | 示例 | 说明 |
| --- | --- | --- | --- |
| `id` | Number | 1 | — |
| `placeName` | String | `'西安城墙'` | 来自 `place_name` |
| `visitDate` | String | `'2025-04-12'` | DATE 原样 |
| `visitMonth` | String | `'2025.04'` | service 由 `visitDate.slice(0,7).replace('-','.')` 生成 |
| `city` | String | `'西安'` | — |
| `category` | String | `'旅行'` | — |
| `photos` | String[] | `['https://...']` | 已过滤非法项、已解析为绝对 http(s) |
| `reason` | String | `'...'` | 原值，不做 HTML 转义 |
| `latitude` / `longitude` | Number | 34.26 / 108.95 | 数值化，已过滤越界 |
| `sortOrder` | Number | 0 | 来自 `sort_order` |

- SQL：`SELECT ... FROM footprint WHERE latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180 ORDER BY sort_order ASC, visit_date DESC, id DESC LIMIT 500`，service 再对每行做 `Number.isFinite` 复核。
- **转义责任**：服务端只做结构化、协议白名单与数值校验，**不转义 HTML**；文本/URL 的 HTML 转义一律由前端 `escapeHtml()` 承担。

**后台**（均在 `server/routes/admin.js`，继承 `router.use(auth.requireAuth)`）

| 方法 | 路径 | 返回 `data` | 校验 |
| --- | --- | --- | --- |
| GET | `/api/admin/footprints` | `{ list: FootprintDto[] }`（照片为站内原始 URL 数组，便于编辑） | — |
| GET | `/api/admin/footprints/:id` | `{ item: FootprintDto }` | id 不合法 → 40001；不存在 → 40400 |
| POST | `/api/admin/footprints` | `{ id }`，HTTP 201 | 全部校验 |
| PUT | `/api/admin/footprints/:id` | `{ id }` | 全部校验 + 存在性 |
| DELETE | `/api/admin/footprints/:id` | `{ id }` | 存在性 |
| PUT | `/api/admin/config` | 既有接口 | `tiandituTk` / `footprintCategories` 走原逻辑，无需新端点 |

校验规则（失败统一 `errors.badRequest`，HTTP 400 / code 40001）：
- `placeName`：去空格后 1–200 字符，必填；
- `visitDate`：`/^\d{4}-\d{2}-\d{2}$/` 且为真实日历日；
- `city` ≤100、`category` ≤50、`reason` ≤2000，空值统一存 `''`；
- `category`：配置 `footprintCategories` 非空数组时必须在枚举内（或 `''`）；枚举为空时允许任意 ≤50 字符串；
- `photos`：数组 ≤12 项，每项 ≤500 字符，且必须是 `http(s)://...` 或以 `/uploads/` 开头；非法项**拒绝写入**（后台写入从严），公开接口再做一次过滤兜底；
- `latitude` ∈ [-90,90]，`longitude` ∈ [-180,180]，必须有限数且小数位 ≤7；
- `sortOrder`：整数，范围 -9999 ~ 9999。

#### 3.3 配置键

| cfg_key | type | 默认 | 公开白名单 | 用途 |
| --- | --- | --- | --- | --- |
| `tiandituTk` | string | `''` | **是**（加入 `site.js` DEFAULTS 即自动下发；`mailConstants.isSensitiveKey()` 判定为 false） | 浏览器端 tk，靠域名白名单防盗用 |
| `footprintCategories` | json | `["旅行","城市漫步","展览","读书","摄影"]` | 否（后台 `/api/admin/config` 读取） | 足迹分类下拉枚举 |

#### 3.4 类图（Mermaid）

```mermaid
classDiagram
    class FootprintRow {
        +BigInt id
        +String placeName
        +String visitDate
        +String city
        +String category
        +String photosJson
        +String reason
        +Decimal latitude
        +Decimal longitude
        +Int sortOrder
        +String createdAt
        +String updatedAt
    }
    class FootprintDto {
        +Number id
        +String placeName
        +String visitDate
        +String visitMonth
        +String city
        +String category
        +String[] photos
        +String reason
        +Number latitude
        +Number longitude
        +Number sortOrder
    }
    class FootprintService {
        +String LIST_SQL
        +Number MAX_PHOTOS
        +listPublic() Promise~Object~
        +adminList() Promise~Object~
        +getById(id) Promise~Object~
        +create(body) Promise~Object~
        +update(id, body) Promise~Object~
        +remove(id) Promise~Object~
        +normalize(body) Object
        +toDto(row) FootprintDto
        +validLat(value) Boolean
        +validLng(value) Boolean
        +validDate(value) Boolean
        +parsePhotos(raw) String[]
        +normalizePhotoUrl(raw, base) String
        +categories() Promise~String[]~
    }
    class FootprintsPublicRoute {
        +getList(req, res, next) Promise
    }
    class AdminRoute {
        +getFootprints(req, res, next) Promise
        +getFootprint(req, res, next) Promise
        +postFootprint(req, res, next) Promise
        +putFootprint(req, res, next) Promise
        +deleteFootprint(req, res, next) Promise
        +putConfig(req, res, next) Promise
    }
    class SiteRoute {
        +getConfig(req, res, next) Promise
        +publicSite(site) Object
        +PUBLIC_SITE_KEYS Set
    }
    class Config {
        +String tiandituTk
        +String footprintCategories
    }
    class FootprintsView {
        -String[] list
        -Object map
        -Array markers
        -Object infoWindow
        -String tk
        -Boolean destroyed
        -Element script
        -Number timer
        +render() Promise~String~
        +mount() void
        +destroy() void
        -ensureSite() Promise~Object~
        -loadSdk(tk) Promise~Object~
        -initMap() void
        -bindMarkers() void
        -infoHtml(item) String
        -setPlaceholder(text) void
    }
    class AdminManageView {
        +sectionOf(path) String
        +footprintsHtml(data) String
        +bindFootprints() void
        +bindSettings() void
    }
    class UploadRoute {
        +postImage(req, res, next) void
    }

    FootprintService ..> FootprintRow : SQL CRUD
    FootprintService ..> FootprintDto : maps
    FootprintService ..> Config : reads enum
    FootprintsPublicRoute --> FootprintService : listPublic
    AdminRoute --> FootprintService : CRUD
    SiteRoute --> Config : public whitelist
    FootprintsView ..> FootprintsPublicRoute : GET /api/footprints/list
    FootprintsView ..> SiteRoute : GET /api/site/config
    FootprintsView ..> Config : T and tk
    AdminManageView ..> AdminRoute : CRUD and config
    AdminManageView ..> UploadRoute : photos
```

---

### 4. 程序调用流程（Mermaid 时序图）

```mermaid
sequenceDiagram
    actor V as 访客
    participant R as main.js/Router
    participant FV as footprints.js
    participant ST as store.js
    participant SR as /api/site/config
    participant PR as /api/footprints/list
    participant FS as footprintService
    participant DB as MySQL
    participant SDK as 天地图 CDN (T)
    actor A as 管理员
    participant AR as /api/admin/*
    participant UP as /api/admin/upload/image

    Note over V,DB: 公开浏览
    V->>R: 点击菜单「足迹」或直访 /footprints
    R->>FV: render()
    FV->>ST: getState().site.tiandituTk
    alt store 中尚无 site
        FV->>SR: GET /api/site/config
        SR->>DB: SELECT cfg_key/value/type FROM config
        SR-->>FV: data.site.tiandituTk（白名单字段）
    end
    FV->>PR: GET /api/footprints/list
    PR->>FS: listPublic()
    FS->>DB: SELECT ... WHERE 坐标合法 ORDER BY sort_order, visit_date DESC
    FS-->>PR: FootprintDto[]
    PR-->>FV: {code:0,data:{list}}
    FV-->>R: HTML（标题 + 地图容器 + 初始占位）
    R->>FV: mount()

    alt tk 为空
        FV->>V: 占位「地图尚未配置，请在后台『站点设置』中填写天地图密钥（tk）并配置域名白名单」
    else tk 存在
        alt window.T 已就绪
            FV->>SDK: 复用全局 T，不注入 script
        else 首次加载
            FV->>SDK: 动态注入 script(api?v=4.0&tk=<tk>)，启动 8s timer
            SDK-->>FV: onload → 校验 T.Map/Marker/InfoWindow/LngLat
        end
        alt SDK 失败 / 超时 / T 未就绪
            FV->>V: 占位「地图脚本加载失败，请稍后重试」
        else SDK 就绪
            FV->>SDK: new T.Map(容器), centerAndZoom(西安, zoom 4)
            loop 每条坐标合法的足迹
                FV->>SDK: new T.Marker(new T.LngLat(lng, lat)) + addOverLay
                FV->>SDK: marker.addEventListener('click', handler)
            end
            alt list 为空
                FV->>V: 轻提示「暂无足迹记录」
            end
            V->>SDK: 点击标记
            SDK->>FV: click handler
            FV->>FV: infoHtml(item)：全字段 escapeHtml，照片仅 http(s)
            FV->>SDK: marker.openInfoWindow(new T.InfoWindow(html))
        end
    end

    Note over V,DB: 路由离开
    R->>FV: destroy()
    FV->>SDK: removeOverLay(marker) + removeEventListener + closeInfoWindow
    FV->>FV: clearTimeout(timer) + 移除 script 节点 + 重置 sdkPromise

    Note over A,DB: 后台录入与配置
    A->>AR: 进入 /admin/footprints
    AR->>FS: adminList() / categories()
    A->>UP: POST 图片（multipart 字段 file，dir=footprints）
    UP-->>A: {code:0,data:{url:"/uploads/footprints/xxx.webp"}}
    A->>AR: POST/PUT /api/admin/footprints（含经纬度与照片数组）
    AR->>FS: normalize() 校验坐标/日期/分类/URL
    FS->>DB: INSERT / UPDATE footprint
    A->>AR: PUT /api/admin/config（tiandituTk、footprintCategories）
    AR->>DB: UPSERT config
```

---

### 5. 待明确事项（Anything UNCLEAR）

**无阻塞项。** 已按已确认决策直接采用以下默认值，实现时不需要再问：

| 事项 | 采用默认值 |
| --- | --- |
| 地图中心 / 缩放 | 西安 `[lng 108.9398, lat 34.3416]`，zoom `4`（P1 再考虑后台可配） |
| 时间展示 | 存 DATE `YYYY-MM-DD`，弹窗 `YYYY.MM`（按字符串截取，不走时区库，避免跨日偏移） |
| 照片数量 | 上限 12 张；弹窗最多展示 9 张小图；无灯箱（P2） |
| 分类枚举配置键 | `footprintCategories`；默认 `["旅行","城市漫步","展览","读书","摄影"]` |
| 后台路径 | `/admin/footprints` |
| 排序 | `sort_order ASC, visit_date DESC, id DESC`；公开列表上限 500 条 |
| 坐标来源 | 后台手填 CGCS2000/WGS84；界面提示勿用 GCJ-02；不做地理编码（P1） |
| 空枚举处理 | 若管理员清空 `footprintCategories`，后台分类改自由输入（≤50），服务端不强制枚举 |
| 接口错误文案 | 数据加载失败独立提示「足迹数据加载失败，请稍后重试」，与「空列表」提示区分 |
| 真实 tk | 由用户在后台自行填写并配置域名白名单；仓库只留空占位，属于部署动作而非开发阻塞 |

---

## 第二部分 · 任务分解

### 6. 所需依赖包（Required Packages）

**新增第三方包：无（`package.json` / `package-lock.json` 不改）。**

复用现有依赖：`express@4.18.2`、`mysql2@3.11.5`（已在 package.json）；天地图 SDK 走官方 CDN `<script>`，不安装任何包；前端沿用原生 ESM，不引入构建工具。

> 本仓库是既有项目，无新增配置文件/依赖声明；T01 承担「基础设施」角色（DDL + 配置种子 + 数据服务）。

---

### 7. 任务列表（按依赖顺序，共 5 个）

#### T01 · 数据基础设施与足迹数据服务 — P0 — 依赖：无

**源文件**
- 新增 `sql/migrations/2026-12-02-footprints.sql`
- 新增 `server/services/footprintService.js`
- 修改 `sql/schema.sql`
- 修改 `sql/seed.sql`

**改动要点**
1. 按第 3.1 节建表（字段/类型/索引逐字对齐），迁移用 `CREATE TABLE IF NOT EXISTS` + `INSERT IGNORE`，可重复执行。
2. `schema.sql` 追加同结构 DDL；`seed.sql` 追加两项 `INSERT IGNORE` 配置（tk 为空占位）。
3. `footprintService.js` 导出：`LIST_SQL`、`MAX_PHOTOS`、`listPublic/adminList/getById/create/update/remove/normalize/toDto/validLat/validLng/validDate/parsePhotos/normalizePhotoUrl/categories`，供 QA 直接单测。
4. 日期/坐标/分类/照片数组/URL 校验集中在 service；`normalizePhotoUrl` 用 `new URL(raw, process.env.SITE_URL || 'http://localhost:3000')`，只接受 `http:`/`https:`，且允许源必须以 `/uploads/` 开头或本身就是 http(s) 绝对地址。
5. `listPublic` 的 SQL 带坐标 `BETWEEN` 过滤，service 层 `Number.isFinite` 二次过滤；`adminList` 返回原始照片 URL 数组。
6. 全部自有代码零注释；Node 16 语法（不用顶层 await、不用服务端全局 fetch）。

#### T02 · 后端接口、配置白名单与直访兼容 — P0 — 依赖：T01

**源文件**
- 新增 `server/routes/footprints.js`
- 修改 `server/routes/index.js`
- 修改 `server/routes/site.js`
- 修改 `server/routes/admin.js`
- 修改 `server/middleware/legacy.js`

**改动要点**
1. `footprints.js`：`router.get('/list', ...)` → `response.sendOk(res, await footprintService.listPublic())`；异常 `next(err)`。
2. `index.js`：mount `/footprints`（放在 `/friends` 附近，公开区块内）。
3. `site.js`：`DEFAULTS` 增 `tiandituTk: ''`，不改 `publicSite()` 过滤逻辑（白名单自动包含新键，tk 不会被 `mailConstants` 判为敏感）。
4. `admin.js`：按第 3.2 节加 5 条 footprints 路由（走既有 `auth.requireAuth`）；`BACKUP_TABLES` 增 `'footprint'`。
5. `legacy.js`：`STATIC_PREFIXES` 增 `'/footprints'`；不改 `DEFAULT_LEGACY` 映射。
6. 验证未登录访问后台路由返回 40100、非法坐标返回 40001。

#### T03 · 前台地图视图与唯一菜单入口 — P0 — 依赖：T01、T02

**源文件**
- 新增 `assets/js/views/footprints.js`
- 修改 `assets/js/main.js`
- 修改 `assets/js/components/menu.js`
- 修改 `assets/css/components.css`

**改动要点**
1. 视图工厂 `createFootprints()`：`render()` 并行准备 tk（store 优先、缺失时请求 `/api/site/config`，模块级 Promise 去重）与 list（失败降级为空 + 数据失败提示）；返回标题 `FOOTPRINTS / 足迹` + 地图容器 + 初始占位；**无统计数字、无筛选、无文章链接**。
2. `mount()`：`tk` 为空 → 不注入 SDK，显示精确占位文案；否则复用 `window.T` 或动态注入 `https://api.tianditu.gov.cn/api?v=4.0&tk=${encodeURIComponent(tk)}`，`onload` 校验 `T`，8 秒超时与 `onerror` 统一走「地图脚本加载失败，请稍后重试」。
3. `new T.Map(容器)` + `centerAndZoom(new T.LngLat(108.9398, 34.3416), 4)`；打点用 `new T.Marker(new T.LngLat(longitude, latitude))`（**经度在前**），打点前再校验数值；空列表叠加「暂无足迹记录」。
4. 点击标记 `marker.openInfoWindow(new T.InfoWindow(infoHtml(item)))`；`infoHtml` 内容顺序：地点名 → 时间(YYYY.MM)+城市 → 分类 → 照片组 → 原因；全部文本 `escapeHtml`，照片 URL 先 `^https?://` 白名单再 `escapeHtml` 写入 `src`。
5. `destroy()`：`destroyed=true`、清 timer、移除 script 节点、重置 `sdkPromise`、关闭 InfoWindow、逐个 `removeOverLay` + 有 `removeEventListener` 时解绑 click，清空引用。
6. `main.js` 注册 `/footprints`；`menu.js` **仅**在 ABOUT 列加一项 `{ label: '足迹', url: '/footprints' }`（文案精确、唯一入口）；`components.css` 追加 `.footprints-*` 与 `.footprints-popup*` 样式，用现有 CSS 变量。

#### T04 · 后台足迹管理分区与密钥设置 — P0 — 依赖：T01、T02

**源文件**
- 修改 `assets/js/admin.js`
- 修改 `assets/js/views/admin/manage.js`
- 修改 `assets/css/admin.css`

**改动要点**
1. `admin.js`：`MENU` 在「游戏管理」与「站点设置」之间加 `{ key:'footprints', label:'足迹管理', en:'FOOTPRINTS', href:'/admin/footprints' }`；`registerAdminRoutes()` 注册 `createManage` + `'footprints'` 上下文。
2. `manage.js`：`sectionOf()` 加 `/admin/footprints`；`loadFootprints()` 用 `Promise.all([GET /api/admin/footprints, GET /api/admin/config])` 取列表与分类枚举；`footprintsHtml()` 输出列表（地点/时间/城市/分类/照片数/坐标/操作）+ `#footprintForm`。
3. 表单顺序：地点名 → 时间(input date) → 城市 → 分类(select 来自枚举) → 照片(多文件上传 + 隐藏 `#footprintPhotos` JSON + 缩略图预览) → 原因 → 纬度 → 经度 → 排序；经纬度旁提示「天地图/WGS84（CGCS2000），勿用 GCJ-02」。上传复用 `POST /api/admin/upload/image`，multipart 字段 `file`，`dir=footprints`，取 `data.url` 存入数组。
4. `bindFootprints()`：提交 POST/PUT、编辑用 `GET /api/admin/footprints/:id` 回填、删除走 `withConfirm`；`render()/mount()` 增加 `footprints` 分支；`titles` 增「足迹管理」。
5. `SETTINGS_FIELDS` 增两项：`tiandituTk`（string，hint 含申请入口 `https://console.tianditu.gov.cn/`、域名白名单、tk 为浏览器端公开密钥靠白名单防盗用、保存后前台下次请求生效）与 `footprintCategories`（json，hint 说明是足迹分类下拉枚举）。
6. `admin.css` 追加照片预览样式；所有插值沿用 `escapeHtml`。

#### T05 · 联调、QA 脚本与验收 — P1 — 依赖：T02、T03、T04

**源文件**
- 新增 `scripts/qa-footprints.js`
- 新增 `deliverables/software-company/footprints-qa-20261202.md`
- 修改 `docs/footprints-class-diagram.mermaid`、`docs/footprints-sequence-diagram.mermaid`（按实现核对；已有同名文件勿覆盖，仅同步本功能）

**改动要点**
1. 按第 8 节断言实现 QA 脚本（真库 + 静态检查两段），运行方式 `node scripts/qa-footprints.js`。
2. 产出 QA 报告，列出通过/失败项与实测截图路径（截图放 `docs/qa-screenshots/`）。
3. 执行 `node scripts/verify-node16.js --full`，`git diff --exit-code -- package.json package-lock.json`。

#### 7.1 任务依赖图

```mermaid
graph LR
    T01["T01 数据基础设施与数据服务"] --> T02["T02 后端接口与配置白名单"]
    T01 --> T03["T03 前台地图视图与菜单入口"]
    T01 --> T04["T04 后台管理与密钥设置"]
    T02 --> T03
    T02 --> T04
    T02 --> T05["T05 联调与 QA 验收"]
    T03 --> T05
    T04 --> T05
```

---

### 8. 验证方案（QA 断言清单）

建议脚本：`scripts/qa-footprints.js`（`node scripts/qa-footprints.js`），复用 `scripts/qa-friends-circle.js` 的 `check/checkAsync/COMMENT_RE/stripUrls` 风格。

| # | 场景 | 断言 |
| --- | --- | --- |
| 1 | 迁移幂等 | 迁移连续执行 2 次无异常；`information_schema.COLUMNS` 含全部 12 列；索引 `PRIMARY` 与 `idx_sort_date` 存在；两次执行后 `COUNT(*) FROM config WHERE cfg_key IN ('tiandituTk','footprintCategories')` 恒为 2 |
| 2 | 新库建模一致 | `schema.sql` 与迁移的 `footprint` 列定义逐字段一致（脚本解析列名集合做 deepStrictEqual） |
| 3 | 公开接口正常 | `GET /api/footprints/list` → `code===0`、`data.list` 为数组；字段集合精确含 11 项且不含 `photosJson/category_json` 等内部字段；`visitMonth === visitDate.slice(0,7).replace('-','.')` |
| 4 | 接口坐标过滤 | 直接插 `latitude=91`、`longitude=-181`、坐标字符串 `'abc'` 三条记录（写库时绕过 service），接口均不返回；合法记录仍返回；排序与 `LIMIT 500` 生效 |
| 5 | 接口照片过滤 | 插 `photos='["javascript:alert(1)","data:...","https://ok.example/a.jpg","/uploads/x.jpg"]'`，接口只返回 2 个 http(s) 绝对 URL |
| 6 | 后台校验 | 未登录访问 5 个后台路由 → 401；非法经纬度/非法日期/非法分类/超长照片数组 → 40001；合法 POST→201 且可 PUT/GET/DELETE；删除后再 GET → 40400 |
| 7 | 上传复用 | `POST /api/admin/upload/image`（字段 `file`）返回 `code===0`、`data.url` 匹配 `^/uploads/[a-z0-9_-]+/[a-f0-9]{32}\.(jpg|png|webp|gif)$` |
| 8 | 公开配置白名单 | `GET /api/site/config` → `data.site` 含 `tiandituTk` 且为空串（未配置时）；仍不含 `smtp_pass` 等敏感项 |
| 9 | 字段转义（静态） | 扫描 `footprints.js`，所有模板插值进入 HTML 前均包 `escapeHtml(`；不存在 `innerHTML = 原始接口字段`；照片 `src` 前有 `^https?://` 判定 |
| 10 | 字段转义（动态） | 注入 `placeName='<img src=x onerror=evil()>'`、`reason='<script>evil()</script>'`、照片 URL `javascript:...`；弹窗 HTML 中 `<` 变为 `&lt;`，不出现可执行标签/属性 |
| 11 | key 未配置降级 | config 中 `tiandituTk=''`；渲染后无 `<script src*="api.tianditu.gov.cn">`；占位文案与 PRD 精确一致；无未捕获异常；页面标题仍存在 |
| 12 | SDK 加载失败降级 | 三种 mock：`script.onerror`、8s 超时不回调、`onload` 但 `window.T` 缺失 → 均显示「地图脚本加载失败，请稍后重试」；页面不白屏、不抛错 |
| 13 | 打点与弹窗 | mock `window.T`（Map/Marker/InfoWindow/LngLat），合法记录生成 marker 数 === 合法记录数；`T.LngLat(longitude, latitude)` 参数顺序正确；弹窗 HTML 内容顺序为 地点名→时间+城市→分类→照片→原因；无 `.footprints-*` 之外的统计节点 |
| 14 | 生命周期清理 | 路由切走后 script 节点被移除、timer 为 null、`removeOverLay` 调用次数 === marker 数、InfoWindow 关闭、click handler 解绑；二次进入复用 `window.T` 不再注入第二个 script |
| 15 | 菜单唯一入口 | 全仓（排除 node_modules/.git/deliverables/docs）grep `足迹` 与 `/footprints`：只允许 `menu.js`、`main.js`、`legacy.js`、后台相关文件、QA 脚本；`menu.js` 中文案精确等于「足迹」且只出现 1 次；home/leftnav/footer/rails 无新增 |
| 16 | 零注释 | 用 `COMMENT_RE` + `stripUrls` 扫新增/修改的 `.js` 与迁移 `.sql`，注释计数为 0 |
| 17 | Node16 兼容 | `node scripts/verify-node16.js --full` 通过；静态扫描新增服务端代码无 `?.`/`??`/顶层 `await`/`fetch(` |
| 18 | 依赖与 key | `git diff --exit-code -- package.json package-lock.json` 通过；全仓（排除 node_modules/.git）无 `tk=[A-Za-z0-9]{8,}` 形式的真实密钥；seed 与迁移中 `tiandituTk` 值为 `''` |

---

### 9. 共享知识（跨文件约定）

- **命名映射**（DB snake_case → API/前端 camelCase）：`place_name→placeName`、`visit_date→visitDate`、`sort_order→sortOrder`；`latitude/longitude`、`city`、`category`、`reason`、`photos`、`id` 同名。映射只在 `footprintService.toDto()` 完成，其它层禁止自行拼字段。
- **时间**：`visit_date` 为纯 DATE 字符串 `YYYY-MM-DD`，无时区；弹窗展示 `YYYY.MM` 由 `visitDate.slice(0,7).replace('-','.')` 得到，禁止用 `BeijingTime`/`new Date()` 解析DATE（避免时区偏移）；`created_at/updated_at` 按 UTC，admin 详情若输出走 `db.toIso()`。
- **空值**：必填字符串去空格后非空；可选字符串空值存 `''`（对应列 NOT NULL DEFAULT ''）；`photos` 解析失败/空数组统一输出 `[]`；文本原值不做 HTML 转义。
- **坐标**：纬度 [-90,90]、经度 [-180,180]、有限数、≤7 位小数；CGCS2000/WGS84，禁止 GCJ-02；`T.LngLat(longitude, latitude)` 经度在前；三层校验（后台表单 → 服务端写入 → 接口 + 前端打点）。
- **照片 URL**：允许 `http(s)://` 绝对地址或 `/uploads/...` 站内路径；公开接口统一解析成绝对 http(s)；前端仅渲染 `^https?://` 且经 `escapeHtml` 的值；不加载 `data:`/`javascript:`。
- **API 响应**：统一 `{ code, data, message }`；列表在 `data.list`（`response.sendOk`）；错误码沿用 `errors.js`（40001/40100/40400/50000）。
- **样式类名**：前台统一 `.footprints-*`、弹窗 `.footprints-popup__*`；后台表单复用 `.inline-form/.side-field/.admin-table`，预览用 `.footprint-photo-*`；不污染 `.friends-*`。
- **配置键**：`tiandituTk`（string，公开白名单，默认空）、`footprintCategories`（json，仅后台读取）；二者都通过现有 `PUT /api/admin/config` 保存，不新增配置端点。
- **唯一入口**：全站仅 `assets/js/components/menu.js` 的 ABOUT 列新增「足迹」；不得在首页卡片、左栏、页脚、顶栏、RSS 增加入口。
- **上传接口**：`POST /api/admin/upload/image`，multipart 字段 `file`（可选 `dir`，用 `footprints`），返回 `data.url` 为 `/uploads/...`；图片扩展名 jpg/jpeg/png/webp/gif。
- **代码风格**：自有代码零注释；Node 16 语法；不改 `package.json`/`package-lock.json`/`index.html`/`server.js`；前端用 ESM `import`，服务端用 CommonJS `require`。
