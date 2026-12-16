# 加密文章专题系统架构设计（ARCH-ENCRYPTED-SPECIAL）

| 项目 | 内容 |
| ---- | ---- |
| 文档语言 | 简体中文（全站仅中文，不做多语言） |
| 上游输入 | `docs/encrypted-special-prd.md`（唯一需求真相源，已定稿）；`deliverables/encrypted-special-prototype-20261212.html`（UI 视觉与文案唯一依据）；主理人任务 #2 简报（补充约束与既定决策） |
| 参照惯例 | `docs/ARCH-STORY-TOPIC.md`（同类专题增量、SPECIAL 条件 UPDATE 幂等覆盖保护）、`docs/ARCH-GAME-TOPIC.md`（任务分解与回归矩阵写法）、`docs/ARCHITECTURE.md`、`DESIGN_SPEC.md`、`DEV_HANDOFF.md` |
| 技术栈 | Node.js 16+ / Express 4.18 / MySQL 8.4 / mysql2 / bcryptjs / jsonwebtoken / 原生 ES Modules SPA（无构建）/ CSS 变量 |
| 硬约束 | **零新增 npm 生产依赖**；中文 utf8mb4；站主不操作数据库 → 必须给可复制 Docker SQL 命令；新增代码注释用中文并解释「为什么」；文案逐字对齐原型，不自行增加界面说明文字 |
| 架构师 | 高见远（Gao） |
| 状态 | 定稿，工程师可直接逐任务实现 |

---

## 0. 结论摘要（先看这里）

1. **门禁放在服务端，不放前端**：正文、摘要、封面、目录、正文派生摘要全部由服务端按「本次会话是否已用密码解锁该篇」决定下发。前端隐藏不算保护，抓包直调接口也拿不到正文（PRD 6.2）。
2. **解锁态载体 = HttpOnly 会话 Cookie + JWT 凭据**：每篇一个 `ztgd_u_<文章id>` Cookie，值为 `JWT{aid, typ:'unlock'}`，签名用现有 `config.jwt.secret`；**不设 Max-Age/Expires → 关闭浏览器即失效**；JWT 内 `expiresIn:'12h'` 仅作兜底。凭据**不含密码、哈希、正文**。前端 `api.js` 已是 `credentials:'same-origin'`，**零改动**。
3. **密码只走不可逆哈希**：复用 `auth.hashPassword()` / `auth.comparePassword()`（内部 bcryptjs，10 rounds）。明文只在一次请求的内存里，不落库、不进日志、不随任何接口下发。编辑时密码框留空 = 沿用旧哈希、不回显。
4. **三处已知泄露通道 + 全量封堵矩阵**：`getByPath` 的 `SELECT a.*` 改显式白名单；`buildSummary` 的正文派生摘要在加密文章未解锁时不下发；`list` 的 `content_md LIKE` 通过统一 `a.is_encrypted = 0` 条件封堵；另补齐 `recent` / `neighbors` / `archive` / 分类与标签计数 / AI 总结 / RSS 六条旁路（见 §3.4）。
5. **一处封堵覆盖多处**：首页、`/articles`、分类页、标签页、`/search`、`/archive`、最近更新、左栏 `ARTICLES` 计数、右栏 CATEGORY 计数、RSS——全部经由 `articleService.list()` 或 `recent()` 或统一计数 SQL，改在 service 层即可，前端列表视图零改动。
6. **SPECIAL 入口只改数据**：`sql/seed.sql` 默认值改为「游戏 + 故事 + 加密文章」三条；迁移用**条件 UPDATE**（`value IN` 列出旧值与空值、**不含新三条默认值**）注入，博主自定义值绝不覆盖。`menu.js` / `legacy.js` **零改动**（`legacy.js` 的 `STATIC_PREFIXES` 已含 `/topics` 且支持子路径，直达/刷新 200）。
7. **失败限流（FR-17 定值）**：`ratelimit.hit()` 内存滑动窗口，**15 分钟窗口 / 同一 IP + 同一文章 5 次失败**；超限返回 `42901`，但 message 仍是「密码不对，再试一次」（FR-10 不泄露失败原因），前端按钮冷却。成功解锁立即 `unhit` 清计数。不扩 `visit_record` 的 ENUM（避免额外迁移），与 `comment` / `link` 限流同风格。
8. **任务分解 5 个**（上限 5）：T01 数据与后端基础设施 → T02 服务端门禁 + 后台保存闭环 → T03 前台专题页与解锁弹窗 → T04 样式与视觉对齐 → T05 QA 脚本与风险验证。T02/T03 可并行设计，T04/T05 收尾。
9. **数据库新增 3 列 + 1 索引**：`is_encrypted` / `read_password_hash` / `password_puzzle` / `idx_encrypted_pub`；**解锁态不落库**（PRD 6.4）。
10. **新增文件 6 个、修改文件 14 个**，另附正反迁移与 QA 脚本，详见 §2。

---

# Part A · 系统设计

## 1. 实现方案与技术选型

### 1.1 核心难题判定：为什么必须服务端校验 + 服务端门禁

PRD 6.2 已拍板服务端校验。架构侧补充三条必须同时成立的工程约束：

| 难题 | 错误做法 | 本设计做法 |
| ---- | ---- | ---- |
| 前端"锁住"正文 | 把正文/密码随详情接口下发，前端用 JS 隐藏 | 未解锁时**服务端就不查/不下发**正文列；响应里根本没有该字段内容 |
| 用 `a.*` 图省事 | 新字段并入 `SELECT a.*`，密码哈希随详情泄露 | `getByPath` / `adminGet` 一律显式字段白名单，`read_password_hash` **永不进入任何公开 SELECT** |
| 只堵详情页 | 列表/搜索/摘要/上下篇/归档/RSS/AI 总结仍在 leaking | §3.4 的「泄露通道封堵矩阵」逐条加条件，一处封堵覆盖多处 |

**隐私优先于零延迟**：解锁多一次网络往返、正文多传输一次，个人博客场景完全可接受（PRD 6.2 体验取舍）。

### 1.2 解锁态载体选型（三方案对比，选定 A）

| 维度 | **A（选定）每篇一个 HttpOnly 会话 Cookie + JWT** | B（否决）前端 sessionStorage + 服务端校验凭据 | C（否决）服务端 session 表 |
| ---- | ---- | ---- | ---- |
| 服务端能否校验 | ✅ 每次请求带 Cookie，服务端签验后才放行正文 | ✅ 需前端每次手动带 header，漏带即失败 | ✅ 但需新表 + session id 管理 |
| 关闭浏览器失效 | ✅ 无 Max-Age 的会话 Cookie 天然满足 | ✅ sessionStorage 关闭标签页失效 | ❌ 需额外 TTL 清理 |
| XSS 下凭据安全 | ✅ HttpOnly 不可读 | ❌ JS 可读凭据 | ✅ 但实现成本高 |
| 新增依赖/表 | ✅ 复用 `jsonwebtoken` + `auth.parseCookies`，零新增 | ✅ 零新增 | ❌ 新表 + 迁移 |
| 前端改动 | ✅ `api.js` 已 `credentials:'same-origin'`，零改动 | ❌ 需改 api.js 或每个调用点 | ✅ 小 |
| 同会话多篇记住 | ✅ Cookie 名带 id，互不覆盖 | ✅ 需自己存 Map | ✅ |
| 凭据含密码/哈希 | ✅ 不含（仅 aid + exp） | ✅ 不含 | ✅ |

**选定 A**。`credentialName(id) = 'ztgd_u_' + id`；Cookie 属性 `HttpOnly; SameSite=Lax; Path=/; Secure(生产)`，**不设 maxAge**。`jwt.sign({aid, typ:'unlock'}, config.jwt.secret, {expiresIn:'12h'})`，验签时同时校验 `typ==='unlock'` 与 `aid===目标文章id`，防止凭据跨篇复用。

