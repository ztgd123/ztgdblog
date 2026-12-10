# 故事专题 PRD

| 项目 | 内容 |
| ---- | ---- |
| 文档语言 | 简体中文（全站仅中文，不做多语言） |
| 项目名称 | `story_topic` |
| 技术栈约束 | 沿用本站现状：Node.js 16.9 + Express 4.18 + MySQL 8.4 + 原生 ES Modules SPA + CSS 变量；**不新增 npm 生产依赖**；新增 JS 保持无注释风格；产物须能在 Node 16.9 运行 |
| 原始需求复述 | 新增一个 SPECIAL 专题【故事】，展示博主自己写的小说。写文章时增加一个勾选项【是否添加入故事】；勾选后显示输入栏【属于】，用来判断这篇文章属于哪本书（博主会写多本、主题不同）；如果填写的书名之前没有，则自动新建这本书。前台按「小说书籍」分组展示这些文章，书籍来源于文章填写的【属于】值。 |
| 范围说明 | 本 PRD 仅覆盖「故事专题 + 编辑器勾选归属 + 书籍自动新建」功能，范围以本文件为准。 |
| 交付约束（硬性） | **以后提供的 zip 必须保留完整文件夹结构，不得把所有文件扁平摊平到包根。** 参照仓库目录原样打包，例如 `assets/js/views/storyTopics.js`、`assets/js/views/admin/editor.js`、`server/services/storyService.js`、`server/routes/stories.js`、`sql/migrations/xxxx-xx-xx-story-topic.sql`、`docs/PRD-story-topic.md` 各自留在对应目录。违反即视为交付不合格。 |

---

## 1. 产品目标

1. **给连载小说一个独立归处**：博主的多本小说按「书籍 → 章节」两级组织，访客一眼能看清有哪些书、每本写了哪些章节。
2. **写作时零额外后台操作**：博主只需在写文章时勾一下、填一个书名，书籍即自动建立，无需再去单独的书籍管理页维护。
3. **复用现有写作与阅读体验**：勾选/输入框融入现有编辑器，专题页沿用现有 SPECIAL 专题的视觉与路由习惯，不给博主和访客增加学习成本。

---

## 2. 用户故事

1. 作为博主，我希望在写文章时勾选【是否添加入故事】并填写书名，把这篇文章归到某本小说下，省去单独管理书籍的步骤。
2. 作为博主，我希望填写一个新书名时系统自动建书、填写已有书名时自动复用，避免重复建书。
3. 作为博主，我希望重新编辑文章时能看到之前勾选的状态和填写的书名，方便修改。
4. 作为访客，我希望在【故事】专题里按书名分块看到博主写的小说章节列表，并可直接点进章节阅读。
5. 作为访客，我希望未登录也能浏览故事专题，只是在没有已发布章节时看到友好的空提示。

---

## 3. 需求池

### P0（必须）

- `/topics` 专题列表页新增【故事】入口卡片，点击进入 `/topics/story`。
- 新增 `/topics/story` 前台专题页，**按书籍分组**展示故事文章：每个书籍一块，块内是该书下的文章（章节）链接列表。
- 书籍及其归属**完全来源于文章填写的【属于】值**：不为「书籍」提供独立的手工 CRUD 后台，书籍由文章保存时自动建立/复用。
- 编辑器（新建 + 编辑文章）在「发布设置」区新增勾选项【是否添加入故事】；**勾选后显示输入框【属于】**，取消勾选则隐藏该输入框。
- 勾选但【属于】为空/全空白时**阻止保存**并给出中文错误提示，焦点定位到【属于】输入框。
- 书名**规范化**后作为唯一键：同名（规范化后相同）复用已有书籍，不同名新建书籍（见 4.3）。
- 保存文章时，服务端在同一事务内完成「解析/新建书籍 + 写入文章归属」，保证不产生孤儿书籍或脏归属。
- 文章编辑回填：打开已存在的文章时，回填勾选状态与【属于】书名（见 4.8）。
- **前台只展示 `published` 文章**：`draft` 文章即使勾选了也不出现在故事页（见 4.9）。
- 权限：故事专题页与公开读取接口**无需登录**；编辑器与文章写入接口沿用现有 `requireAuth`（见 4.10）。
- 全中文 UI；不新增 npm 生产依赖；新增 JS 无注释；Node 16.9 可运行。
- 交付 zip 保留目录结构（见文首「交付约束」）。

