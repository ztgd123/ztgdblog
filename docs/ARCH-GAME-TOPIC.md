# 游戏专题系统架构设计（ARCH-GAME-TOPIC）

| 项目 | 内容 |
| ---- | ---- |
| 文档语言 | 简体中文 |
| 上游输入 | `docs/PRD-game-topic.md`（唯一需求真相源，已定稿） |
| 技术栈 | Node.js 16.9 + Express 4.18 + MySQL 8.4 + 原生 ES Modules SPA + CSS 变量 |
| 硬约束 | 不新增 npm 生产依赖；Node 16.9 可运行；新增 JS 无注释；全中文 UI；交付 zip |
| 架构师 | 高见远（Gao） |
| 状态 | 定稿，可直接进入实现 |

---

## 0. 结论摘要（先看这里）

1. **瀑布流方案：选定「备选 A — JS 分列 + 每列独立堆叠」**，不采用 CSS `columns`，也不采用 CSS Grid span。核心理由与保证机制见 §1.1（本文档最重要章节）。
2. **存封面宽高**：新增内部字段 `cover_width` / `cover_height`，由**后台表单在浏览器端读取图片原始尺寸**后随记录提交，**不改动上传端点 `server/upload.js`**。前台据此在图片加载前算出海报宽高比，首屏零抖动。
3. **同一时刻只展开一张**：点击另一张海报先收起上一张（PRD 4.3 建议，采纳）。
4. **展开绝不触发重新分列**：详情块是卡片的子元素，所在列是独立 flex 栈，插入详情只增长该列。
5. **不做什么**：无模拟器 / ROM / wasm / 存档 / 评分 / 游玩状态 / 时长 / 日期 / 筛选条 / 排序控件 / 弹窗 / 独立详情页 / 全局覆盖层 / 新上传端点或目录 / 新 npm 生产依赖 / 多语言。详见 §9。
6. **任务分解**：4 个任务（上限 5），T01 为基础设施与数据层，T02/T03 并行依赖 T01，T04 收尾集成。详见 §7。

---

# Part A · 系统设计

## 1. 实现方案（Implementation Approach）

### 1.1 【核心决策】瀑布流 + 就地展开方案评估与选定

#### 1.1.1 风险复述

PRD 4.3 已标注：纯 CSS `columns` 实现瀑布流时，向某张卡片插入详情会触发**整列重排**（浏览器为平衡列高在列间重新分配内容），海报"跳列"、展开位置错乱。需要独立评估两条备选路线并给出保证机制。

#### 1.1.2 逐方案评估

| 维度 | 备选 A：JS 分列 + 每列独立 flex column | 备选 B：CSS Grid + `grid-auto-rows:8px` + JS 算 span |
| ---- | ---- | ---- |
| 真瀑布流（按最短列装箱） | ✅ 天然支持：按累计高度选最短列投放 | ⚠️ Grid 是二维行优先布局，`span` 只能近似；`dense` 会打乱视觉顺序，非 `dense` 会留空洞 |
| 就地展开只影响局部 | ✅ **详情是卡片子元素，列是独立 flex 栈，插入只增长本列** | ❌ Grid 行高是全局的：增大一个 item 的 row span 会推动其后所有行，导致跨列意外重排 |
| 展开是否需重算布局 | ✅ **完全不需要**，展开不调用分列算法 | ❌ 必须重算所有 item 的 span，连锁抖动 |
| 响应式列数变化 | 需重新分列（resize 节流），属"主动整体重排"，可接受 | 需重算全部 span，且 Grid 隐式行耦合，抖动更明显 |
| 图片未加载时占位 | ✅ 存 `cover_width/height` → `aspect-ratio` 精确占位 | ✅ 同样可用 `aspect-ratio`，但布局耦合问题仍在 |
| 实现复杂度 | 中（一个 ~150 行的分列引擎） | 中高（span 计算 + 隐式行副作用调试） |
| 与现有 MotionKit 兼容 | ✅ `observeList` / `stagger` 逐项处理，不依赖列结构 | ✅ 兼容但重排会打断动画 |

**结论：选定备选 A。** 决定性理由是"展开只影响所属列"这一 PRD 硬性验收项：只有 A 能从结构上保证详情块的插入不会触碰其它列；B 的 Grid 隐式行是全局共享的，无法做到"局部推开"。

#### 1.1.3 选定方案的详细机制

**DOM 结构**（`gameTopics.js` 渲染 + `masonry.js` 装配）：

```
<section class="game-topics-view">
  <h2 class="page-title">GAME</h2>
  <p class="page-sub">游戏记录 · 海报墙</p>
  <div class="game-masonry" id="gameMasonry">      ← ResizeObserver 观察此容器
    <div class="game-col">                          ← 列容器，flex column，flex:1 1 0
      <article class="game-card" data-id="12">      ← 卡片；整体在列间移动
        <button class="game-poster" type="button" data-poster aria-expanded="false">
          <span class="game-poster__frame" style="aspect-ratio: 3/4">  ← 存了宽高就用真实比例
            <img src="..." alt="游戏名称" loading="lazy">
          </span>
        </button>
        <div class="game-detail" data-detail hidden> ← 收起态 hidden；展开态显示
          <h3>游戏名</h3>
          <div class="game-platforms">…徽章…</div>
          <p class="game-review">短评</p>
          <a class="game-link" href="..." target="_blank" rel="noopener noreferrer">查看游戏详情</a>
          <button class="game-collapse" type="button" data-collapse>收起</button>
        </div>
      </article>
      …
    </div>
    <div class="game-col">…</div>
  </div>
</section>
```

**分列算法（仅在初始化 / 列数变化 / 缺尺寸的图片加载完成时执行）：**