**未解锁直达 URL 的行为**（PRD 6.2 + FR-07）：`GET /api/articles/by-path` 返回 `code:0` 的**脱敏 DTO**（保留标题、日期、谜题、 unlocked:false，`contentHtml/contentMd/tocJson/summary/coverUrl` 全为空、`wordCount:0`），前端 `articleDetail.js` 走锁占位分支（锁图标 + 标题 + 谜题 + 「解锁」按钮，**不渲染正文 / 目录 / 评论 / AI 总结**），点解锁复用同一弹窗组件。解锁成功后 `router.navigate(当前路径,{replace:true,pop:true})` 重新取数（已核对 `router.js:93-134`：同路径也会重走 factory/render/mount，`pop:true` 跳过 pushState）。

### 1.3 分层与改动边界

沿用现有站点分层，不引入框架或构建工具：

- **数据层**：`article` 加 3 列 1 索引；迁移/SQL 与故事专题同款 `information_schema` + `PREPARE` 幂等写法。
- **服务层**：
  - `server/services/encryptedService.js`（NEW）：加密字段校验、哈希封装、公开列表 DTO、**凭据签发/验签/读取**、失败限流调用。不反向依赖 `articleService`，避免循环依赖。
  - `server/services/articleService.js`（MOD）：全量门禁 + 加密字段读写 + 后台回填/标记。
  - `archiveService.js` / `aiSummaryService.js`（MOD）：排除加密 / 加解锁门禁。
  - `ratelimit.js`（MOD）：新增 `allowUnlock` / `clearUnlock`（沿用内存 `hit`）。
- **路由层**：`server/routes/encrypted.js`（NEW，挂 `/encrypted`）提供两条公开 API；`articles.js` / `aiSummary.js` / `site.js` 小改；**`admin.js` 不新增路由**（沿用 `POST/PUT/GET /api/admin/articles`，`BACKUP_TABLES` 也无需改——加密字段是 article 的列，不是新表）。
- **前端视图层**：`encryptedTopics.js`（NEW，`/topics/encrypted`）、`unlockModal.js`（NEW，共用弹窗）、`main.js`（MOD，注册路由）、`articleDetail.js`（MOD，锁占位分支）、`editor.js`（MOD，加密字段闭环）。
- **样式层**：`assets/css/components.css` 追加 `.lock-*` / `.unlock-*` / `.encrypted-*`；`admin.css` 预期零改动（复用 `.side-check` / `.side-field` / `.pw-row` 若已存在，否则在 `components.css` 末尾兜底）。
- **明确不改**：`assets/js/components/menu.js`（SPECIAL 数据驱动）、`assets/js/api.js`（已带 Cookie）、`server/middleware/legacy.js`（`/topics` 子路径已支持）、`package.json`（零新增依赖）、`server/routes/admin.js`（无新表/新路由）、`assets/js/views/topics.js`（不加入口卡——PRD FR-09 只要求 SPECIAL 栏，原型第 1 屏面包屑即入口说明）。

### 1.4 失败限流（FR-17 定值）

沿用 `ratelimit.js` 现有 `hit(key, windowMs, limit)` 内存滑动窗口与 `WINDOWS` 习惯：

- `UNLOCK_WINDOW_MS = 15 * 60 * 1000`（15 分钟，介于 `comment` 30 秒与 `view` 30 分钟之间）。
- `UNLOCK_MAX_FAILURES = 5`（同一 IP 哈希 + 同一文章 id）。
- key：`unlock:${ipHash}:${articleId}`，与 `view:${ipHash}:${targetType}:${targetId}` 命名一致。
- 达到阈值 → `errors.rateLimited('密码不对，再试一次')`（code 42901 / HTTP 429，文案与错密码完全一致，FR-10）；前端收到 42901 时 error 态按钮冷却 15 分钟，不新增说明文字。
- 校验通过 → `clearUnlock(ipHash, articleId)`（`unhit` 清计数），正确密码不受此前失败影响。
- **不扩 `visit_record` 的 ENUM**（`kind` 只有 view/like，`target_type` 只有 article/note）；与 `allowComment` / `allowLink` 一样纯内存，服务重启即重置，个人博客可接受。

### 1.5 关键技术点小结

- **零新依赖**：哈希 `bcryptjs`（`auth.js` 已封装）、签验 `jsonwebtoken`（已装）、限流内存 `Map`（现有 `ratelimit.hit`）、Cookie 解析 `auth.parseCookies(req.headers.cookie)`——全部现成。
- **SQL 参数化**：所有动态值走 `?` 绑定；谜题/标题含中文与 emoji，`utf8mb4` 字段直接绑定即可。
- **XSS**：前台标题/谜题一律 `escapeHtml`（`assets/js/dom.js`）；弹窗内文本用 `textContent` 或 `escapeHtml`；文章正文仍走现有 `sanitize-html` 渲染管线。
- **中文编码**：迁移 SQL 文件保存为 UTF-8（无 BOM），heredoc / `<` 重定向均不转码；`utf8mb4 / utf8mb4_0900_ai_ci` 沿用，emoji 谜题无损。
- **注释风格**：新增 JS 仅在反直觉处写一行中文并解释「为什么」（如 `// 为什么不随详情下发 hash：任何公开响应都不能带不可逆凭据以外的内容`）；SQL 迁移保留简短中文注释（与现有 `.sql` 一致）。

---

## 2. 文件清单（相对路径 + MOD/NEW + 改动要点）

### 2.1 新增文件（NEW，6 项）

| 路径 | 作用与要点 |
| ---- | ---- |
| `sql/migrations/2026-12-12-encrypted-special.sql` | 幂等加 3 列 1 索引 + 条件注入 SPECIAL【加密文章】（§9.2） |
| `sql/migrations/2026-12-12-encrypted-special.rollback.sql` | 幂等回滚：删 3 列（连带索引）+ 条件恢复 `specialLinks`（§9.4） |
| `server/services/encryptedService.js` | `normalizeEncryptFields` / `hashPassword` / `verifyPassword` / `listPublished` / `credentialName` / `signUnlock` / `verifyUnlock` / `isUnlocked` |
| `server/routes/encrypted.js` | `GET /api/encrypted/articles`（公开列表）、`POST /api/encrypted/unlock`（校验 + Set-Cookie + 限流） |
| `assets/js/views/encryptedTopics.js` | `/topics/encrypted` 视图：async factory 拉列表、按原型第 1 屏渲染、空态、MotionKit、destroy |
| `assets/js/components/unlockModal.js` | 解锁弹窗：default/error/success 三态、四种关闭、显示隐藏、供专题页与详情页共用 |

### 2.2 修改文件（MOD，14 项）