### P1（应该）

- 【属于】输入框带 `<datalist>` 候选，列出已存在的书名，帮助博主复用而非手打（复用公开故事接口的数据即可）。
- 后台文章列表在标题旁显示一个轻量「故事」标记，便于识别哪些文章已加入故事。
- 前台书籍分组按「该书最新章节发布时间」倒序排列；组内章节按发布时间正序（首章在前）排列，符合阅读顺序。
- 空态、加载失败态均为中文提示（见 4.13）。
- 动效沿用 MotionKit（书籍块/章节列表入场），尊重 `prefers-reduced-motion`。

### P2（可以）

- 书籍块可折叠/展开（默认展开）。
- 未来如需给书籍加封面/简介/排序，基于 `story_book` 表扩展（表结构见 4.2 建议），本期不做。

---

## 4. 关键规则与落地约定（供架构师直接落地）

### 4.1 专题入口与 URL

- `/topics` = 专题列表页（现有实现），新增【故事】卡片，与【游戏】【阅读】同级：
  - `<a class="topic-card" href="/topics/story" data-link>…STORY / 故事 / 我写的小说 · 按书籍分卷…</a>`
- `/topics/story` = 故事专题页，注册位置：`assets/js/main.js:44-46` 附近新增 `router.register('/topics/story', createStoryTopics, 'site')`，并 import `createStoryTopics`（新文件 `assets/js/views/storyTopics.js`）。
- 全屏菜单 SPECIAL 列继续由 `config.specialLinks` 驱动（`assets/js/components/menu.js:68-70`），**不改菜单逻辑**：
  - `sql/seed.sql:21` 的 `specialLinks` 默认值改为包含两项：`[{"name":"游戏","url":"/topics/game"},{"name":"故事","url":"/topics/story"}]`。
  - 新迁移脚本幂等注入：仅当 `specialLinks` 仍等于「只有游戏」的默认旧值 `[{"name":"游戏","url":"/topics/game"}]` 时追加【故事】；**绝不覆盖博主已自定义的配置**。已装库也可在「站点设置 → 特别链接」手动追加。
- 直接访问 `/topics/story`（刷新/新标签打开）必须正常：`server/middleware/legacy.js:66-69` 的 `STATIC_PREFIXES` 已含 `/topics` 且其子路径判定（`path.indexOf('/topics/') === 0`）会把 `/topics/story` 视为已知路由，**无需改动**；SPA 回退到 `index.html` 后由前端路由接管。

### 4.2 书籍与文章的关联模型

**权威来源**：书籍是从文章的【属于】值派生的实体。本期的判定规则是「规范化书名相同 = 同一本书」，规范化规则见 4.3。

**建议数据模型**（架构师可据此落地，或给出等价方案）：

- 新增书籍表 `story_book`（内部实体，无独立后台 CRUD）：

| 字段 | 类型 | 必填 | 说明 |
| ---- | ---- | ---- | ---- |
| `id` | BIGINT UNSIGNED PK AI | 是 | 内部主键 |
| `name` | VARCHAR(100) | 是 | **展示书名**：首次保存时的原始写法（仅做 4.3 的清洗，不转小写） |
| `normalized_name` | VARCHAR(100) `COLLATE utf8mb4_0900_bin` UNIQUE | 是 | **去重键**：4.3 规范化后的值（含小写化）；用二进制排序规则保证匹配完全由应用控制，不受表默认 `utf8mb4_0900_ai_ci` 影响 |
| `created_at` / `updated_at` | DATETIME | 是 | UTC，沿用现有约定 |

- `article` 表新增两列：