1. 由 `ResizeObserver` 观察 `.game-masonry` 容器宽度 `W`（**用容器宽度而非 window 宽度**，因为中栏受左右栏挤压，容器宽度才是真实可用宽度）。
2. 列数断点（`columnCount = f(W)`）：

   | 容器宽度 W | 列数 |
   | ---- | ---- |
   | `< 480px` | 1（手机） |
   | `480px ≤ W < 760px` | 2 |
   | `760px ≤ W < 1040px` | 3 |
   | `W ≥ 1040px` | 4 |

   对应站点布局：桌面三栏中栏约 700–920px → 3 列；1199px 断点右栏收窄中栏变宽仍 3 列；991px 断点右栏隐藏中栏变宽维持 3 列；767px 以下单栏全宽 < 760px → 2 列（若宽 <480 则 1 列）。CSS 列宽用 `flex: 1 1 0; min-width:0`，海报 `width:100%; height:auto`（配合 `aspect-ratio` 占位）。

3. 初始化 N 个列容器（若列数未变则**复用原列节点**，只重新分配卡片）。
4. 按 `sort_order ASC, id ASC` 的展示顺序遍历每条记录，估算卡片高度：
   - 收起态：`列宽 × (cover_height / cover_width)`；无尺寸时用回退比例 `3/4`（竖版海报）。
   - 展开态（当前 `expandedId` 对应记录）：在上式基础上加**详情块实测高度**（首次用估值 180px，展开后浏览器实测缓存到 `detailHeights` Map）。
5. 把卡片放入当前累计高度**最小**的列（`appendChild` 移动已存在节点，不重建 → 保留图片加载状态与展开状态），累加该列高度。
6. 每张卡片都携带自己的详情块（子元素），因此**重新分列时详情随卡片整体移动，展开态自动保留**——这就是"展开态跨列切换"的处理机制。

**展开机制（不触发分列）：**

- 点击 `[data-poster]` →
  1. 若 `expandedId` 存在且不是当前卡片：移除旧卡片的 `is-expanded`、其 `[data-detail]` 设 `hidden`、`aria-expanded=false`（收起上一张）。
  2. 若点的是已展开卡片：直接收起（`expandedId = null`），结束。
  3. 否则：给当前卡片加 `is-expanded`、详情块 `hidden=false`、`aria-expanded=true`，用 `MotionKit.stagger` 对详情内部元素做轻量入场；缓存详情实测高度。
  4. **整个过程中不调用分列函数**。详情块是列内 flex 栈的一个成员，DOM 插入后浏览器自然把**同列后续卡片往下推**；其它列 DOM 完全未变 → 不可能重排。
- 收起按钮 `[data-collapse]` 与海报点击共用同一切换函数。

**三条"不引起非预期重排"的保证机制（写进验收）：**
- **G1** 详情块是卡片子元素、列是独立 flex 栈 → 插入详情只增长本列。
- **G2** 展开/收起路径**绝不调用** `relayout()`；只有初始化、列数变化、缺尺寸图片 `onload` 三种情况才重排。
- **G3** 重排只移动**已有卡片节点**（`appendChild`），不重建 DOM、不重置 `expandedId` → 展开态跨列切换被结构性保留。

**图片未加载时的占位策略（是否存 cover_width/height）：**

- **决定：存。** 新增内部字段 `cover_width` / `cover_height`（`SMALLINT UNSIGNED NOT NULL DEFAULT 0`）。
- 采集方式（**零后端改动、零新依赖**）：后台表单 `<input type="file">` 选择图片后，前端用 `URL.createObjectURL(file)` + `new Image()` 读取 `naturalWidth/naturalHeight`，写入隐藏字段 `coverWidth` / `coverHeight`；上传成功后随记录一起提交。上传仍走现有 `POST /api/admin/upload/image`，返回 `url` 填 `coverUrl`。
- 前台：海报外框用 `style="aspect-ratio: W/H"`（W/H 来自 DTO），配 `background: var(--paper-deep)` 骨架；`img{width:100%;height:100%;object-fit:cover}`。图片加载前占位高度已正确 → 分列结果从第一帧就稳定。
- 兜底：若 `cover_width/height` 为 0（旧数据/读取失败），用 `3/4` 回退比例；`img.onload` 读到真实尺寸后，若与估算偏差 >2%，对该卡片做一次 `notifyImageReady(id,w,h)` → **节流（120ms）触发一次** `relayout()`。用 `Set` 记录已校正 id，避免重复重排。

#### 1.1.4 为什么不选 CSS Grid 的补充说明

`grid-auto-rows:8px` + `span` 的经典瀑布流写法，本质是把每个 item 的视觉高度量化成行跨度。但 Grid 的隐式行是**全局共享**的：某 item 跨度增大 → 其后所有行号后移 → 同一"视觉列"之外的 item 也会被拖动；即使开启 `grid-auto-flow:dense` 让后续 item 回填空洞，也会造成海报在列间"跳列"，与 PRD"局部推开"直接冲突。故不采用。

### 1.2 分层与架构模式

沿用现有站点分层，不引入新框架：

- **数据层**：MySQL `game_record` 表；`server/services/gameService.js` 负责校验、清洗、DTO 映射（与 `linkService.js` / `noteService.js` 风格一致）。
- **服务/路由层**：
  - 前台公开读取 `server/routes/games.js`（`GET /api/games`，无鉴权），挂载到 `server/routes/index.js`。
  - 后台 CRUD 直接加在 `server/routes/admin.js`（文件顶部 `router.use(auth.requireAuth)` 已覆盖全部子路由），复用 `response.sendOk` / `errors.*`。