| 路径 | 改动点（精确到函数/代码块） |
| ---- | ---- |
| `sql/schema.sql` | `article` 表在 `story_book_id` 之后加 `is_encrypted` / `read_password_hash` / `password_puzzle` 三列；在 `idx_story_book` 之后加 `KEY idx_encrypted_pub (is_encrypted, status, published_at)` |
| `sql/seed.sql` | 第 21 行 `specialLinks` 默认值改为「游戏 + 故事 + 加密文章」三条（§9.1） |
| `server/routes/index.js` | 顶部 `const encrypted = require('./encrypted')`；`router.use('/encrypted', encrypted)`（紧邻 `/stories`） |
| `server/services/articleService.js` | ① `list()` where 加 `a.is_encrypted = 0`；② `recent()` 加条件；③ `neighbors()` 两个查询加条件；④ `getByPath()` 增加第 5 参 `req`，`SELECT a.*` 改显式白名单，按解锁态返回脱敏/完整 DTO，新增 `toLockedDetail()`；⑤ `buildRow()` 加密字段规范化 + 加密文章 summary 不派生正文；⑥ `create()`/`update()` INSERT/UPDATE 追加三列；⑦ `adminGet()` 返回 `isEncrypted`/`passwordPuzzle`（不返回 hash）；⑧ `adminList()` 追加 `isEncrypted`；⑨ 导出 `isUnlocked`（或由 encryptedService 提供） |
| `server/routes/articles.js` | `GET /by-path` 传 `req` 给 `getByPath`（其余路由不动） |
| `server/services/archiveService.js` | `build()` 与 `years()` 的 SQL 加 `AND is_encrypted = 0` |
| `server/routes/site.js` | `/config` 中 category 与 tag 的 `COUNT(a.id)` 关联条件加 `AND a.is_encrypted = 0`（FR-02 计数口径）；`recent` 已由 `articleService.recent()` 自动排除 |
| `server/services/aiSummaryService.js` | `getSummary(articleId, unlocked)`：加密文章且未解锁 → `errors.notFound('文章不存在')`（不泄露存在性）；新建/读取均受门禁 |
| `server/routes/aiSummary.js` | `GET /summary/:id` 计算 `unlocked = await articleService.isUnlocked(req, id)` 后传入（或在 service 内统一读 req） |
| `server/ratelimit.js` | 新增 `allowUnlock(ipHash, articleId)` / `clearUnlock(ipHash, articleId)`，复用 `hit` / `unhit` 与 15min/5 次常量 |
| `assets/js/main.js` | 第 25 行附近 import `createEncryptedTopics`；`registerViews()` 内 `router.register('/topics/encrypted', createEncryptedTopics, 'site')` |
| `assets/js/views/articleDetail.js` | `load()` 后若 `a.isEncrypted && !a.unlocked` → `render()` 走 `lockedHtml()` 锁占位分支、`mount()` 装配 `unlockModal` 且不挂载 Toc/Comments/AI/浏览量；`onUnlocked()` 触发 `router.navigate(当前路径,{replace:true,pop:true})`；`destroy()` 清理弹窗 |
| `assets/js/views/admin/editor.js` | `sidePanelHtml()` 在「是否添加入故事」之后加 `#edEncrypt` 勾选框 + `#edEncryptFields`（`#edPw`/`#edPwToggle`/`#edPuzzle` + 唯一提示「加密文章不进入 RSS」）；`mount()` 绑定 `syncEncryptField` 与密码切换；`save()` 校验并带 `isEncrypted`/`readPassword`/`passwordPuzzle`；`persistDraft()`/`pendingDraft()`/`restoreDraft()` 扩展三项（**密码明文不进本地草稿**，只存勾选态与谜题） |
| `assets/js/views/admin/manage.js` | `articlesHtml()` 的文章表格标题单元格（约 87 行）在标题链接旁按 `item.isEncrypted` 追加轻量锁标记（如 `<span class="admin-lock" aria-label="加密文章">🔒</span>`，仅标记、不显示谜题/密码），满足 FR-16；不影响列布局 |

### 2.3 QA 脚本（由 QA 任务 #4 产出，不计入工程师最小集）

`scripts/qa-encrypted-special.js`（NEW）：参照 `scripts/qa-story-topic.js` 的 `section/check` + vm 沙箱 + mock db + Chrome DOM 断言风格，实现 §10 风险矩阵。

### 2.4 明确不改的清单（写进验收约束）

`assets/js/components/menu.js`、`assets/js/api.js`、`assets/js/router.js`、`server/middleware/legacy.js`、`server/routes/rss.js`（经 `list()` 自动排除，可加一行中文注释说明但不改逻辑）、`server/routes/admin.js`、`package.json`、`assets/js/views/topics.js`、`assets/js/components/leftnav.js`（经 `list()` total 自动排除）。

---

## 3. 数据结构与接口设计

### 3.1 数据库新增字段（命名固定）

```sql
ALTER TABLE article
  ADD COLUMN is_encrypted       TINYINT(1)    NOT NULL DEFAULT 0 COMMENT '是否加密文章',
  ADD COLUMN read_password_hash VARCHAR(255)  NULL COMMENT 'bcryptjs 哈希，绝不公开',
  ADD COLUMN password_puzzle    VARCHAR(500)  NOT NULL DEFAULT '' COMMENT '公开密码谜题，utf8mb4',
  ADD KEY idx_encrypted_pub (is_encrypted, status, published_at);
```

| 字段 | 类型 | 约束与理由 |
| ---- | ---- | ---- |
| `is_encrypted` | `TINYINT(1) NOT NULL DEFAULT 0` | 显式布尔，与 `is_story` 独立可共存；旧文章默认 0，行为不变 |
| `read_password_hash` | `VARCHAR(255) NULL` | bcryptjs 输出 60 字符，255 留足算法升级空间；**无任何公开接口读取此列**；NULL = 未设置/未加密 |
| `password_puzzle` | `VARCHAR(500) NOT NULL DEFAULT ''` | 可公开线索；utf8mb4，支持中文/emoji；长度与摘要上限一致 |
| `idx_encrypted_pub` | `(is_encrypted, status, published_at)` | 服务「专题页按发布时间倒序取已发布加密文章」 |

**约定**：字段名固定为 `is_encrypted` / `read_password_hash` / `password_puzzle`；API/DTO 对应 `isEncrypted` / `passwordPuzzle` / `readPassword`（仅入参明文，无出参）。**解密凭据不落库**。

### 3.2 DTO 定义

**EncryptedArticleDto（`GET /api/encrypted/articles` 数组元素，对应原型第 1 屏）**

| 字段 | 类型 | 说明 |
| ---- | ---- | ---- |
| `id` | Number | 文章 id，用于弹窗与解锁接口入参 |
| `title` | String | 标题（原型第 1 屏真实字段，示例三篇仅原型示意，不写死） |
| `publishedAt` | String \| null | ISO 8601 UTC（`db.toIso`），前端 `formatDotDate` 显示为 `2026.11.28` |
| `puzzle` | String | 密码谜题，公开 |
| `url` | String | `slug.publicUrl(url_key)`，解锁后进入正文页 |

**白名单红线**：该 DTO **只含以上 5 个字段**。`summary` / `coverUrl` / `contentMd` / `contentHtml` / `tocJson` / `readPasswordHash` **一律不得出现**。

**ArticleDetailDto 加密分支（`GET /api/articles/by-path`）**

| 字段 | 未解锁 | 已解锁 |
| ---- | ---- | ---- |
| `id` / `title` / `publishedAt` / `puzzle` | ✅ 下发 | ✅ 下发 |
| `isEncrypted` / `unlocked` | `true` / `false` | `true` / `true` |
| `category` | `null`（避免标题泄露线索） | 常规值 |
| `contentMd` / `contentHtml` / `tocJson` / `summary` / `coverUrl` | `''` / `''` / `[]` / `''` / `''` | 常规正文 |
| `wordCount` / `readingMinutes` | `0` / `1`（不泄露正文体量） | 常规值 |
| `viewCount` / `likeCount` / `commentCount` | 常规值（非正文） | 常规值 |
| `allowComment` | `false`（未解锁不挂载评论区） | 常规值 |
| `neighbors` | 已过滤加密文章的上下篇 | 同左 |

### 3.3 API 清单

统一响应 `{code, data, message}`（`code:0` 成功）；错误走 `errors.*`，中文 message。路径前缀 `/api`（`server/app.js:63`）。