| 字段 | 类型 | 说明 |
| ---- | ---- | ---- |
| `is_story` | TINYINT(1) NOT NULL DEFAULT 0 | 是否加入故事（勾选状态） |
| `story_book_id` | BIGINT UNSIGNED NULL | 归属书籍 id；未勾选/未填书名为 NULL |

- 同步 `sql/schema.sql`（含表数量注释）并提供幂等迁移脚本 `sql/migrations/2026-12-xx-story-topic.sql`（沿用 `information_schema` + `PREPARE` 惯例）。
- `server/routes/admin.js:763` 的 `BACKUP_TABLES` 数组追加 `story_book`，保证备份覆盖新表。
- 裸数据兜底：若架构师选择更简方案（只在 `article` 上加 `story_book` 文本列、查询时按规范化值分组），也可接受，但**必须**保证 4.3 的去重语义与 4.6 的复用语义完全一致；不得出现「同名两本书」或「改一个书名就分裂成两本」。

### 4.3 书名规范化规则（必须写清并前后端一致）

对【属于】输入值按以下顺序处理，得到 `name`（展示名）与 `normalized_name`（去重键）：

1. **转字符串**：`null`/`undefined` 视为 `''`。
2. **去控制字符**：删除 `U+0000–U+001F` 与 `U+007F`。
3. **Unicode NFC 规范化**（`String.prototype.normalize('NFC')`）。
4. **全角空格 `U+3000` → 半角空格**；随后把连续的空白（ASCII 空格/制表/换行/全角空格转换后的空格）**折叠为单个半角空格**。
5. **去首尾空白**（trim）。
6. **长度校验**：`name` 超过 **100 个字符** → 报错「书名不能超过 100 字」，不保存。
7. **空值校验**：清洗后 `name === ''` → 按 4.5 处理。
8. **生成去重键**：`normalized_name = name.toLowerCase()`（**仅 ASCII 字母小写化**；中文不受影响；全角/半角字母数字互转**不做**，例如 `ＡＢＣ` 与 `ABC` 视为不同书；全角/半角标点亦**不做**互转，例如 `（上）` 与 `(上)` 视为不同书）。
   - 说明：采用「大小写不敏感匹配、展示名保留原始写法」是为了避免博主手误大小写导致重复建书；全角/半角不折叠是为了不误并形近但不同的书名。
9. **展示名取首次写法**：复用已有书籍时，**不修改**其 `name`，只把文章指向该书籍 id。

> 前后端必须使用同一套规则：后端 `server/services/storyService.js` 为权威实现，前端仅做长度/空的即时提示，最终以服务端结果为准。

### 4.4 编辑器交互：勾选与输入框的显示/隐藏

- 位置：`assets/js/views/admin/editor.js` 的 `sidePanelHtml()`「发布设置」块内，建议放在「允许评论」附近。
- DOM 结构建议：
  - `<label class="side-check"><input type="checkbox" id="edStory"> 是否添加入故事</label>`
  - `<div class="side-field" id="edStoryBookField" hidden><span>属于</span><input type="text" id="edStoryBook" maxlength="100" placeholder="填写书名，如：星之书 第一卷" list="edStoryBookOptions"><datalist id="edStoryBookOptions"></datalist></div>`
- 显示/隐藏规则（在 `mount()` 里绑定 `change` 事件）：
  - 勾选 `#edStory` → `#edStoryBookField.hidden = false`，输入框可见。
  - 取消勾选 → `#edStoryBookField.hidden = true`；**输入框内容不清空**（保留文本，便于误取消后恢复），但保存时按 4.7 忽略其值。
  - 初始渲染时按文章回填状态决定显示/隐藏（见 4.8）。
- 保存时读取：`isStory = Boolean(qs('#edStory').checked)`；`storyBook = isStory ? String(qs('#edStoryBook').value || '') : ''`，加入 `payload`（`save()` 函数约 251-263 行的 `payload` 对象）。
- 本地草稿（`localStorage`，`DRAFT_KEY`）需**扩展字段**：`persistDraft()` 额外写入 `isStory`/`storyBook`；`restoreDraft()` 恢复时同步回填勾选状态、输入框值与显示/隐藏。否则本地草稿恢复会丢失归属信息（P0，不能漏）。