- **前端视图层**：
  - 前台 `assets/js/views/topics.js` 改为专题列表页；`assets/js/views/gameTopics.js` 为新游戏记录页（async `render` 拉数据，`mount` 装配瀑布流与事件，`destroy` 解绑 ResizeObserver / DOM 事件）。
  - `assets/js/components/masonry.js` 为通用分列引擎（与视图解耦，可独立测试）。
  - 前后端共享平台枚举：后端 `gameService.PLATFORMS`（权威），前端 `assets/js/gamePlatforms.js`（镜像，供 `manage.js` 与 `gameTopics.js` 共用），两侧取值必须一致。
  - 后台 `assets/js/views/admin/manage.js` 内联表单+表格照抄 `links` 段。
- **样式层**：`components.css` 加前台瀑布流/详情样式；`admin.css` 加平台复选组与封面预览样式；`tokens.css` 可选加 `--game-gap`。

### 1.3 关键技术点小结

- **无新依赖**：尺寸读取用浏览器原生 `Image`；JSON 列用 `mysql2` 自带解析；短评过滤用已装的 `sanitize-html`（2.13.1）。
- **XSS**：前台所有插值走 `escapeHtml`；短评后端以 `allowedTags: []` 纯文本化；链接 `http(s)` 白名单 + `rel="noopener noreferrer"`；封面仅允许站内 `/uploads/` 或 `http(s)`。
- **SQL 参数化**：所有用户输入走 `?` 占位符；`platforms` 数组 `JSON.stringify` 后绑定。
- **幂等迁移**：沿用 `information_schema` + `PREPARE` 惯例（见 §2.3）。

---

## 2. 数据库设计

### 2.1 新增表 `game_record` DDL

```sql
CREATE TABLE IF NOT EXISTS game_record (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name          VARCHAR(200)  NOT NULL COMMENT '游戏名称',
  platforms     JSON          NULL COMMENT '平台数组，枚举 PC/Switch/PS5/PS4/Xbox/手机/GBA/其他',
  cover_url     VARCHAR(500)  NOT NULL DEFAULT '' COMMENT '封面，走 /api/admin/upload/image',
  cover_width   SMALLINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '封面原始宽，前台占位用（内部字段）',
  cover_height  SMALLINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '封面原始高，前台占位用（内部字段）',
  review        VARCHAR(500)  NOT NULL DEFAULT '' COMMENT '短评，入库前纯文本化',
  link_url      VARCHAR(500)  NOT NULL DEFAULT '' COMMENT '外链，http(s)',
  sort_order    SMALLINT      NOT NULL DEFAULT 0 COMMENT '内部排序权重，UI 不暴露',
  created_at    DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT 'UTC',
  updated_at    DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_sort (sort_order, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
```

**字段约束说明**
- `platforms`：JSON 列**不设 DEFAULT**（MySQL 8.4 不允许 JSON 字面量默认值，与 `note.content_html` 的处理一致）；存字符串数组，空读作 `[]`。
- `cover_width/height`：`SMALLINT UNSIGNED` 足够（海报 ≤65535px），省空间；0 表示未知。
- `review`：`VARCHAR(500)`，`NOT NULL DEFAULT ''`，后端纯文本化后截断。
- `sort_order`：`SMALLINT` 默认 0，仅后台在必要时手工改库，前台无排序控件。
- **明确不设**：评分、游玩状态、时长、任何业务日期字段（仅内部 `created_at/updated_at`）。

### 2.2 `schema.sql` 同步

在 `sql/schema.sql` 第 6 节 `link` 表之后、第 7 节 `config` 之前插入上述 DDL，节号顺延（原 7→8、8→9、9→10），并把文件头注释 "10 张物理表" 改为 "11 张物理表 = 10 个实体 + 1 张文章标签关联表"。`USE ztgd_atelier_blog;` / `utf8mb4_0900_ai_ci` / UTC 约定不变。

### 2.3 幂等迁移脚本 `sql/migrations/2026-12-01-game-topic.sql`

沿用 `2026-11-26-link-apply.sql` 的 `information_schema` + `PREPARE` 惯例；同时条件注入默认 SPECIAL 入口（只在仍是默认空值时写入，绝不覆盖博主已配置的值）：

```sql
-- 游戏专题：新增 game_record 表 + 默认 SPECIAL【游戏】入口；重复执行安全。

SET @has_table := (
  SELECT COUNT(*) FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'game_record'
);
SET @ddl := IF(
  @has_table = 0,
  'CREATE TABLE IF NOT EXISTS game_record (id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT, name VARCHAR(200) NOT NULL, platforms JSON NULL, cover_url VARCHAR(500) NOT NULL DEFAULT '''', cover_width SMALLINT UNSIGNED NOT NULL DEFAULT 0, cover_height SMALLINT UNSIGNED NOT NULL DEFAULT 0, review VARCHAR(500) NOT NULL DEFAULT '''', link_url VARCHAR(500) NOT NULL DEFAULT '''', sort_order SMALLINT NOT NULL DEFAULT 0, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, PRIMARY KEY (id), KEY idx_sort (sort_order, id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci',
  'SELECT 1'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 仅在 specialLinks 仍为默认空值时注入，不覆盖后台已保存配置；重复执行幂等。
UPDATE config
SET value = '[{"name":"游戏","url":"/topics/game"}]'
WHERE cfg_key = 'specialLinks' AND value IN ('[]', '', 'null');
```

> 注：`CREATE TABLE` 语句在 PREPARE 字符串内不含单引号注释，`''''` 为 SQL 字符串内转义的 `''`（默认空串），已核对。

### 2.4 `seed.sql` 同步

把第 21 行：

```sql
('specialLinks',    '[]',                                                   'json'),
```

改为：

```sql
('specialLinks',    '[{"name":"游戏","url":"/topics/game"}]',                'json'),
```