| 方法 | 路径 | 鉴权 | 入参 | 成功 data | 错误码 |
| ---- | ---- | ---- | ---- | ---- | ---- |
| GET | `/api/encrypted/articles` | 否 | — | `EncryptedArticleDto[]`（空库返回 `[]`，上限 500） | — |
| POST | `/api/encrypted/unlock` | 否 | `{id:Number, password:String}` | `{id, title, url}`；同时 `Set-Cookie: ztgd_u_<id>=<JWT>`（HttpOnly，无 Max-Age） | 40001 密码不对，再试一次 / 40001 空密码 / 40400 文章不存在 / 42901 密码不对，再试一次（限流，同文案） |
| GET | `/api/articles/by-path` | 否 | `year,month,day,slug`（query） | 常规详情 DTO；加密未解锁时为脱敏 DTO（§3.2） | 40400 文章不存在 |
| GET | `/api/admin/articles/:id` | 是 | — | 常规 + `isEncrypted` + `passwordPuzzle`（**无 hash**） | 40100 / 40400 |
| POST | `/api/admin/articles` | 是 | 常规 + `isEncrypted` + `readPassword` + `passwordPuzzle` | `{id,url,status,wordCount,readingMinutes,toc}`（不变） | 40001 勾加密缺密码/谜题 |
| PUT | `/api/admin/articles/:id` | 是 | 同上全量；`readPassword:''` = 沿用旧 hash | 同上 | 40001 / 40400 |
| GET | `/api/site/config` | 否 | — | `site.specialLinks` 含【加密文章】→ `/topics/encrypted`；category/tag 计数已排除加密 | — |
| GET | `/api/ai/summary/:id` | 否 | — | 常规总结；加密未解锁 → 40400 | 40400（`encryptedService.isUnlocked(req,id)` 门禁，见 §3.6） |

**校验规则（服务端权威，`encryptedService.normalizeEncryptFields`）**

- `isEncrypted` 非 true → 返回 `{isEncrypted:false, hash:null, puzzle:''}`，**清空三列**（取消勾选解绑，PRD FR-02）。
- `isEncrypted === true`：
  - `passwordPuzzle` trim 后 1–500 字，空 → `errors.badRequest('请填写密码谜题')`。
  - 新建（无旧 hash）时 `readPassword` 必填、长度 ≥1 且 ≤200，空 → `errors.badRequest('请填写阅读密码')`；编辑时为空 → 沿用旧 hash（不回显、不重算）。
  - 有明文 → `auth.hashPassword(plain)`（bcryptjs），得到 hash 写库；**明文不写入 row、不写日志、不进响应**。
- 加密与 `isStory` 互不干扰：两处字段在同一 `buildRow()` 内独立处理，可同时为 true（PRD FR-15）。
- 谜题/密码中的控制字符 `\u0000-\u001F` 剥离后再校验，防脏数据。

### 3.4 ★ 三处泄露通道 + 全量封堵矩阵（工程师逐条对照实现）

| # | 泄露通道（代码坐标） | 封堵方案（服务端） | 覆盖的 PRD |
| - | ---- | ---- | ---- |
| L1 | `articleService.getByPath:147` `SELECT a.*` | 改**显式白名单 SELECT**：基础列固定；正文列（`content_md/content_html/toc_json/summary/cover_url`）仅在解锁时下发；`read_password_hash` **永不出现在 SELECT 列表** | FR-04/07/12 |
| L2 | `articleService.buildSummary:276-281` 未填摘要时从正文截 120 字 | 加密文章 `buildRow` 里 `summary` 只用作者手填值（留空则入库空串），**不派生正文**；且未解锁 DTO 中 `summary:''` 双保险 | FR-12 |
| L3 | `articleService.list:96` 搜索含 `a.content_md LIKE ?` | `list()` 的 `where` 首条固定加 `a.is_encrypted = 0`，加密文章不进结果集 → 关键词搜不到正文片段 | FR-08/11 |
| L4 | `list()` 全部常规流 | 同上单条件覆盖：首页、`/articles`、分类页、标签页、`/search`、左栏 `ARTICLES` 计数（`pageSize=1` 的 `total`） | FR-11 |
| L5 | `rss.js:60` 调 `articleService.list({page:1,pageSize:20})` | 经 L3 自动排除；`rss.js` 不改逻辑（可加注释说明「为什么无需改：list 已排除」） | FR-08 |
| L6 | `articleService.recent:125` 最近更新 | SQL 加 `a.is_encrypted = 0`；同时覆盖 `/api/site/config.recent` 与 `/api/articles/recent` | FR-11 |
| L7 | `articleService.neighbors:188/194` 上下篇 | 两条 SQL 各加 `a.is_encrypted = 0`，防止从常规文章导航到加密篇标题/URL | FR-11 |
| L8 | `archiveService.build:16` / `years:56` | 两条 SQL 各加 `is_encrypted = 0`（归档页与年份计数） | FR-11 |
| L9 | `site.js:97-107` 分类/标签计数 | `AND a.status='published'` 之后追加 `AND a.is_encrypted = 0`，右栏 CATEGORY/TAG 不含加密篇 | FR-02 计数口径 |
| L10 | `aiSummaryService.getSummary` 读 `content_md` 并调 LLM | 加 `unlocked` 入参；加密未解锁 → `errors.notFound('文章不存在')`，不暴露存在性 | FR-07/12 |
| L11 | `getByPath` 的 `toc_json`（正文标题派生） | 未解锁 DTO `tocJson: []`；`wordCount:0`/`readingMinutes:1` 不泄露正文体量 | FR-12 |
| L12 | 后台接口回显 | `adminGet`/`adminList` 只回 `isEncrypted`/`passwordPuzzle`；`read_password_hash` **任何响应都不出现**；`readPassword` 仅入参 | FR-04 |

> 验证红线：全仓 grep `read_password_hash` 只允许出现在 ① SQL/DDL ② `articleService` 的 INSERT/UPDATE 与解锁 SELECT ③ `encryptedService.unlock` 的 SELECT。出现在任何 `response.sendOk` / DTO 构造中即为缺陷。

### 3.5 解锁态载体与未解锁直达行为（细则）

- Cookie 名：`ztgd_u_<文章id>`，值：JWT；属性：`HttpOnly; SameSite=Lax; Path=/; Secure(生产)`；**无 Max-Age/Expires**。
- JWT payload：`{aid:<Number>, typ:'unlock', iat, exp}`；验签用 `jsonwebtoken.verify(token, config.jwt.secret)`；`typ !== 'unlock'` 或 `aid !== 目标id` 或已过期 → 视为未解锁。
- `isUnlocked(req, articleId)`：`auth.parseCookies(req.headers.cookie)` → 取 `ztgd_u_<id>` → `verifyUnlock`。未登录访客无 `atblog_token` 也能解锁（公开接口，FR-05）。
- **前端静态资源与初始接口响应中不含正文/密码**：`/api/site/config`、`/api/encrypted/articles`、文章列表接口均不返回正文；正文仅由 `by-path` 在已解锁时返回。
- **会话内重复访问**：同一会话再次打开已解锁文章，Cookie 自动带上，`by-path` 直接返回正文，不重复输入（FR-13）；关闭浏览器后 Cookie 消失，需重新输入。

### 3.6 服务端关键实现约定（伪代码）

```js
// encryptedService.js —— 字段规范化与哈希（为什么明文不进 row：防止随 DTO/日志外泄）
function normalizeEncryptFields(data, oldHash) {
  if (data.isEncrypted !== true) return { isEncrypted: false, hash: null, puzzle: '' };
  const puzzle = String(data.passwordPuzzle || '').replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (!puzzle || puzzle.length > 500) throw errors.badRequest('请填写密码谜题');
  const plain = String(data.readPassword || '').replace(/[\u0000-\u001F\u007F]/g, '');
  if (!plain) {
    if (!oldHash) throw errors.badRequest('请填写阅读密码');
    return { isEncrypted: true, hash: oldHash, puzzle };   // 编辑留空 = 沿用旧哈希
  }
  if (plain.length > 200) throw errors.badRequest('阅读密码不能超过 200 字');
  return { isEncrypted: true, hash: auth.hashPassword(plain), puzzle }; // bcryptjs 10 rounds
}
```