### 4.5 空值校验与错误提示

- 触发时机：点击「保存草稿」「发布」或 `Ctrl/Cmd+S` 时，在 `save()` 中于标题校验之后执行。
- 规则：
  - 若 `isStory === true` 且 `storyBook` 按 4.3 清洗后为空 → **阻止保存**，toast 错误「勾选了【是否添加入故事】请填写属于哪本书」，并 `qs('#edStoryBook').focus()`。
  - 若清洗后 `name.length > 100` → 阻止保存，toast「书名不能超过 100 字」（前端 `maxlength=100` 是辅助，服务端仍须校验）。
  - 若 `isStory === false` → 不做书名校验，`storyBook` 不提交或提交空串。
- 服务端**必须重复校验**（不可信前端）：`storyService` 对 `isStory=true` 且书名为空 → `errors.badRequest('勾选了【是否添加入故事】请填写属于哪本书')`（code 40001）；超长 → `errors.badRequest('书名不能超过 100 字')`。
- 所有错误提示均为中文，沿用现有 `admin:toast` / `errors.*` 机制。

### 4.6 书籍自动新建逻辑（同名复用 · 异名新建）

在文章 `create`/`update` 的服务层事务内（`articleService.create` / `update` 已用 `db.withTransaction`）：

1. 若 `isStory === false` → `story_book_id = null`，跳过以下逻辑。
2. 若 `isStory === true`：
   1. 计算 `name` / `normalized_name`（4.3）。
   2. 按 `normalized_name` 查询 `story_book`：
      - **命中** → 复用该行 `id`，**不更新** `name`。
      - **未命中** → `INSERT INTO story_book (name, normalized_name) VALUES (?, ?)`，取 `insertId` 作为书籍 id（即「新建书籍」）。
        - 并发兜底：若插入撞 `uk_normalized_name`（`ER_DUP_ENTRY`）→ 回滚后按 `normalized_name` 再查一次并复用，保证幂等。
   3. `story_book_id = 该 id`。
3. 文章行写入 `is_story` 与 `story_book_id`；与书籍查询/插入处于**同一事务**。
4. 新建的 `story_book` 记录`created_at/updated_at` 由数据库默认值填充。

> 结果保证：任何时刻 `story_book` 中不存在 `normalized_name` 重复的两行；同一篇文章只属于一本书；不同规范化书名自动各建一本。

### 4.7 取消勾选 / 清空属于 / 删除文章的处理

- **取消勾选（再保存）**：`is_story = 0`、`story_book_id = NULL`。文章与书籍解绑，**不删除书籍行**（书籍可能还有其他文章；且避免误删后历史归属混乱）。该书若无任何 `published` 文章，则不会出现在故事页（见 4.9）。
- **清空【属于】但仍勾选**：按 4.5 视为空值校验失败，**阻止保存**；不允许出现「勾选了却没书名」的记录。
- **编辑时把书名改成另一个已有书名**：复用目标书籍 id，原书籍不删除（若原书已无已发布文章则自然不在前台显示）。
- **编辑时把书名改成全新书名**：新建书籍并改指向（见 4.6）。
- **删除文章**：沿用 `articleService.remove()`，因 `story_book_id` 只是普通列、无外键约束，删文章不影响书籍行；该书无已发布文章后自然不显示。**不提供书籍删除入口**（无需级联删除逻辑）。
- **草稿转发布 / 发布转草稿**：归属字段保持不变，是否展示按 4.9 决定。

### 4.8 文章编辑回填

- 服务端 `articleService.adminGet()`（约 446-474 行）的返回对象追加：
  - `isStory: Number(row.is_story) === 1`
  - `storyBook: <该文章 story_book_id 对应的 name>`（LEFT JOIN `story_book`，取不到则 `''`）