`INSERT IGNORE` 保证：新装即用；已装且不执行迁移的库，博主仍可在「站点设置 → 特别链接」手动填同样 JSON（PRD 4.1 保留该手动路径）。菜单逻辑 `assets/js/components/menu.js:68-70` **不改**。

---

## 3. 文件列表（新增 / 修改）

### 3.1 新增文件（NEW）

| 路径 | 作用 |
| ---- | ---- |
| `sql/migrations/2026-12-01-game-topic.sql` | 幂等建表 + 默认 SPECIAL 入口注入（§2.3） |
| `server/services/gameService.js` | `PLATFORMS` 枚举、`toDto`、名称/平台/外链/封面/短评校验与清洗、`list/create/update/remove` 数据访问 |
| `server/routes/games.js` | 公开 `GET /api/games`（无鉴权，按 `sort_order,id` 排序） |
| `assets/js/gamePlatforms.js` | 前端平台枚举镜像常量 + 文案映射（供 `manage.js` / `gameTopics.js` 共用） |
| `assets/js/components/masonry.js` | JS 分列引擎：分列、响应式重排、就地展开、图片尺寸校正、销毁清理（§1.1.3） |
| `assets/js/views/gameTopics.js` | 前台 `/topics/game` 视图：拉数据、卡片渲染、装配 `masonry.js`、空态 |

### 3.2 修改文件（MOD）

| 路径 | 改动点 |
| ---- | ---- |
| `sql/schema.sql` | 插入 `game_record` DDL（§2.2），更新表数量注释与节号 |
| `sql/seed.sql` | `specialLinks` 默认值注入【游戏】（§2.4） |
| `server/routes/index.js` | `router.use('/games', games)` 挂载公开路由（在 `/links` 附近） |
| `server/routes/admin.js` | 顶部 `require` gameService；新增 4 条 CRUD：`GET/POST /games`、`PUT/DELETE /games/:id`（沿用 `requireAuth`） |
| `assets/js/main.js` | 第 20 行 import 改造；第 39 行 `/topics` 仍指向 `createTopics`（新列表实现），新增 `router.register('/topics/game', createGameTopics, 'site')` |
| `assets/js/views/topics.js` | 占位内容改为真实专题列表：【游戏】入口卡 + 影视库预留卡（禁用态/Coming soon），点击【游戏】走 `data-link` 站内跳转 |
| `assets/js/admin.js` | `MENU`（14–24 行）在 `links` 后加 `{key:'games',label:'游戏管理',en:'GAMES',href:'/admin/games'}`；`registerAdminRoutes`（150–164）加 `/admin/games` → `guarded(createManage,'games')` |
| `assets/js/views/admin/manage.js` | `sectionOf` 加 `/admin/games`；`titles` 加 `games:'游戏管理'`；新增 `loadGames/gamesHtml/bindGames`（含平台复选组、封面上传与尺寸采集、删除二次确认）；`render/mount` 分派加 `games` 分支 |
| `assets/css/components.css` | 替换 `.topics-placeholder` 相关样式为 `.topics-grid/.topic-card`；新增 `.game-masonry/.game-col/.game-card/.game-poster/.game-detail/.game-platforms/.game-review/.game-link/.game-empty` 及响应式；保留 `--` 变量引用 |
| `assets/css/admin.css` | 新增 `.game-platform-grid`（复选框组）、`.game-cover-preview` 样式 |
| `assets/css/tokens.css` | 可选：新增 `--game-gap:14px`（若不新增，工程师在 components.css 内直接写 14px 亦可） |

> 说明：`docs/ARCH-GAME-TOPIC.md` 为设计交付物，不属于实现文件；`index.html` 无需改动（已引入 components.css / admin.css / motion.css，脚本由 ES Modules 动态导入）。

---

## 4. 数据结构与接口

### 4.1 DTO 定义

**GameDto（前台 `GET /api/games` 与后台 `GET /api/admin/games` 共用）**

| 字段 | 类型 | 说明 |
| ---- | ---- | ---- |
| `id` | Number | 主键 |
| `name` | String | 游戏名称（纯文本） |
| `platforms` | String[] | 平台枚举子集，空为 `[]` |
| `coverUrl` | String | 封面相对路径或 http(s)，空为 `''` |
| `coverWidth` | Number | 封面原始宽，0 表示未知 |
| `coverHeight` | Number | 封面原始高，0 表示未知 |
| `review` | String | 短评（纯文本） |
| `linkUrl` | String | 外链，空为 `''` |

> 不输出 `createdAt/updatedAt`（前台无需展示日期，PRD 明确无日期字段）；`sortOrder` 仅在后台 DTO 附带（表单不暴露）。

**平台枚举（固定 8 项，顺序即后台复选框顺序）**
`PC` · `Switch` · `PS5` · `PS4` · `Xbox` · `手机` · `GBA` · `其他`

### 4.2 API 列表

统一响应 `{code, data, message}`（`code:0` 成功）；错误用 `errors.badRequest/notFound` 等，中文 message。

| 方法 | 路径 | 鉴权 | 请求 | 成功响应 data |
| ---- | ---- | ---- | ---- | ---- |
| GET | `/api/games` | 否 | — | `GameDto[]`（按 `sort_order ASC, id ASC`） |
| GET | `/api/admin/games` | 是 | — | `{list: GameDto[]}` |
| POST | `/api/admin/games` | 是 | `{name, platforms[], coverUrl, coverWidth, coverHeight, review, linkUrl}` | `{id, name}`，HTTP 201 |
| PUT | `/api/admin/games/:id` | 是 | 同上全量字段 | `{id, name}` |
| DELETE | `/api/admin/games/:id` | 是 | — | `{id}` |
| POST | `/api/admin/upload/image` | 是 | `multipart/form-data`，字段 `file`，可选 `dir='games'` | `{url, filename, bytes}`，HTTP 201（**复用，不改**） |