```js
// encryptedService.js —— 凭据（为什么用 JWT 而非明文 id：防伪造；为什么不含密码：凭据泄露也不等于密码泄露）
function credentialName(id) { return `ztgd_u_${Number(id)}`; }
function signUnlock(id) {
  return jwt.sign({ aid: Number(id), typ: 'unlock' }, config.jwt.secret, { expiresIn: '12h' });
}
function verifyUnlock(token, id) {
  if (!token) return false;
  try {
    const p = jwt.verify(token, config.jwt.secret);
    return p && p.typ === 'unlock' && Number(p.aid) === Number(id);
  } catch (err) { return false; }
}
function isUnlocked(req, id) {
  const cookies = auth.parseCookies(req && req.headers ? req.headers.cookie : '');
  return verifyUnlock(cookies[credentialName(id)], id);
}
```

```js
// encryptedService.js —— 公开列表（为什么显式列字段：SELECT a.* 会把 hash 带出来）
async function listPublished() {
  const [rows] = await db.query(
    'SELECT id, title, published_at, password_puzzle, url_key FROM article '
    + "WHERE is_encrypted = 1 AND status = 'published' "
    + 'ORDER BY published_at DESC, id DESC LIMIT 500'
  );
  return rows.map((r) => ({
    id: Number(r.id), title: r.title, publishedAt: db.toIso(r.published_at),
    puzzle: r.password_puzzle || '', url: slug.publicUrl(r.url_key)
  }));
}
```

```js
// articleService.getByPath —— 门禁（为什么要第 5 参 req：解锁态只有请求上下文知道自己）
async function getByPath(year, month, day, articleSlug, req) {
  // ...既有 urlKey 校验保持不变...
  const unlocked = await encryptedService.isUnlocked(req, Number(rows[0].id));
  const isEncrypted = Number(rows[0].is_encrypted) === 1;
  if (isEncrypted && !unlocked) return toLockedDetail(rows[0], adjacent); // 白名单脱敏
  // 未加密 或 已解锁：按现有逻辑返回完整正文
}
```

```js
// ratelimit.js —— 限流（为什么不写 visit_record：ENUM 只有 view/like，扩列要额外迁移）
function allowUnlock(ipHash, articleId) {
  return hit(`unlock:${ipHash}:${articleId}`, 15 * 60 * 1000, 5);
}
function clearUnlock(ipHash, articleId) { unhit(`unlock:${ipHash}:${articleId}`); }
```

### 3.7 类图

完整类图见 `docs/encrypted-special-class-diagram.mermaid`（含 Article、EncryptedArticleDto、ArticleDetailDto、UnlockCredential、EncryptedService、ArticleService、Ratelimit、AuthUtil、各路由与前端视图及关系标注）。

---

## 4. 程序调用流程

完整时序图见 `docs/encrypted-special-sequence-diagram.mermaid`，一张图分三段（`rect` 区块）：

1. **场景一 · 作者发布加密文章**：勾选 `#edEncrypt` → 展开字段 → 填密码/谜题 → `save()` 校验 → `POST/PUT /api/admin/articles` → `buildRow` → `normalizeEncryptFields` → `auth.hashPassword` → 同事务写 `is_encrypted`/`read_password_hash`/`password_puzzle`，与 `is_story` 独立 → 响应**不含 hash**。
2. **场景二 · 访客解锁**：进 `/topics/encrypted` → `GET /api/encrypted/articles`（只拿标题/日期/谜题/url）→ 点行开弹窗 → 输密码 → `POST /api/encrypted/unlock` → 限流检查 → `bcrypt.compare` → 成功签发 JWT 并 `Set-Cookie(HttpOnly, 会话)` → 弹窗切 success 态（原型第 2 屏），解锁条目可点进正文。
3. **场景三 · 未解锁直达 URL**：`GET /api/articles/by-path` → 查到加密文章 → `isUnlocked` 为 false → 返回脱敏 DTO → `articleDetail.js` 走锁占位分支（不渲染正文/目录/评论/AI）→ 点「解锁」复用弹窗 → 成功 → `router.navigate(当前路径,{replace:true,pop:true})` → Cookie 带上 → 拿到正文正常渲染。

---

## 5. 待明确事项与假设（不阻塞工程师）

PRD 第 7 节四项已由主理人拍板（示例文案以原型为准 / 计数不含加密 / 密码留空沿用 / 限流由架构师定），**无阻塞项**。以下为架构默认，按此执行即可：

| # | 假设 | 影响 |
| - | ---- | ---- |
| A1 | `encryptedService` 单向依赖 `auth` / `ratelimit` / `db`，不引入 `articleService`；`articleService` 单向引入 `encryptedService.isUnlocked` | 无循环依赖 |
| A2 | 专题页列表一次全取 `LIMIT 500`（个人博客够用），与 `/api/stories` 惯例一致 | 超出再评估分页 |
| A3 | 密码长度上限 200 字（bcryptjs 对 >72 字节会截断，此处按字符限制并在文档提示博主用短密码） | 防超长输入攻击；可在 UI 不加说明（原型无此文案） |
| A4 | 加密文章取消勾选时 `read_password_hash = NULL`、`password_puzzle = ''`（解绑即弃密），与故事专题「取消勾选解绑但保留书行」不同——密码是凭据，不应残留 | 防"关了还能解"的困惑 |
| A5 | `articleDetail.js` 解锁成功后用 `router.navigate` 同路径重入（已核对 `router.js:93-134` 支持），不做整页刷新 | 保持 SPA 体验 |
| A6 | AI 总结门禁返回 404 而非 403，避免区分「加密存在」与「不存在」 | 不泄露存在性 |
| A7 | 前端加密草稿**不保存密码明文**到 localStorage，只存勾选态与谜题；恢复草稿后密码框为空，编辑时按「留空沿用」处理 | 防明文落在浏览器存储 |
| A8 | `legacy.routeExists` 对加密文章 URL 仍返回 true（只泄露存在性，专题页已公开标题），不改 | 避免过度设计 |

---

# Part B · 任务分解

## 6. 依赖包列表

**无新增生产依赖。** 明确复用：

- `bcryptjs`（已装，`server/auth.js:hashPassword/comparePassword` 封装，rounds=10）——阅读密码哈希与校验
- `jsonwebtoken`（已装，`server/auth.js` 同款）——解锁凭据签发/验签，`expiresIn:'12h'`
- `mysql2`（已装）——3 列 1 索引的参数化 SQL
- `express`（4.18，已装）——`res.cookie` 设置会话 Cookie
- 前端：原生 ES Modules + `assets/js/api.js`（已 `credentials:'same-origin'`）+ `dom.js`/`motion.js`/`timezone.js`，**零新增**

`package.json` **不得变更**（QA 会比对依赖清单）。

## 7. 任务列表（按依赖顺序，5 个任务）

### T01 — 数据与后端基础设施【P0｜无依赖】

**源文件（8）**
- `sql/schema.sql`（MOD：`article` 追加 `is_encrypted` / `read_password_hash` / `password_puzzle` 三列 + `idx_encrypted_pub` 索引）
- `sql/seed.sql`（MOD：第 21 行 `specialLinks` 改为游戏 + 故事 + 加密文章三条）
- `sql/migrations/2026-12-12-encrypted-special.sql`（NEW：幂等 ALTER + 条件 UPDATE）
- `sql/migrations/2026-12-12-encrypted-special.rollback.sql`（NEW：幂等回滚）
- `server/services/encryptedService.js`（NEW：字段规范化、哈希封装、`listPublished`、`credentialName`/`signUnlock`/`verifyUnlock`/`isUnlocked`、`unlock`）
- `server/routes/encrypted.js`（NEW：`GET /articles`、`POST /unlock`）
- `server/routes/index.js`（MOD：`require('./encrypted')` + `router.use('/encrypted', encrypted)`）
- `server/ratelimit.js`（MOD：`allowUnlock` / `clearUnlock` + 15min/5 次常量）