- 前端 `createEditor()`：`article` 加载后，`sidePanelHtml()` 用 `current.isStory` 决定 checkbox 的 `checked`，用 `current.storyBook` 作为 `#edStoryBook.value`，并据此决定 `#edStoryBookField.hidden`。
- 新建文章：默认未勾选、输入框隐藏、书名为空。
- 本地草稿恢复（4.4）也要回填这三项，且恢复后需重新触发显示/隐藏逻辑。

### 4.9 草稿 / 已发布状态的展示规则

- **故事专题页为公开页面，只展示 `status = 'published'` 的文章。** `draft` 文章即便勾选了【是否添加入故事】也不出现在故事页，也不计入书籍的章节数。
- 理由：现有文章详情页 `getByPath` 本身只允许 published（`articleService.js:145`），草稿无法被访客阅读；在故事页展示会造成死链。
- 书籍是否出现在故事页，取决于它是否至少关联一篇 `published` 文章；零已发布章节的书籍不渲染（避免出现空书块）。
- 博主操作：文章存为草稿时归属照常保存，发布后自动出现在故事页；从已发布改回草稿则自动从故事页消失。

### 4.10 未登录访问与权限

- `/topics/story` 前台页与公开读取接口（建议 `GET /api/stories`）**无需登录**，任何访客可浏览。
- 编辑器 `/admin/posts/new`、`/admin/posts/:id/edit` 与文章写入接口 `POST/PUT /api/admin/articles` 沿用现有 JWT cookie + `requireAuth`；未登录访问后台路径由 `admin.js` 的 `guarded()` 重定向到 `/admin/login`。
- 书籍不存在独立公开/后台 CRUD 接口；【属于】候选（P1 datalist）从公开故事接口派生的书名列表获取，不暴露敏感信息。

### 4.11 前台展示形态与排序（建议，架构师可微调）

- 页面骨架（参照 `readingTopics.js` / `gameTopics.js`）：
  - `<h2 class="page-title">STORY</h2>`、`<p class="page-sub">我写的小说 · 按书籍分卷</p>`、`返回专题` 链接（`data-link` 指向 `/topics`）。
  - 书籍列表容器：每个书籍一个 `<section class="story-book">`，含 `<h3 class="story-book__name">{书名}</h3>` 与章节 `<ul>`。
  - 章节项：`<a href="{文章 URL}" data-link>{章节标题}</a>`，文章 URL 用现有 `slug.publicUrl(row.url_key)`（形如 `/2026/12/08/xxx`），点击走 SPA 站内跳转；可附日期（北京时间，复用 `formatDotDate`），非必需。
- 排序：
  - 书籍块：按该书下**最新已发布章节的 `published_at` 倒序**；并列时按 `story_book.id` 升序。
  - 组内章节：按 `published_at` **正序**（首章在前，便于顺序阅读）；并列按 `article.id` 升序。
- 空态：无任何已发布故事文章时显示中文「还没有故事」。
- 加载失败：显示中文「故事加载失败，请稍后再试」（沿用 `api.get` 抛错 + `err.message` 兜底模式）。
- 不做：筛选条、排序控件、书籍封面/简介、独立书籍详情页、评论/点赞（故事章节沿用文章本身的能力，不在专题页重复）。

### 4.12 接口与 DTO 约定（建议）

- 新增公开接口（挂 `server/routes/index.js`，与 `/games`、`/books` 同级）：
  - `GET /api/stories` → 无鉴权，返回 `StoryBookDto[]`：
    ```
    [
      {
        "id": 1,
        "name": "星之书",
        "articles": [
          { "id": 12, "title": "第一章 · 启程", "url": "/2026/12/01/chapter-1", "publishedAt": "2026-12-01T..." }
        ]
      }
    ]
    ```
    - 只含 `published` 文章；零已发布章节的书籍不返回。