**校验与清洗规则（在 `gameService` 内统一实现）**
- `name`：`trim` 后 1–200 字，空 → `errors.badRequest('名称不能为空')`。
- `platforms`：必须是数组；每元素必须属于 `PLATFORMS`，否则 `errors.badRequest('平台选项不合法')`；去重；长度 ≤8；允许 `[]`。
- `linkUrl`：空允许；非空复用 `linkService.httpUrl(value, '外链')` → 必须 `http(s)://`、拒本机/内网、≤500，错误中文（如"外链需以 http(s):// 开头"）。
- `coverUrl`：空允许；非空须匹配 `^/uploads/[A-Za-z0-9_/-]+\.(jpg|jpeg|png|webp|gif)$` 或 `^https?://`，否则 `errors.badRequest('封面地址不合法')`；≤500。
- `coverWidth/coverHeight`：`Number(value) || 0`，clamp 到 `0..65535`。
- `review`：`sanitizeHtml(review, {allowedTags: [], allowedAttributes: {}})` → 纯文本，再 `slice(0,500)`。
- `sortOrder`：新建恒 0；更新保持原值（UI 不传）。
- 所有 SQL 用 `?` 参数绑定；`platforms` 以 `JSON.stringify(platforms)` 入库。
- 更新/删除时 `affectedRows === 0` → `errors.notFound('游戏记录不存在')`。

### 4.3 类图（Mermaid）

```mermaid
classDiagram
    class GameRecord {
        +BigInt id
        +String name
        +String[] platforms
        +String coverUrl
        +Int coverWidth
        +Int coverHeight
        +String review
        +String linkUrl
        +Int sortOrder
        +Date createdAt
        +Date updatedAt
    }

    class GameService {
        +String[] PLATFORMS
        +toDto(row) GameDto
        +list() GameDto[]
        +create(payload) Object
        +update(id, payload) Object
        +remove(id) Object
        -text(value, max, label, min) String
        -normalizePlatforms(value) String[]
        -normalizeCover(value) String
        -plainText(value) String
    }

    class GamesPublicRouter {
        +GET_root(req, res, next) void
    }

    class AdminGamesRoutes {
        +requireAuth middleware
        +GET_games(req, res, next) void
        +POST_games(req, res, next) void
        +PUT_games_id(req, res, next) void
        +DELETE_games_id(req, res, next) void
    }

    class GameTopicsView {
        +render() String
        +mount() void
        +destroy() void
        -fetchGames() GameDto[]
        -cardHtml(item) String
        -emptyHtml() String
    }

    class MasonryEngine {
        -ResizeObserver observer
        -Map cards
        -Map detailHeights
        -Set correctedIds
        -Number expandedId
        -Number columnCount
        +createMasonry(host, options) MasonryEngine
        +setItems(items, renderCard) void
        +relayout() void
        +toggleExpand(id) void
        +notifyImageReady(id, w, h) void
        +destroy() void
        -columnCountFor(width) Number
        -estimateHeight(item, colWidth) Number
    }

    class TopicsView {
        +render() String
        +mount() void
        +destroy() void
    }

    class AdminManageView {
        +sectionOf(path) String
        +loadGames() Object
        +gamesHtml(data) String
        +bindGames() void
    }

    class UploadEndpoint {
        +POST_image(file, dir) Object
    }

    GameService ..> GameRecord : maps / validates
    GamesPublicRouter --> GameService : list
    AdminGamesRoutes --> GameService : CRUD
    GameTopicsView --> GamesPublicRouter : GET /api/games
    GameTopicsView --> MasonryEngine : setItems / toggleExpand
    MasonryEngine o-- GameRecord : renders cards
    TopicsView ..> GameTopicsView : links to /topics/game
    AdminManageView --> AdminGamesRoutes : CRUD calls
    AdminManageView --> UploadEndpoint : cover upload
```

---

## 5. 程序调用流程（时序图 Mermaid）

### 5.1 后台 CRUD（游戏管理）

```mermaid
sequenceDiagram
    autonumber
    actor Admin as 博主(浏览器)
    participant AM as admin.js 路由器
    participant MV as manage.js (games)
    participant API as api.js
    participant AR as /api/admin/games (admin.js)
    participant GS as gameService
    participant DB as MySQL game_record

    Admin->>AM: 访问 /admin/games
    AM->>AM: guarded() → ensureUser(/api/auth/me)
    alt 未登录
        AM-->>Admin: 跳转 /admin/login
    else 已登录
        AM->>MV: createManage({path}) → loadGames()
        MV->>API: get('/api/admin/games')
        API->>AR: GET (JWT cookie)
        AR->>GS: list()
        GS->>DB: SELECT ... ORDER BY sort_order,id
        DB-->>GS: rows
        GS-->>AR: GameDto[]
        AR-->>API: {code:0,data:{list}}
        API-->>MV: data
        MV-->>AM: render() 内联表单+表格
        AM-->>Admin: 游戏管理页

        Admin->>MV: 提交新增/编辑表单
        MV->>API: post/put('/api/admin/games', payload)
        API->>AR: POST/PUT
        AR->>GS: create/update
        GS->>GS: 校验 name/platforms/link/cover + sanitize review + JSON.stringify(platforms)
        GS->>DB: INSERT / UPDATE (? 参数绑定)
        DB-->>GS: insertId / affectedRows
        GS-->>AR: {id,name} 或 notFound
        AR-->>API: {code:0,data}
        API-->>MV: data → toast('游戏已保存')
        MV->>AM: refresh() 重新导航 → 列表刷新

        Admin->>MV: 点击删除（确认框）
        MV->>API: del('/api/admin/games/:id')
        API->>AR: DELETE
        AR->>GS: remove(id)
        GS->>DB: DELETE ... WHERE id=?
        DB-->>GS: affectedRows
        GS-->>AR: {id}
        AR-->>API: {code:0,data}
        API-->>MV: toast + refresh()
    end
```