**关键函数/代码块**：`encryptedService.normalizeEncryptFields`、`listPublished` 的显式列 SELECT、`signUnlock/verifyUnlock/isUnlocked`；`encrypted.js` 的 POST 里 `res.cookie(name, token, {httpOnly:true, sameSite:'lax', secure:config.cookie.secure, path:'/'})`（**不设 maxAge**）与 `ipHash.from(req)` 限流调用。

**验收**：§9 迁移连跑两次无错；验证命令返回列 3 行 + 配置 1 行；未登录 `GET /api/encrypted/articles` → `{"code":0,"data":[]}`（空库）；错密码 → 40001「密码不对，再试一次」且无 Set-Cookie；连错 5 次后第 6 次 → 42901 同文案；回滚脚本可连跑两次。

### T02 — 服务端全量门禁 + 后台保存闭环【P0｜依赖 T01】

**源文件（8）**
- `server/services/articleService.js`（MOD：§3.4 L1–L4、L6、L7、L11 全部改动 + §3.3 三字段读写 + `adminGet`/`adminList` 回显 + `toLockedDetail()`）
- `server/routes/articles.js`（MOD：`by-path` 传 `req`）
- `server/services/archiveService.js`（MOD：`build`/`years` 加 `is_encrypted = 0`）
- `server/routes/site.js`（MOD：category/tag 计数加 `a.is_encrypted = 0`）
- `server/services/aiSummaryService.js`（MOD：`getSummary(id, unlocked)` 门禁）
- `server/routes/aiSummary.js`（MOD：`encryptedService.isUnlocked(req,id)` 后传 `unlocked`）
- `assets/js/views/admin/editor.js`（MOD：加密字段 HTML + `syncEncryptField` + 密码切换 + `save()` 校验/payload + 草稿三项 + 回填；**草稿不存密码明文**）
- `assets/js/views/admin/manage.js`（MOD：`articlesHtml()` 按 `item.isEncrypted` 在标题旁加轻量锁标记，FR-16）

**关键函数/代码块**：`list()` 的 `where.push('a.is_encrypted = 0')`；`getByPath` 白名单 SELECT + `toLockedDetail()`；`buildRow` 的加密 summary 不派生 + `normalizeEncryptFields` 调用；`create/update` 的 INSERT/UPDATE 追加三列；编辑器 `save()` 中「新建加密且密码/谜题为空 → toast「请填写阅读密码」/「请填写密码谜题」+ focus，不发请求」；`manage.js` 标题旁锁标记。

**验收**：§3.4 的 L1–L12 逐条通过；未加密文章行为零回归；勾选加密 + 入故事可同时保存；编辑留空密码后旧密码仍可解锁；取消勾选后三列清空；后台列表标题旁有轻量加密标记（FR-16）。

### T03 — 前台专题页 + 解锁弹窗 + 详情页门禁【P0｜依赖 T01】

**源文件（4）**
- `assets/js/views/encryptedTopics.js`（NEW：async factory 拉 `/api/encrypted/articles`；按原型第 1 屏渲染 `.crumb`/`.page-title`（中文+ENCRYPTED）/`.page-sub`「上锁的手记」/列表行（锁图标 + `.lock-date` + `.lock-title` + `<em>PUZZLE</em>` 谜题 + `.lock-hint`「解锁」）/`.list-tail`「— 共 N 篇 · 按发布时间倒序 —」；空态；MotionKit `observeList`；`destroy` 清理）
- `assets/js/components/unlockModal.js`（NEW：三态卡片 `role="dialog"`，文案逐字对齐原型第 2 屏：眉标「UNLOCK · 输入密码阅读」/标题「解锁文章」/「文章：<标题> · <日期>」/「谜题」/密码框 type=password + 「显示/隐藏」/错误「密码不对，再试一次」/「稍后再说」/「解锁阅读」/成功「已解锁」+ 解锁条目 + 「已解锁」标记；`×`/「稍后再说」/遮罩/ESC 四种关闭；提交调 `POST /api/encrypted/unlock`，成功回调后 success 态）
- `assets/js/main.js`（MOD：import + `router.register('/topics/encrypted', createEncryptedTopics, 'site')`）
- `assets/js/views/articleDetail.js`（MOD：`lockedHtml()` 分支 + `unlockModal` 装配 + `onUnlocked` 同路径重入 + `destroy` 清理）

**验收**：SPECIAL【加密文章】→ `/topics/encrypted`；直接访问/刷新返回 200（已核对 `legacy.js:66-78`）；列表文案/顺序与原型一致；弹窗三态与四种关闭可用；密码框不预填原型演示值 `sanlou`；未解锁直达文章 URL 只见锁占位，抓包响应无正文/摘要/哈希；解锁后同会话重复访问不重复输入。

### T04 — 样式与视觉对齐【P1｜依赖 T03】

**源文件（3）**
- `assets/css/components.css`（MOD：追加 `.encrypted-view` / `.lock-item` / `.lock-ico`（伪元素画锁梁，不用图标库）/ `.lock-date` / `.lock-main` / `.lock-title` / `.lock-puzzle` / `.lock-hint` / `.list-tail` / `.unlock-*` 三态 / `.encrypted-locked` 详情页锁占位 / 窄屏 `@media` / `prefers-reduced-motion` 守卫）
- `assets/css/admin.css`（可选 MOD：仅当 `#edEncryptFields` 与 `.pw-row` 间距异常时末尾兜底 `[hidden]{display:none}` 与加密小标记样式）
- `docs/encrypted-special-design.md` + 两份 mermaid（对照复核：文案逐字一致、无新增界面说明文字、纸纹/配色/动效沿用 DESIGN_SPEC）

**验收**：与原型四屏视觉一致；无外部字体/图片请求；中文谜题含 emoji 显示正常；后台加密区仅「加密文章不进入 RSS」一处提示；全中文 UI。

### T05 — QA 脚本、迁移复核与风险验证【P1｜依赖 T02、T03、T04】

**源文件（4）**
- `scripts/qa-encrypted-special.js`（NEW：参照 `qa-story-topic.js`，静态断言 + mock db 动态单测 + Chrome DOM 断言 + 变异检测）
- `docs/encrypted-special-design.md`（对照 §9/§10 复核命令与矩阵）
- `sql/migrations/2026-12-12-encrypted-special.sql` / `.rollback.sql`（复核幂等与自定义值保护）
- 运行 `SKIP_DB_CHECK=1 npm run verify` 与既有 QA 回归

**验收**：§10 全部 R 项 PASS；`FAIL=0`；`package.json` 未变；菜单自定义值不被覆盖；无生产代码外的改动。

### 7.1 任务依赖图（Mermaid）

```mermaid
graph TD
    T01["T01 数据与后端基础设施<br/>schema/seed/正反迁移 + encryptedService + 公开路由 + ratelimit"] --> T02["T02 服务端门禁 + 后台闭环<br/>articleService + articles + archive + site + aiSummary + editor.js"]
    T01 --> T03["T03 前台专题页 + 解锁弹窗 + 详情页门禁<br/>encryptedTopics + unlockModal + main.js + articleDetail"]
    T03 --> T04["T04 样式与视觉对齐<br/>components.css + admin.css + 文档复核"]
    T02 --> T05["T05 QA 脚本与风险验证<br/>qa-encrypted-special.js + 命令复核 + npm run verify"]
    T04 --> T05
```

> T02 与 T03 可并行；T04 依赖 T03；T05 收尾。团队任务 #3（工程师实现）≈ T01+T02+T03+T04，任务 #4（QA）≈ T05。

---

## 8. 共享知识 / 跨文件约定（工程师必读）