- 文章后台接口（**复用现有，不新增端点**）：
  - `GET /api/admin/articles/:id` → 追加 `isStory`、`storyBook`。
  - `POST /api/admin/articles`、`PUT /api/admin/articles/:id` → 请求体追加 `isStory`（boolean）、`storyBook`（string）。
  - 响应结构不变（`{code, data, message}`，`code:0` 成功），沿用 `response.sendOk` / `errors.*`。
- 安全：
  - 所有 SQL 用 `?` 参数化；书名写入前按 4.3 清洗。
  - 前端渲染所有插值走 `escapeHtml`（`assets/js/dom.js`），文章 URL 由服务端 `slug.publicUrl` 生成，不接受前端传入的原始 URL。
  - datalist 候选书名也走 `escapeHtml`。

### 4.13 中文文案清单

- 专题入口：STORY / 故事 / 我写的小说 · 按书籍分卷 / 返回专题
- 编辑器：是否添加入故事 / 属于 / 填写书名，如：星之书 第一卷
- 空态与错误：还没有故事 / 故事加载失败，请稍后再试 / 勾选了【是否添加入故事】请填写属于哪本书 / 书名不能超过 100 字 / 请先填写文章标题
- 后台标记：故事

> 不引入多语言；新增 UI 文案全部为中文。

---

## 5. 验收标准（可勾选）

- [ ] `/topics` 显示【故事】入口卡片，点击以 SPA 跳转到 `/topics/story`。
- [ ] 全屏菜单 SPECIAL 列出现【故事】→ `/topics/story`（新装 seed 默认注入；已装库迁移幂等追加且不覆盖自定义配置）。
- [ ] 直接访问/刷新 `/topics/story` 返回 200 且正常渲染；未登录可访问。
- [ ] 故事页按书籍分组展示：每个书籍一块，块内是已发布章节链接，点击可进入文章详情。
- [ ] 书籍与章节来源完全是文章的【属于】值；不同书名各显示一本，相同规范化书名合并为一本。
- [ ] 编辑器新增【是否添加入故事】勾选框；勾选显示【属于】输入框，取消勾选隐藏（文本保留）。
- [ ] 勾选但书名为空/全空白时阻止保存、中文提示并聚焦输入框；服务端同样校验。
- [ ] 书名按 4.3 规范化：trim、空白折叠、大小写不敏感匹配、全半角不折叠、超 100 字报错。
- [ ] 新书名自动建 `story_book` 行，已有书名复用且展示名不被覆盖；无重复 `normalized_name`。
- [ ] 保存/更新文章与书籍建/查在同一事务内完成，无孤儿数据。
- [ ] 取消勾选后保存 → 文章与书籍解绑，前台不再显示该章节；书籍行保留。
- [ ] 编辑已有文章时正确回填勾选状态与书名；本地草稿恢复也不丢失这两项。
- [ ] `draft` 文章不出现在故事页；发布后才出现；从已发布改回草稿则消失。
- [ ] 后台文章写入接口未登录返回 40100；故事页与 `/api/stories` 未登录可访问。
- [ ] 前端所有插值经 `escapeHtml`；SQL 全部参数化；XSS 注入书名不执行脚本。
- [ ] `schema.sql` 与迁移脚本同步；迁移连跑两次无报错、无重复表/列/配置；`BACKUP_TABLES` 含 `story_book`。
- [ ] 不新增 npm 生产依赖；新增 JS 无注释；Node 16.9 下 `npm run verify` 通过。
- [ ] **交付 zip 保留完整目录结构**（`assets/`、`server/`、`sql/migrations/`、`docs/` 等各归其位），未扁平化。

---

## 6. 待确认项

**无阻塞项。** 关键业务规则已在本 PRD 中拍板：

- 书名去重语义见 4.3（大小写不敏感、全半角不折叠、100 字上限）。
- 草稿不展示、不提供独立书籍管理后台、章节按发布时间正序排列见 4.9 / 4.11。
- 数据模型采用 `story_book` 表 + `article` 两列（4.2）为建议方案，架构师可给等价实现，但必须满足 4.6 / 4.7 的行为约束。
- 交付 zip 必须带目录结构（文首「交付约束」），不可扁平。