### 5.2 前台瀑布流渲染 + 就地展开

```mermaid
sequenceDiagram
    autonumber
    actor Visitor as 访客(浏览器)
    participant Router as main.js router
    participant GV as gameTopics.js
    participant API as api.js
    participant GR as /api/games
    participant GS as gameService
    participant DB as MySQL
    participant ME as masonry.js
    participant MO as MotionKit

    Visitor->>Router: 从 /topics 点击【游戏】→ /topics/game
    Router->>GV: createGameTopics() → render()
    GV->>API: get('/api/games')
    API->>GR: GET（公开，无鉴权）
    GR->>GS: list()
    GS->>DB: SELECT ... ORDER BY sort_order,id
    DB-->>GS: rows
    GS-->>GR: GameDto[]（platforms 解析为数组）
    GR-->>API: {code:0,data:[...]}
    API-->>GV: items
    alt items 为空
        GV-->>Router: 空态「还没有游戏记录」
    else 有记录
        GV-->>Router: 视图骨架(含空 #gameMasonry)
        Router->>GV: mount()
        GV->>ME: createMasonry(host) + setItems(items, cardHtml)
        ME->>ME: ResizeObserver 读容器宽 → 定列数(1/2/3/4)
        ME->>ME: 按 cover_w/h 估算高度 → 最短列分装(appendChild)
        ME->>MO: observeList(cards, {batch:8,step:70})
        ME->>ME: img.onload → 偏差>2% 时节流 relayout(Set 防重复)

        Visitor->>ME: click [data-poster] (id=12)
        ME->>ME: 收起旧 expandedId（若有）
        ME->>ME: 当前卡片 is-expanded + detail.hidden=false（不调用 relayout）
        ME->>MO: stagger(detail 子元素, {step:60})
        ME-->>Visitor: 仅该列后续卡片下推，其它列不变

        Visitor->>ME: click [data-collapse] 或再次点海报
        ME->>ME: 收起当前卡（expandedId=null）
    end
    Visitor->>Router: 离开页面 → GV.destroy()
    Router->>ME: destroy() → 断开 ResizeObserver + 解绑事件
```

### 5.3 封面上传（复用现有端点 + 前端采尺寸）

```mermaid
sequenceDiagram
    autonumber
    actor Admin as 博主(后台表单)
    participant F as manage.js (games)
    participant Img as 浏览器 Image API
    participant U as POST /api/admin/upload/image
    participant M as multer + upload.js
    participant FS as uploads/games/
    participant GS as gameService
    participant DB as MySQL

    Admin->>F: 选择封面文件 (<input type=file>)
    F->>Img: URL.createObjectURL(file) → new Image().onload
    Img-->>F: naturalWidth / naturalHeight
    F->>F: 写入隐藏字段 coverWidth/coverHeight
    Admin->>F: 点击「上传封面」
    F->>U: api.upload('/api/admin/upload/image', file, 'file') + dir=games
    U->>M: imageUpload.single('file') 校验扩展名/魔数/5MB
    alt 校验失败
        M-->>F: 413/400 中文错误（如"图片不能超过 5MB"）
        F-->>Admin: toast(error)
    else 成功
        M->>FS: 写随机文件名
        FS-->>M: ok
        M-->>U: {url:'/uploads/games/xxx.jpg',filename,bytes}
        U-->>F: {code:0,data:{url,...}}
        F->>F: coverUrl = data.url，预览 <img>
        Admin->>F: 填名称/平台/短评/外链 → 提交
        F->>GS: POST/PUT /api/admin/games（含 coverUrl+coverWidth+coverHeight）
        GS->>DB: 参数化写入
        DB-->>GS: ok
        GS-->>F: {id,name}
        F-->>Admin: toast('游戏已保存') + 刷新列表
    end
```

---

## 6. 待明确事项（Anything UNCLEAR）

PRD 已拍板全部业务决策，**无阻塞项**。以下为架构默认假设，工程实现按此执行即可，不需再确认：

| # | 假设 | 影响 |
| ---- | ---- | ---- |
| A1 | 同一时刻只展开一张（PRD 建议，采纳） | `masonry.js` 只维护单个 `expandedId` |
| A2 | 封面宽高由后台浏览器端 `Image.onload` 采集，不检测服务端图片头 | `server/upload.js` 零改动；若用户禁用 JS 读取则尺寸为 0，走兜底 |
| A3 | 游戏记录不做分页（个人记录量小，一次全取） | `GET /api/games` 返回全量数组；若日后 >200 条再评估 |
| A4 | 专题列表页【影视库】为静态"筹备中"占位卡，不可点 | 只展示，不注册路由 |
| A5 | `sort_order` 默认 0，后台表单不暴露排序输入（PRD 4.4"字段仅五项"） | DTO 保留字段，UI 不出现 |
| A6 | 空 `cover_url` 时不显示海报图，展示纸纹占位块（P2 兜底） | `aspect-ratio` 仍生效，卡片仍参与分列 |

---

# Part B · 任务分解

## 7. 任务列表（按依赖顺序，4 个任务）

### T01 — 基础设施与数据层【P0｜无依赖】
**源文件（7）**
- `sql/schema.sql`（MOD：加 `game_record` DDL、改表数注释与节号）
- `sql/seed.sql`（MOD：`specialLinks` 默认注入【游戏】）
- `sql/migrations/2026-12-01-game-topic.sql`（NEW：幂等建表 + 条件注入）
- `server/services/gameService.js`（NEW：`PLATFORMS`、`toDto`、校验清洗、CRUD 数据访问）
- `server/routes/games.js`（NEW：`GET /api/games`）
- `server/routes/index.js`（MOD：挂载 `/games`）
- `assets/js/gamePlatforms.js`（NEW：前端平台枚举镜像与文案）