1. **字段命名**：DB snake_case `is_encrypted` / `read_password_hash` / `password_puzzle`；API/DTO camelCase `isEncrypted` / `passwordPuzzle`；明文入参 `readPassword`（**无对应出参**）。映射只在 `articleService` / `encryptedService` 两处。
2. **API 响应形状**：统一 `{code, data, message}`；`code:0` 成功；错误用 `errors.*`（40001/40400/42901），中文 message。失败文案**固定「密码不对，再试一次」**，错密码/空密码/限流三者一致（FR-10）。
3. **SPECIAL 数据驱动**：`menu.js` 零改动；只改 `seed.sql` 默认值 + 迁移条件 UPDATE；**条件 UPDATE 的 `value IN` 列表不得包含新三条默认值**（否则不幂等），且不得匹配博主自定义值。
4. **utf8mb4**：所有中文/emoji 谜题与标题走 `utf8mb4`；迁移文件 UTF-8 无 BOM；Docker heredoc/重定向不转码。
5. **注释风格**：新增 JS 注释用中文并解释「为什么」，只写在反直觉处；SQL 迁移保留简短中文注释。
6. **哈希红线**：`read_password_hash` 只能出现在 DDL、`articleService` 的写库、解锁校验 SELECT 三处；任何 DTO/响应/日志出现即缺陷。明文密码只在内存中存在一瞬，不进草稿、不进 localStorage、不进日志。
7. **Cookie 约定**：名 `ztgd_u_<id>`；HttpOnly + SameSite=Lax + Path=/ + 生产 Secure；**无 Max-Age/Expires**；JWT `{aid,typ:'unlock'}` 12h 兜底；同源 fetch 自动携带（`api.js` 已配）。
8. **门禁判定顺序**：先 `isUnlocked`，后决定是否 SELECT/下发正文列；未解锁时 `toLockedDetail()` 只组白名单字段。
9. **计数口径**：常规文章总数/分类数/标签数**不含**加密文章；仅 `/topics/encrypted` 统计自身篇数（列表尾「— 共 N 篇 · 按发布时间倒序 —」的 N 来自数组长度）。
10. **原型文案红线**：不得预填 `sanlou`；不得新增解释性文字；加密区唯一提示是「加密文章不进入 RSS」；弹窗/列表/后台文案逐字复制原型。示例三篇（第三层抽屉 / 夜航船的第七封信 / 锡盒里的梅雨季）仅原型示意，**真实数据来自数据库字段，不得写死在代码里**。
11. **路由注册**：`main.js` 的 `router.register('/topics/encrypted', createEncryptedTopics, 'site')`，与 story/game 同级；`legacy.js` 无需改。
12. **销毁清理**：所有视图/弹窗 `destroy()` 解绑 `click`/`keydown`、断开 MotionKit observe、清空引用，避免 SPA 切换后内存泄漏。

---

## 9. 迁移与回滚 SQL（可直接复制执行）

连接参数：容器 `mysql_fr4z-mysql_FR4Z-1`，库 `ztgd_atelier_blog`，账号 `ztgd_atelier_blog` / `Ztgd1999684`。标准连接：

```bash
docker exec -it mysql_fr4z-mysql_FR4Z-1 mysql -u ztgd_atelier_blog -p'Ztgd1999684' ztgd_atelier_blog
```

### 9.0 迁移前备份（强烈建议，可复制）

```bash
docker exec mysql_fr4z-mysql_FR4Z-1 sh -c "mysqldump --no-tablespaces -u ztgd_atelier_blog -p'Ztgd1999684' ztgd_atelier_blog article > /tmp/article_backup.sql"
docker exec mysql_fr4z-mysql_FR4Z-1 sh -c "mysqldump --no-tablespaces -u ztgd_atelier_blog -p'Ztgd1999684' ztgd_atelier_blog config > /tmp/config_backup.sql"
```

### 9.1 seed.sql 目标值（第 21 行）

```sql
('specialLinks',    '[{"name":"游戏","url":"/topics/game"},{"name":"故事","url":"/topics/story"},{"name":"加密文章","url":"/topics/encrypted"}]', 'json'),
```

### 9.2 正向迁移文件 `sql/migrations/2026-12-12-encrypted-special.sql`

```sql
-- 加密文章专题：article 加 3 列 1 索引 + 条件注入 SPECIAL【加密文章】；重复执行安全。
-- 回滚见 sql/migrations/2026-12-12-encrypted-special.rollback.sql

-- 1) 三列 + 索引：列不存在才加（MySQL 8.4 无 ADD COLUMN IF EXISTS，故用 information_schema + PREPARE）
SET @has_col := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'article' AND COLUMN_NAME = 'is_encrypted'
);
SET @ddl := IF(
  @has_col = 0,
  'ALTER TABLE article ADD COLUMN is_encrypted TINYINT(1) NOT NULL DEFAULT 0 COMMENT ''是否加密文章'' AFTER story_book_id, ADD COLUMN read_password_hash VARCHAR(255) NULL COMMENT ''bcryptjs 哈希，绝不公开'' AFTER is_encrypted, ADD COLUMN password_puzzle VARCHAR(500) NOT NULL DEFAULT '''' COMMENT ''公开密码谜题，utf8mb4'' AFTER read_password_hash, ADD KEY idx_encrypted_pub (is_encrypted, status, published_at)',
  'SELECT 1'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 2) 默认 SPECIAL【加密文章】：仅在空值/旧默认值时注入，绝不覆盖博主自定义值；重复执行幂等
UPDATE config
SET value = '[{"name":"游戏","url":"/topics/game"},{"name":"故事","url":"/topics/story"},{"name":"加密文章","url":"/topics/encrypted"}]'
WHERE cfg_key = 'specialLinks'
  AND value IN ('[]', '', 'null',
    '[{"name":"游戏","url":"/topics/game"}]',
    '[{"name":"游戏","url":"/topics/game"},{"name":"故事","url":"/topics/story"}]');
```

> 中文谜题/注释在 `utf8mb4` 连接下无损写入；heredoc 与 `<` 重定向均为字节透传，不转码。

### 9.3 可复制执行命令

**A. 文件方式（推荐；迁移文件已随交付包上传，在项目根目录执行）**

```bash
docker exec -i mysql_fr4z-mysql_FR4Z-1 mysql -uztgd_atelier_blog -pZtgd1999684 ztgd_atelier_blog < sql/migrations/2026-12-12-encrypted-special.sql
```

**B. 自包含 heredoc（Git Bash / WSL 可整段粘贴，无需文件）**

```bash
docker exec -i mysql_fr4z-mysql_FR4Z-1 mysql -uztgd_atelier_blog -pZtgd1999684 ztgd_atelier_blog <<'SQL'
SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'article' AND COLUMN_NAME = 'is_encrypted');
SET @ddl := IF(@has_col = 0, 'ALTER TABLE article ADD COLUMN is_encrypted TINYINT(1) NOT NULL DEFAULT 0 COMMENT ''是否加密文章'' AFTER story_book_id, ADD COLUMN read_password_hash VARCHAR(255) NULL COMMENT ''bcryptjs 哈希，绝不公开'' AFTER is_encrypted, ADD COLUMN password_puzzle VARCHAR(500) NOT NULL DEFAULT '''' COMMENT ''公开密码谜题，utf8mb4'' AFTER read_password_hash, ADD KEY idx_encrypted_pub (is_encrypted, status, published_at)', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;
UPDATE config SET value = '[{"name":"游戏","url":"/topics/game"},{"name":"故事","url":"/topics/story"},{"name":"加密文章","url":"/topics/encrypted"}]' WHERE cfg_key = 'specialLinks' AND value IN ('[]', '', 'null', '[{"name":"游戏","url":"/topics/game"}]', '[{"name":"游戏","url":"/topics/game"},{"name":"故事","url":"/topics/story"}]');
SQL
```

**C. 验证（应返回列 3 行、配置 1 行）**

```bash
docker exec mysql_fr4z-mysql_FR4Z-1 mysql -uztgd_atelier_blog -pZtgd1999684 ztgd_atelier_blog -e "SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='article' AND COLUMN_NAME IN ('is_encrypted','read_password_hash','password_puzzle'); SELECT cfg_key,value FROM config WHERE cfg_key='specialLinks';"
```

**D. 中文谜题写入自检（写入含 emoji 的测试值后回显，验证不乱码）**

```bash
docker exec mysql_fr4z-mysql_FR4Z-1 mysql -uztgd_atelier_blog -pZtgd1999684 ztgd_atelier_blog -e "SET NAMES utf8mb4; SELECT '炉火熄灭时，谁把钥匙放在第三层抽屉？🔒' AS puzzle_check;"
```

### 9.4 回滚文件 `sql/migrations/2026-12-12-encrypted-special.rollback.sql`

```sql
-- 加密文章回滚：删 3 列（连带索引）、恢复默认 SPECIAL（仅当值恰为本次注入的新默认值）。重复执行安全。
-- 警告：执行前先停 Node 服务；删列会丢弃所有加密文章的密码与谜题，不可撤销。

SET @has_col := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'article' AND COLUMN_NAME = 'is_encrypted'
);
SET @ddl := IF(
  @has_col = 1,
  'ALTER TABLE article DROP COLUMN is_encrypted, DROP COLUMN read_password_hash, DROP COLUMN password_puzzle',
  'SELECT 1'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

UPDATE config
SET value = '[{"name":"游戏","url":"/topics/game"},{"name":"故事","url":"/topics/story"}]'
WHERE cfg_key = 'specialLinks'
  AND value = '[{"name":"游戏","url":"/topics/game"},{"name":"故事","url":"/topics/story"},{"name":"加密文章","url":"/topics/encrypted"}]';
```

**E. 回滚命令（文件方式；执行前先停 Node 服务）**

```bash
docker exec -i mysql_fr4z-mysql_FR4Z-1 mysql -uztgd_atelier_blog -pZtgd1999684 ztgd_atelier_blog < sql/migrations/2026-12-12-encrypted-special.rollback.sql
```

### 9.5 幂等性说明

- 列用 `information_schema.COLUMNS` 探测 + `IF` 分支；第二次执行走 `SELECT 1` → 无错。
- `specialLinks` 条件 UPDATE 的 `IN` 列表含「旧默认值两条 / 单条 / 三种空值」，**不含新三条默认值**；第二次执行不匹配 → 无副作用。博主自定义值不在列表 → 不覆盖。这是故事专题「条件 UPDATE 幂等覆盖保护」惯例的严格延续。
- 迁移只做加法与一次条件 UPDATE，不改既有文章数据；旧文章 `is_encrypted=0`、hash/puzzle 为空，行为完全不变。
- 回滚同理幂等：列不存在走 `SELECT 1`；配置仅在恰为本次注入值时恢复两条，自定义值不动。
- 命令行明文密码会触发 MySQL「Using a password on the command line interface can be insecure」告警，属正常；如需规避改 `-p` 交互。Windows CMD 不支持 heredoc，用 A/E 文件方式。回滚前先停服务，避免 `ER_NO_SUCH_TABLE`/未知列被 `errors.js` 转成 50000。

---

## 10. 风险与验证清单（R1–R20）

| 编号 | 风险点 | 验证步骤 | 预期结果 |
| ---- | ---- | ---- | ---- |
| R1 | 未解锁抓包拿正文（最高优先） | 未解锁 `GET /api/articles/by-path?...` 看响应体 | `contentMd/contentHtml/tocJson/summary/coverUrl` 全空；无 `readPasswordHash` 字段；`unlocked:false` |
| R2 | 哈希随详情泄露（最高优先） | grep `read_password_hash` 出现位置；检查所有 `sendOk` 的 DTO | 只在 DDL/写库/解锁 SELECT 出现；响应体无此键 |
| R3 | 列表接口泄露正文派生内容 | `GET /api/encrypted/articles` 看 data 元素键 | 仅 `id/title/publishedAt/puzzle/url` 五键 |
| R4 | `content_md LIKE` 搜索泄露 | 发布加密文章后 `/api/search?q=<正文独有词>` | 加密文章不出现在 articles；hitCount 不含它 |
| R5 | RSS 出现加密条目（最高优先） | 发布一篇**最新**加密文章后 `GET /rss.xml` | 无该标题/链接；条目数不含它 |
| R6 | 最近更新泄露 | `/api/site/config.recent` 与 `/api/articles/recent` | 均无加密文章标题/链接 |
| R7 | 上下篇导航泄露 | 从常规文章 `GET /api/articles/:id/neighbors` | prev/next 不含加密文章 |
| R8 | 归档泄露 | `/api/archive` 与 `/years` | 无加密文章标题/URL/年份计数 |
| R9 | 分类/标签计数口径 | 发布加密文章后看右栏 CATEGORY 与 `/api/site/config.categories[].count` | 计数不含加密篇；专题页只统计自身 N 篇 |
| R10 | AI 总结旁路泄露 | 未解锁直接 `GET /api/ai/summary/<加密id>` | 40400「文章不存在」，无总结内容 |
| R11 | 迁移不幂等/不覆盖自定义 | §9.3 A 连跑两次；先改 `specialLinks` 为自定义值再跑 | 无错；列 3 行、配置 1 行；自定义值原样保留；连跑第二次不改变 |
| R12 | 回滚不幂等 | §9.4 连跑两次再跑 A 恢复 | 无错；列消失、配置回两条；A 可重新应用 |
| R13 | 中文/emoji 乱码 | 谜题填「梅雨☔谁来取？」保存后重开与列表回显 | 无损显示；数据库 `HEX()` 与源串 UTF-8 字节一致 |
| R14 | 明文密码落库/落日志 | 设独特密码后 grep 数据库导出与服务端日志 | 搜不到明文；只有 bcrypt hash |
| R15 | 编辑留空沿用旧密码 | 新建加密→编辑时密码留空保存→用旧密码解锁 | 仍可解锁；hash 未变 |
| R16 | 取消勾选解绑 | 编辑加密文章取消勾选保存 | `is_encrypted=0`、hash/puzzle 清空；常规列表/RSS 重新出现 |
| R17 | 加密与入故事共存 | 同篇同时勾选两项保存 | `is_encrypted=1 AND is_story=1`；两个专题都可见（故事章节走常规 URL） |
| R18 | 限流生效且文案一致 | 连错 5 次后第 6 次（含正确密码） | 42901，message 与错密码同为「密码不对，再试一次」；15 分钟后恢复；成功后计数清零 |
| R19 | 弹窗三态/四关闭/不预填 | 打开弹窗走 default→error→success；`×`/「稍后再说」/遮罩/ESC | 文案逐字对齐原型；密码框 value 为空；四种关闭均生效；错误态不跳转 |
| R20 | 会话内重复访问与跨会话失效 | 解锁后同会话重开文章；关闭浏览器再开 | 前者直接可读；后者需重新输入；Cookie 无 Max-Age、HttpOnly |

**额外回归**：未加密文章全流程（列表/详情/搜索/RSS/归档/上下篇）零变化；`SPECIAL` 菜单【加密文章】→ `/topics/encrypted` 且直接刷新 200；`package.json` 未变；`SKIP_DB_CHECK=1 npm run verify` 的 `FAIL=0`；新增 JS 注释为中文且解释「为什么」。

---

## 11. 交付与部署注意

1. **零构建**：CommonJS 服务端 + 原生 ES Modules 前端由宝塔手动上传，无 Vite/webpack、无 pm2 变更。
2. **部署顺序**：上传文件 → §9.0 备份 → §9.3 A 迁移 → 验证命令 → 按站点习惯重启 Node。**回滚先停服务再执行 §9.4**。
3. **zip 保留目录结构**：从项目根目录打包，条目必须是 `server/...`、`assets/...`、`sql/...`、`docs/...` 相对路径，不得扁平化。
4. **文档即验收依据**：本文件 §3.4 封堵矩阵、§9 SQL/命令、§10 风险矩阵与 PRD §3 验收标准共同构成验收依据。