**验收**：执行 schema + 迁移两次均无错；未登录 `GET /api/games` 返回 `[]`（空库）；`platforms` 为空返回 `[]` 而非 `null`。

### T02 — 后台游戏管理（API + 页面）【P0｜依赖 T01】
**源文件（4）**
- `server/routes/admin.js`（MOD：`require gameService` + 4 条 CRUD）
- `assets/js/admin.js`（MOD：MENU 加游戏管理 + 注册 `/admin/games`）
- `assets/js/views/admin/manage.js`（MOD：`sectionOf`/`titles`/`loadGames`/`gamesHtml`/`bindGames`/`render`/`mount` 分派）
- `assets/css/admin.css`（MOD：平台复选组 + 封面预览样式）

**验收**：`/admin/games` 出现标签；新增/编辑/删除可用；未登录访问被 `guarded` 挡到登录页；封面走现有上传端点并回显；删除有 `confirm`。

### T03 — 前台专题列表 + 游戏页（视图 + 瀑布流引擎）【P0｜依赖 T01】
**源文件（4）**
- `assets/js/main.js`（MOD：import `createGameTopics` + 注册 `/topics/game`）
- `assets/js/views/topics.js`（MOD：真实专题列表，【游戏】入口 + 影视库预留）
- `assets/js/views/gameTopics.js`（NEW：拉数据、卡片渲染、空态、装配引擎）
- `assets/js/components/masonry.js`（NEW：分列/响应式/就地展开/尺寸校正/销毁）

**验收**：`/topics` → `/topics/game` 可跳转；真瀑布流错落；收起态零文字；点击就地展开且只推本列；断点 1/2/3/4 列；resize 后展开态保留；无筛选/排序控件。

### T04 — 前台样式、动效与集成联调【P1｜依赖 T02、T03】
**源文件（3）**
- `assets/css/components.css`（MOD：专题卡 + 瀑布流/详情全套样式，替换旧 `.topics-placeholder`）
- `assets/css/tokens.css`（MOD：可选 `--game-gap`）
- `assets/css/motion.css`（MOD：可选，为 `.game-detail` 展开加 `prefers-reduced-motion` 守卫）

**验收**：全中文 UI；纸纹视觉一致；展开动效沿用 MotionKit；`npm run verify`（Node 16.9 检查）通过；XSS/权限/上传回归见 §10 矩阵；产出可打包 zip。

### 任务依赖图（Mermaid）

```mermaid
graph TD
    T01[T01 基础设施与数据层<br/>schema/seed/migration/service/public route] --> T02[T02 后台游戏管理<br/>admin routes + admin.js + manage.js + admin.css]
    T01 --> T03[T03 前台专题列表+游戏页<br/>main.js + topics.js + gameTopics.js + masonry.js]
    T02 --> T04[T04 样式/动效/集成<br/>components.css + tokens.css + motion.css]
    T03 --> T04
```

> T02 与 T03 可并行；仅 T04 需两者完成。

---

## 8. 跨文件共享约定（Shared Knowledge）

1. **平台枚举**：后端权威 `gameService.PLATFORMS`，前端镜像 `assets/js/gamePlatforms.js`；取值固定 `['PC','Switch','PS5','PS4','Xbox','手机','GBA','其他']`，顺序一致。后台复选框与前台徽章都从各自常量生成，**不得硬编码散落**。
2. **字段命名**：DB 用 snake_case（`cover_url`/`link_url`/`sort_order`），API/DTO 与前端用 camelCase（`coverUrl`/`linkUrl`/`sortOrder`）。映射只在 `gameService.toDto` 一处完成。
3. **响应约定**：所有 API 走 `response.sendOk` / `errors.*`，形如 `{code,data,message}`；前端 `api.js` 已自动解包 `data`、非 0 抛 `ApiError`。新增端点不得自定义响应结构。
4. **SQL 安全**：一律 `db.query(sql, params)` 参数化；`platforms` 用 `JSON.stringify` 绑定；禁止字符串拼接用户输入。
5. **错误提示中文**：名称不能为空 / 平台选项不合法 / 外链需以 http(s):// 开头 / 封面地址不合法 / 游戏记录不存在 / 图片不能超过 5MB / 删除后无法恢复，确认删除？。沿用 `errors.badRequest(code 40001)` / `notFound(40400)` / `payloadTooLarge(41301)`。
6. **XSS 处理**：
   - 前台所有动态文本走 `escapeHtml`（`assets/js/dom.js`）。
   - 短评后端用 `sanitizeHtml(v,{allowedTags:[],allowedAttributes:{}})` 纯文本化；前端仍 `escapeHtml` 双保险。
   - 外链仅 `http(s)`，渲染 `target="_blank" rel="noopener noreferrer"`；封面仅站内 `/uploads/` 或 `http(s)`。
   - 平台徽章来自固定枚举，仍 `escapeHtml`。
7. **时间**：DB 存 UTC；本功能**不向用户展示任何日期**，不引入 `timezone.js`（无需）。
8. **代码风格**：新增 JS **无注释**（仅在反直觉处允许一行极简中文，如 `// 展开不重排，避免跳列`）；SQL  migrations 可保留简短中文注释（与现有 `.sql` 一致）；ES Modules 用 `export default` / 命名导出的现有风格。
9. **无新 npm 依赖**：`package.json` 不改；不引入 wasm/模拟器库。
10. **上传目录**：封面用 `dir='games'` 传入现有端点，落 `uploads/games/`，返回 `/uploads/games/...`；不加新路由与新目录。
11. **路由跳转**：站内链接统一 `href="/..." data-link`（走 `router.js` 的 SPA 拦截）；外链不用 `data-link`（新窗口）。
12. **清理**：视图 `destroy()` 必须断开 `ResizeObserver`、移除 `click`/`keydown` 监听、清空引用，避免 SPA 切换后内存泄漏。

---

## 9. 明确「不做什么」（范围护栏）

工程师**不得**实现以下任何一项（PRD 明确排除，出现即视为越界）：

- ❌ 游戏模拟器、ROM 加载、wasm 内核、任何"试玩"入口
- ❌ 存档 / 进度保存 / 游戏状态管理
- ❌ 评分、星级、分数
- ❌ 游玩状态（想玩/在玩/玩过）、游玩时长、任何业务日期字段
- ❌ 前台筛选条、排序控件（含按平台/评分/时间筛选或排序）
- ❌ 弹窗 / modal / 独立详情页 / 全局覆盖层（"就地展开"是卡片内局部展开）
- ❌ 新增上传端点或上传目录（复用 `POST /api/admin/upload/image`）
- ❌ 新增 npm 生产依赖（Node 16.9 原生能力 + 现有依赖足够）
- ❌ 多语言（全站仅中文）
- ❌ 改动全屏菜单 `menu.js` 逻辑（SPECIAL 由 `config.specialLinks` 驱动，仅 seed/迁移注入默认值）
- ❌ 给 `game_record` 增加评分/状态/时长/日期列，或在后台表单暴露这些字段

---

## 10. 回归风险点与 QA 验证矩阵（R1–R18）

| 编号 | 风险点 | 验证步骤 | 通过标准 |
| ---- | ---- | ---- | ---- |
| R1 | `/topics` 占位未改造 | 访问 `/topics` | 显示【游戏】入口卡与影视库预留卡；点【游戏】到 `/topics/game` |
| R2 | SPECIAL 菜单未出现 | 全新安装（跑 seed/迁移）后开全屏菜单 | SPECIAL 列出现【游戏】→ `/topics/game`；手动改 `specialLinks` 后菜单跟随 |
| R3 | 瀑布流不"真" | 造 6–8 张不同宽高海报 | 错落排布、高度不一、非等高网格；按最短列装箱 |
| R4 | 收起态露出文字 | 首屏检查任一未展开卡片 DOM 与视觉 | 只有海报，无名称/平台/短评/外链可见（详情 `hidden`） |
| R5 | 展开引发整列重排 | 在第 1 列某卡点展开，观察第 2/3/4 列 | 仅该列后续卡片下推，其它列卡片位置完全不变（G1/G2） |
| R6 | 多卡同时展开 | 展开 A 再展开 B | A 自动收起，任一时刻仅一张展开 |
| R7 | 收起后位置错乱 | 展开再收起同一卡 | 卡片回到原视觉位置，列高恢复 |
| R8 | 响应式重排丢展开态 | 展开一卡后拖动窗口跨越 1040/760/480 断点 | 列数正确变化（4/3/2/1），展开卡片连同详情整体移到新列、仍为展开态（G3） |
| R9 | 图片加载抖动 | 首屏快速刷新，对比图片加载前后卡片位置 | 有尺寸时零位移；无尺寸时 `onload` 后仅一次重排（Set 防重复），无抖动循环 |
| R10 | 空态缺失 | 空库访问 `/topics/game` | 显示中文「还没有游戏记录」 |
| R11 | 误加筛选/排序 | 检查页面控件 | 无任何筛选条、排序按钮、下拉 |
| R12 | 后台 CRUD 不刷新前台 | 新增/编辑/删除记录后刷新前台 | 前台即时反映；编辑保留 id；删除后不再显示 |
| R13 | 封面上传异常 | 上传 6MB 图 / `.txt` / 改扩展名伪装 | 5MB 上限与魔数校验生效，中文错误；1–5MB 正常回显并进入 `/uploads/games/` |
| R14 | 前端 XSS | 名称/短评填 `<img src=x onerror=alert(1)>`、外链填 `javascript:` | 前台不执行脚本（文本转义 + 后端纯文本化）；`javascript:` 被拒 |
| R15 | 权限绕过 | 未登录访问 `/admin/games` 与 CRUD API；直接访问 `/api/games` | 后台被挡到登录页/401；公开读取 200 |
| R16 | 迁移不幂等 / schema 不同步 | 连续执行迁移脚本两次；对照 schema.sql 与迁移 DDL | 均无报错、无重复表/列/配置；字段一致 |
| R17 | 外链打开方式错误 | 点击展开态「查看游戏详情」 | `http(s)` 目标新窗口打开且带 `noopener noreferrer`；空外链不渲染按钮 |
| R18 | 越界字段/依赖 | 全量搜代码与 DDL | 无评分/状态/时长/日期字段；无 ROM/wasm/模拟器；`package.json` 未变；新增 JS 无注释；Node 16.9 `npm run verify` 通过 |

**额外冒烟**：SPA 从 `/topics/game` 跳到 `/` 再返回，无重复事件绑定（ResizeObserver 已 disconnect）、无控制台报错。

---

## 11. 交付与附则

- 实现完成后由工程师产出可交付目录，主理人统一打包 zip 上传；无需构建步骤（原生 ES Modules + 静态资源）。
- 部署侧需在库上执行 `sql/migrations/2026-12-01-game-topic.sql`（新装可直接用 `schema.sql` + `seed.sql`）。
- 本设计文档即验收依据之一（PRD 验收项"架构设计文档已评估瀑布流方案"由本文满足）。
