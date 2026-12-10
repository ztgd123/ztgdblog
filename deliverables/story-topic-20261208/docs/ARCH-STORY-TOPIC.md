# 故事专题系统架构设计（ARCH-STORY-TOPIC）

| 项目 | 内容 |
| ---- | ---- |
| 文档语言 | 简体中文（全站仅中文，不做多语言） |
| 上游输入 | `docs/PRD-story-topic.md`（唯一需求真相源，已定稿）；主理人任务 #2 简报作为补充约束 |
| 技术栈 | Node.js 16.9 CommonJS + Express 4.18 + MySQL 8.4 / mysql2 3.11 + 原生 ESM 前端 SPA（无构建、宝塔手动上传、无 pm2） |
| 硬约束 | 零新增 npm 生产依赖；新增 JS 无注释；SQL 变更必须给出可复制 Docker MySQL 命令；交付 zip 保留完整目录结构（不得扁平化） |
| 架构师 | Bob（架构师） |
| 状态 | 定稿，可直接进入实现（团队任务 #3 / #4） |

---

## 0. 结论摘要（先看这里）

1. **数据模型按 PRD 4.2 落地**：新建 `story_book`（`name` 展示名 + `normalized_name` 二进制去重键），`article` 新增 `is_story` 与 `story_book_id` 两列。理由见 §1.1：书籍是有独立身份的实体，字符串方案无法保证「同名合书、异名建书」的去重语义。
2. **绝不能复用现有 `book` 表**：`book` 是阅读记录（finish_date / douban_url / 本年最爱），与「自己写的小说」是两个概念，新表必须叫 `story_book`。
3. **书名规范化以服务端 `storyService.normalizeStoryName()` 为唯一权威**：去控制字符 → NFC → 全角空格转半角并折叠空白 → trim → 100 字上限 → 仅 ASCII 大写转小写作去重键；全角/半角字母数字不互转（`ＡＢＣ` ≠ `ABC`）。前端只做即时提示，最终以服务端为准。
4. **建书与写文章在同一事务**：`articleService.create/update` 的 `db.withTransaction` 内先按 `normalized_name` 查/插书籍，再写入 `is_story` + `story_book_id`，无孤儿书籍、无脏归属。
5. **前台只新增一个路由 `/topics/story`**，公开接口 `GET /api/stories`；章节复用现有文章详情页 URL。`server/middleware/legacy.js` 的 `STATIC_PREFIXES` 已含 `/topics` 且支持子路径，直接访问/刷新无需改动（已核对 legacy.js:66–78）。
6. **编辑器字段**：勾选框【是否添加入故事】+ 条件显示的【属于】输入框；取消勾选保留文本但保存时忽略；**本地草稿 localStorage 必须扩展这两项（PRD 标 P0，不能漏）**。
7. **SQL 变更给出可复制 Docker MySQL 命令**（容器 `mysql_fr4z-mysql_FR4Z-1`，库 `ztgd_atelier_blog`，账号 `ztgd_atelier_blog` / `Ztgd1999684`），含正向、验证、回滚三种方式，见 §2.7。
8. **任务分解 4 个**（上限 5）：T01 数据与后端基础、T02 编辑器闭环、T03 前台专题页、T04 样式与集成。本项目无构建配置与依赖声明变更，故 T01 以「数据层 + 公开路由」承担基础设施角色。
9. **最小变更文件清单共 14 项**（新增 5 / 修改 9），详见 §3；PRD 的 P1 项（datalist、后台「故事」标记）单列于 §9，不影响 P0 规模。

---

# Part A · 系统设计

## 1. 实现方案（Implementation Approach）

### 1.1 【核心决策】数据表设计：为什么选 `story_book` + `article` 两列

PRD 4.2 允许「等价方案」，并明确兜底可用纯文本列，但必须保证 4.3 去重语义与 4.6 复用语义完全一致。逐方案评估：

| 维度 | 方案 A（选定）：`story_book` 表 + `article.is_story` / `story_book_id` | 方案 B（否决）：article 直接存 `story_book` 文本列 |
| ---- | ---- | ---- |
| 「规范化书名相同 = 同一本书」 | `normalized_name` 二进制 `UNIQUE` 直接承载，查/插即答 | 只能 `SELECT DISTINCT story_book` 后应用侧规范化分组；无索引、中文+大小写归一易错 |
| 展示名保留首次写法 | `name` 与 `normalized_name` 分离，复用时不覆盖 `name`，天然满足 PRD 4.3-9 | 每个文章各存一份写法，复用时无法保证「不修改首次写法」 |
| 「新建书籍」实体语义 | `INSERT story_book` 拿 id；书可以存在但暂无已发布文章 | 书完全寄生在文章上，无独立身份；草稿全删后书「消失」 |
| 与项目惯例一致 | 与 `category` / `tag` + `ensureTag()`（articleService.js:310–333）同构，工程师零学习成本 | 项目无先例，引入新范式 |
| 前台按书聚合排序 | `WHERE story_book_id IN (...)` 走 `idx_story_book`，一次查询分组 | 字符串分组 + 应用侧排序，数据量大时性能差 |
| 未来扩展（简介/封面/排序） | 给 `story_book` 加列即可，不动 article | 只能继续往 article 塞字段，冗余扩散 |
| 迁移与回滚 | 一张新表 + 两列 + 一个索引，均可条件化幂等 | 一列，更简单，但失去实体能力 |

**结论：选方案 A，严格按 PRD 4.2 的字段表落地。**

**为什么需要 `is_story` 与 `story_book_id` 两列而不是一列**：PRD 4.7 要求取消勾选时解绑但**保留书籍行**；显式布尔列让「勾选状态」与「归属 id」各自可查、可回填，避免用 `story_book_id IS NOT NULL` 反推勾选状态（编辑回填、后台标记都会因此失真）。

**章节顺序**：不新增 `chapter_no` / `sort_order`。组内按 `published_at ASC, id ASC`（首章在前）；书籍块按「该书下最新已发布章节 `published_at` 倒序，并列按 `story_book.id` 升序」（PRD 4.11）。

### 1.2 分层与架构模式

沿用现有站点分层，不引入任何框架或构建工具：

- **数据层**：新表 `story_book`；`article` 加 `is_story` / `story_book_id` + 索引。
- **服务层**：
  - `server/services/storyService.js` 承担两项职责：① 导出**权威** `normalizeStoryName()`（PRD 4.3）；② 公开读取 `listBooks()` 按书聚合已发布章节并排序。
  - `server/services/articleService.js` 扩展：`FROM` 追加 `LEFT JOIN story_book sb`；`buildRow()` 只做规范化（不查库）；`create/update` 在既有 `withTransaction` 内解析/新建书籍并写入两列；`adminGet()` 回传 `isStory` / `storyBook`。
- **路由层**：
  - 公开：`server/routes/stories.js` → `GET /api/stories`（无鉴权），挂到 `server/routes/index.js` 的 `/stories`（与 `/games`、`/books` 同级）。
  - 后台：**不新增 CRUD 路由**，沿用 `POST/PUT /api/admin/articles`；`server/routes/admin.js` 仅在 `BACKUP_TABLES`（第 763 行）追加 `'story_book'`。
- **前端视图层**：
  - 前台 `assets/js/views/storyTopics.js`（新，`/topics/story`）；`assets/js/views/topics.js` 加【故事】卡；`assets/js/main.js` import + register。
  - 后台 `assets/js/views/admin/editor.js`：「发布设置」块内加勾选框 + 条件显示的【属于】输入框（PRD 4.4 的 id 命名），`save()` 带字段，`persistDraft()` / `restoreDraft()` 扩展两项。
  - 全屏菜单 `assets/js/components/menu.js` **零改动**——SPECIAL 列由 `config.specialLinks` 驱动（menu.js:52, 68–70），只改数据（seed + 迁移注入）。
- **样式层**：`assets/css/components.css` 追加 `.story-*` 前台样式；`assets/css/admin.css` 预期零改动（复用 `.side-check` / `.side-field`）。

### 1.3 关键技术点小结

- **零新依赖**：按 `normalized_name` 查/插用 mysql2 原生参数化 SQL；`ER_DUP_ENTRY` 兜底用语句级回滚后同事务重查（InnoDB 对唯一键冲突只回滚该语句）；前端入场沿用 `MotionKit.observeList`。
- **二进制去重键**：`normalized_name VARCHAR(100) COLLATE utf8mb4_0900_bin UNIQUE`——匹配完全由应用的 `normalizeStoryName()` 控制，不受表默认 `utf8mb4_0900_ai_ci` 的大小写/重音折叠影响。
- **同一事务**：书籍查询/插入与文章写入共用 `conn`，杜绝「文章写了书没建」或「建了书文章没写」。
- **草稿隔离**：公开接口只 `WHERE a.status = 'published'`，且过滤零已发布章节的空书（PRD 4.9）。
- **取消勾选必须清空归属**：`is_story = 0`、`story_book_id = NULL`，但书籍行保留（PRD 4.7）；已列入 QA R7。
- **错误约定**：勾选但书名为空 → `errors.badRequest('勾选了【是否添加入故事】请填写属于哪本书')`；超 100 字 → `errors.badRequest('书名不能超过 100 字')`（均 code 40001）。

---

## 2. 数据库设计

### 2.1 新表 `story_book` DDL（对应 PRD 4.2）

```sql
CREATE TABLE IF NOT EXISTS story_book (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name            VARCHAR(100)  NOT NULL COMMENT '展示书名：首次保存时的清洗后写法，不转小写、复用时不覆盖',
  normalized_name VARCHAR(100)  NOT NULL COLLATE utf8mb4_0900_bin COMMENT '去重键：仅 ASCII 大写转小写后的值',
  created_at      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT 'UTC',
  updated_at      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_normalized_name (normalized_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
```

**字段约束说明**
- `name` / `normalized_name` 均 100 字符，与服务端 100 字上限一致；`VARCHAR` 在 utf8mb4 下按字符计长，中文书名安全。
- `normalized_name` 显式 `COLLATE utf8mb4_0900_bin`：**唯一键的相等判断完全由规范化函数决定**，表默认 `ai_ci` 不会把 `ＡＢＣ` 与 `ABC` 误合并（PRD 4.3-8 要求）。
- **不设** `slug` / `description` / `cover_url` / `sort_order`：本期无独立书籍页与管理后台（PRD 4.11「不做」、P2 才扩展）。
- `created_at/updated_at` 由数据库默认值填充（PRD 4.6-4）。

### 2.2 `article` 新增两列

```sql
ALTER TABLE article
  ADD COLUMN is_story      TINYINT(1) NOT NULL DEFAULT 0 AFTER allow_comment,
  ADD COLUMN story_book_id BIGINT UNSIGNED NULL AFTER is_story,
  ADD KEY idx_story_book (story_book_id, status, published_at);
```

- `is_story`：勾选状态，`0/1`，默认 0，对旧文章无损。
- `story_book_id`：归属书籍 id，`NULL` 表示未归属。**不加物理外键**：与 `category_id` 的处理保持一致（admin.js:311 用 `UPDATE ... SET category_id = NULL`），删除文章/解绑不触发级联（PRD 4.7）。
- 索引 `idx_story_book(story_book_id, status, published_at)` 服务「按书取已发布章节并排序」。

### 2.3 `sql/schema.sql` 同步位置

1. 第 1 节 `article` 表：在 `allow_comment TINYINT(1) NOT NULL DEFAULT 1,` 之后插入 `is_story TINYINT(1) NOT NULL DEFAULT 0 COMMENT '是否加入故事',` 与 `story_book_id BIGINT UNSIGNED NULL COMMENT '所属故事书籍 id',`；在 `KEY idx_cat_pub (...)` 之后插入 `KEY idx_story_book (story_book_id, status, published_at),`。
2. 在 `-- 7. 游戏记录` 之前（`friend_post` 之后）插入 §2.1 的 `story_book` DDL，注释写 `-- 7. 故事书籍（自己写的小说；内部实体，无独立后台）`，后续节号顺延。
3. 文件头注释当前写「11 张物理表」，实际已有 14 个 `CREATE TABLE`（历史计数漂移）。本次改为 **15 张物理表**。`USE ztgd_atelier_blog;` / `utf8mb4_0900_ai_ci` / UTC 约定不变。

### 2.4 `sql/seed.sql` 同步位置

第 21 行改为（PRD 4.1）：

```sql
('specialLinks',    '[{"name":"游戏","url":"/topics/game"},{"name":"故事","url":"/topics/story"}]', 'json'),
```

`INSERT IGNORE` 保证新装站点菜单直接出现【故事】；已装站点靠 §2.5 迁移补注入，且**绝不覆盖博主自定义值**。`menu.js` 不改。

### 2.5 迁移脚本（幂等）路径与完整内容

**文件路径**：`sql/migrations/2026-12-08-story-topic.sql`（本次仅写进本文档；由实现任务创建，架构师不改文件）

```sql
-- 故事专题：新增 story_book 表 + article 两列与索引 + 默认 SPECIAL【故事】入口；重复执行安全。
-- 回滚见 sql/migrations/2026-12-08-story-topic.rollback.sql

-- 1) story_book 表：不存在才建
SET @has_table := (
  SELECT COUNT(*) FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'story_book'
);
SET @ddl := IF(
  @has_table = 0,
  'CREATE TABLE IF NOT EXISTS story_book (id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT, name VARCHAR(100) NOT NULL, normalized_name VARCHAR(100) NOT NULL COLLATE utf8mb4_0900_bin, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, PRIMARY KEY (id), UNIQUE KEY uk_normalized_name (normalized_name)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci',
  'SELECT 1'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 2) article 两列 + 索引：列不存在才加（两个 ADD COLUMN 合并为一条 ALTER）
SET @has_col := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'article' AND COLUMN_NAME = 'is_story'
);
SET @ddl := IF(
  @has_col = 0,
  'ALTER TABLE article ADD COLUMN is_story TINYINT(1) NOT NULL DEFAULT 0 AFTER allow_comment, ADD COLUMN story_book_id BIGINT UNSIGNED NULL AFTER is_story, ADD KEY idx_story_book (story_book_id, status, published_at)',
  'SELECT 1'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 3) 默认 SPECIAL【故事】入口：仅在「空值/旧默认值」时注入，绝不覆盖博主自定义配置；重复执行幂等
UPDATE config
SET value = '[{"name":"游戏","url":"/topics/game"},{"name":"故事","url":"/topics/story"}]'
WHERE cfg_key = 'specialLinks'
  AND value IN ('[]', '', 'null', '[{"name":"游戏","url":"/topics/game"}]');
```

**幂等性论证**
- 表/列用 `information_schema` 探测 + `IF NOT EXISTS` 双保险；第二次执行走 `SELECT 1` 分支。
- `specialLinks` 的 `IN` 列表含「旧默认值（游戏单条）」与三种空值（未初始化场景），但**不含新默认值**，故第二次执行不匹配；博主自定义值也不在列表内 → 不覆盖。这是 PRD 4.1「仅当仍等于旧默认值时追加」的严格 superset，空值不属于「已自定义」。
- 迁移只做加法与一次条件 UPDATE，不改既有文章数据；旧文章 `is_story=0`、`story_book_id=NULL`，行为完全不变。

### 2.6 回滚脚本（幂等）路径与完整内容

**文件路径**：`sql/migrations/2026-12-08-story-topic.rollback.sql`

```sql
-- 故事专题回滚：删两列（连带索引）、删表、恢复默认 SPECIAL（仅当值恰为本次注入的新默认值）。重复执行安全。
-- 警告：执行前请确认不再需要故事数据；DROP TABLE 不可撤销。

SET @has_col := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'article' AND COLUMN_NAME = 'is_story'
);
SET @ddl := IF(
  @has_col = 1,
  'ALTER TABLE article DROP COLUMN is_story, DROP COLUMN story_book_id',
  'SELECT 1'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

DROP TABLE IF EXISTS story_book;

UPDATE config
SET value = '[{"name":"游戏","url":"/topics/game"}]'
WHERE cfg_key = 'specialLinks'
  AND value = '[{"name":"游戏","url":"/topics/game"},{"name":"故事","url":"/topics/story"}]';
```

> MySQL 8.4 不支持 `DROP COLUMN IF EXISTS`，故仍用 `information_schema` + PREPARE。删两列会自动删除其上索引 `idx_story_book`。回滚前务必先停服务，见 §11。

### 2.7 Docker MySQL 可复制命令（硬性要求）

连接参数：容器 `mysql_fr4z-mysql_FR4Z-1`，库 `ztgd_atelier_blog`，用户 `ztgd_atelier_blog`，密码 `Ztgd1999684`。

**A. 应用迁移（推荐：迁移文件已随交付包上传到项目根目录，在项目根目录执行）**

```bash
docker exec -i mysql_fr4z-mysql_FR4Z-1 mysql -uztgd_atelier_blog -pZtgd1999684 ztgd_atelier_blog < sql/migrations/2026-12-08-story-topic.sql
```

**B. 应用迁移（自包含，无需文件；Git Bash / WSL 可整段粘贴）**

```bash
docker exec -i mysql_fr4z-mysql_FR4Z-1 mysql -uztgd_atelier_blog -pZtgd1999684 ztgd_atelier_blog <<'SQL'
SET @has_table := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'story_book');
SET @ddl := IF(@has_table = 0, 'CREATE TABLE IF NOT EXISTS story_book (id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT, name VARCHAR(100) NOT NULL, normalized_name VARCHAR(100) NOT NULL COLLATE utf8mb4_0900_bin, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, PRIMARY KEY (id), UNIQUE KEY uk_normalized_name (normalized_name)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'article' AND COLUMN_NAME = 'is_story');
SET @ddl := IF(@has_col = 0, 'ALTER TABLE article ADD COLUMN is_story TINYINT(1) NOT NULL DEFAULT 0 AFTER allow_comment, ADD COLUMN story_book_id BIGINT UNSIGNED NULL AFTER is_story, ADD KEY idx_story_book (story_book_id, status, published_at)', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;
UPDATE config SET value = '[{"name":"游戏","url":"/topics/game"},{"name":"故事","url":"/topics/story"}]' WHERE cfg_key = 'specialLinks' AND value IN ('[]', '', 'null', '[{"name":"游戏","url":"/topics/game"}]');
SQL
```

**C. 验证（应返回表 1 行、列 2 行、配置 1 行）**

```bash
docker exec mysql_fr4z-mysql_FR4Z-1 mysql -uztgd_atelier_blog -pZtgd1999684 ztgd_atelier_blog -e "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='story_book'; SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='article' AND COLUMN_NAME IN ('is_story','story_book_id'); SELECT cfg_key,value FROM config WHERE cfg_key='specialLinks';"
```

**D. 回滚（文件方式；执行前先停 Node 服务）**

```bash
docker exec -i mysql_fr4z-mysql_FR4Z-1 mysql -uztgd_atelier_blog -pZtgd1999684 ztgd_atelier_blog < sql/migrations/2026-12-08-story-topic.rollback.sql
```

**E. 可选清理（删除书籍前先解除文章关联）**

```bash
docker exec mysql_fr4z-mysql_FR4Z-1 mysql -uztgd_atelier_blog -pZtgd1999684 ztgd_atelier_blog -e "UPDATE article SET is_story = 0, story_book_id = NULL WHERE story_book_id = 12; DELETE FROM story_book WHERE id = 12;"
```

> 命令行明文密码会触发 MySQL 客户端「Using a password on the command line interface can be insecure」提示，属正常告警；如需规避，把 `-pZtgd1999684` 改为 `-p` 交互输入。Windows CMD 不支持 heredoc，请用 A / D 的文件方式。

---

## 3. 文件列表（新增 / 修改，最小变更集）

### 3.1 新增文件（NEW，5 项；迁移正反脚本成对交付）

| 路径 | 作用 |
| ---- | ---- |
| `sql/migrations/2026-12-08-story-topic.sql` | 幂等建表 + 加两列加索引 + 条件注入 SPECIAL【故事】（§2.5） |
| `sql/migrations/2026-12-08-story-topic.rollback.sql` | 幂等回滚（§2.6） |
| `server/services/storyService.js` | 权威 `normalizeStoryName()` + 公开 `listBooks()`（按书聚合已发布章节、排序） |
| `server/routes/stories.js` | 公开 `GET /api/stories`（无鉴权） |
| `assets/js/views/storyTopics.js` | 前台 `/topics/story` 视图：拉数据、书卡/章节渲染、空态、MotionKit 装配与清理 |

> QA 脚本 `scripts/qa-story-topic.js` 由 QA 任务（#5）产出，不计入工程师最小集。

### 3.2 修改文件（MOD，9 个）

| 路径 | 改动点（精确位置） |
| ---- | ---- |
| `sql/schema.sql` | article 加两列 + 索引；`friend_post` 后插入 `story_book` DDL；表数注释改 15（§2.3） |
| `sql/seed.sql` | 第 21 行 `specialLinks` 默认值改为「游戏 + 故事」两条（§2.4） |
| `server/routes/index.js` | 顶部 `require('./stories')`（在 `books` 附近）；`router.use('/stories', stories)`（在 `/books` 附近） |
| `server/services/articleService.js` | ① `FROM` 追加 `LEFT JOIN story_book sb ON sb.id = a.story_book_id`；② `buildRow()` 产出 `storyInput`（仅规范化，不查库）；③ `create/update` 在事务内解析/新建书籍并写 `is_story` + `story_book_id`；④ `adminGet()` 返回 `isStory` / `storyBook` |
| `server/routes/admin.js` | 仅 `BACKUP_TABLES`（第 763 行）追加 `'story_book'`；**不新增任何路由** |
| `assets/js/main.js` | 第 22 行附近 import `createStoryTopics`；第 46 行附近 `router.register('/topics/story', createStoryTopics, 'site')` |
| `assets/js/views/topics.js` | `topicsBodyHtml()` 在游戏卡后插入【故事】入口卡（`href="/topics/story" data-link`，文案 STORY / 故事 / 我写的小说 · 按书籍分卷） |
| `assets/js/views/admin/editor.js` | `sidePanelHtml()` 发布设置块加 `#edStory` 勾选框与 `#edStoryBookField` / `#edStoryBook` / `#edStoryBookOptions`；`mount()` 绑定 change + 初始态；`save()` 校验并带 `isStory`/`storyBook`；`persistDraft()` / `restoreDraft()` 扩展两项 |
| `assets/css/components.css` | 文件末尾（现有 `@media` 断点之前）追加 `.story-view / .story-list / .story-book / .story-book__head / .story-chapters / .story-chapter / .story-empty / .story-back` 及窄屏样式 |

`assets/css/admin.css` 预期零改动（复用 `.side-check` / `.side-field`）；若实测间距不佳，在末尾追加一条 `[hidden]{display:none}` 兜底即可。`index.html` / `menu.js` / `legacy.js` / `package.json` / 前端 `admin.js` / P0 的 `manage.js` **不改**（P1 可选改动见 §9）。

---

## 4. 数据结构与接口（Data Structures and Interfaces）

### 4.1 书名规范化（服务端权威，PRD 4.3）

`server/services/storyService.js` 导出：

```js
function normalizeStoryName(value) {
  let name = String(value === null || value === undefined ? '' : value)
    .replace(/[\u0000-\u001F\u007F]/g, '');
  if (typeof name.normalize === 'function') name = name.normalize('NFC');
  name = name.replace(/\u3000/g, ' ').replace(/\s+/g, ' ').trim();
  if (name.length > 100) throw errors.badRequest('书名不能超过 100 字');
  return { name, normalizedName: name.replace(/[A-Z]/g, (ch) => ch.toLowerCase()) };
}
```

要点：去控制字符 → NFC → 全角空格转半角并折叠连续空白 → trim → 100 字上限 → **仅 ASCII 大写转小写**（用正则而非 `toLowerCase()`，确保 `ＡＢＣ` 不变、不与 `ABC` 合并）。中文不受影响；展示名 `name` 保留首次写法，复用时不覆盖。

### 4.2 DTO 定义

**StoryBookDto（`GET /api/stories` 返回数组元素，对应 PRD 4.12）**

| 字段 | 类型 | 说明 |
| ---- | ---- | ---- |
| `id` | Number | `story_book.id`，用于 DOM 锚点 |
| `name` | String | 展示书名（首次清洗后写法） |
| `articleCount` | Number | 已发布章节数，恒 ≥1（附加字段，供前台显示「N 章」） |
| `articles` | StoryChapterDto[] | 按 `published_at ASC, id ASC` 升序 |

**StoryChapterDto**

| 字段 | 类型 | 说明 |
| ---- | ---- | ---- |
| `id` | Number | 文章 id |
| `title` | String | 章节标题（前端 `escapeHtml`） |
| `url` | String | `slug.publicUrl(url_key)`，形如 `/2026/12/01/chapter-1`（服务端生成，不接受前端传值） |
| `publishedAt` | String \| null | ISO 8601 UTC（`db.toIso`），前台可用 `formatDotDate` 展示 |

**文章后台 DTO 扩展（`GET /api/admin/articles/:id`，PRD 4.8）**

| 字段 | 类型 | 说明 |
| ---- | ---- | ---- |
| `isStory` | Boolean | `Number(row.is_story) === 1` |
| `storyBook` | String | `LEFT JOIN story_book` 取 `sb.name`，取不到为 `''` |

文章保存 payload 扩展（PRD 4.12）：`isStory`（boolean）+ `storyBook`（string；`isStory=false` 时传 `''`）。

### 4.3 API 列表

统一响应 `{code, data, message}`（`code: 0` 成功）；错误走 `errors.*`，中文 message。路径前缀 `/api`（server/app.js:63）。

| 方法 | 路径 | 鉴权 | 请求 | 成功响应 data |
| ---- | ---- | ---- | ---- | ---- |
| GET | `/api/stories` | 否 | — | `StoryBookDto[]`（空库/仅草稿返回 `[]`；上限 500 本） |
| GET | `/api/admin/articles/:id` | 是 | — | 既有结构 + `isStory` + `storyBook` |
| POST | `/api/admin/articles` | 是 | 既有字段 + `isStory` + `storyBook` | 既有结构 `{id,url,status,wordCount,readingMinutes,toc}`（不变） |
| PUT | `/api/admin/articles/:id` | 是 | 同上全量字段 | 同上（不变） |
| GET | `/api/site/config` | 否 | — | 既有结构；`site.specialLinks` 含【故事】（数据变更，接口不变） |
| GET | `/api/admin/backup` | 是 | — | `tables.story_book` 新增（备份完整性） |

### 4.4 服务端关键实现约定（伪代码，供工程师照抄）

```js
// articleService.js：buildRow() 只规范化、不查库
const storyInput = data.isStory === true ? normalizeStoryName(data.storyBook) : null;
// buildRow 返回对象追加：storyInput
```

```js
// articleService.js：与 resolveCategory 同风格，但接收事务连接 conn
async function resolveStoryBook(conn, input) {
  const [rows] = await conn.query(
    'SELECT id FROM story_book WHERE normalized_name = ? LIMIT 1',
    [input.normalizedName]
  );
  if (rows.length) return Number(rows[0].id);
  try {
    const [result] = await conn.query(
      'INSERT INTO story_book (name, normalized_name) VALUES (?, ?)',
      [input.name, input.normalizedName]
    );
    return Number(result.insertId);
  } catch (err) {
    // 唯一键冲突：InnoDB 仅回滚该语句，同事务重查复用
    if (err && err.code === 'ER_DUP_ENTRY') {
      const [again] = await conn.query(
        'SELECT id FROM story_book WHERE normalized_name = ? LIMIT 1',
        [input.normalizedName]
      );
      if (again.length) return Number(again[0].id);
    }
    throw err;
  }
}
```

```js
// create() / update() 的 withTransaction(conn) 内，在 INSERT/UPDATE article 之前：
const storyBookId = row.storyInput ? await resolveStoryBook(conn, row.storyInput) : null;
// INSERT 列追加：..., allow_comment, is_story, story_book_id, created_at, updated_at
// 参数追加：..., row.allowComment, row.storyInput ? 1 : 0, storyBookId, now, now
// UPDATE 追加：... allow_comment = ?, is_story = ?, story_book_id = ?, updated_at = ? WHERE id = ?
```

```js
// adminGet()：SELECT 追加 sb.name AS story_book_name；返回对象追加
isStory: Number(row.is_story) === 1,
storyBook: row.story_book_name || ''
```

```js
// storyService.listBooks() 聚合要点
const [books] = await db.query('SELECT id, name FROM story_book ORDER BY id ASC LIMIT 500');
const [articles] = await db.query(
  `SELECT id, title, url_key, published_at, story_book_id FROM article `
  + `WHERE status = 'published' AND story_book_id IN (${marks}) `
  + 'ORDER BY published_at ASC, id ASC', ids
);
// 按 story_book_id 分组 → filter(articleCount > 0)
// 书籍块排序：取各组最后一项（升序后即最新章）的 publishedAt 倒序，并列按 book.id 升序
// 章节 DTO：{ id, title, url: slug.publicUrl(url_key), publishedAt: db.toIso(published_at) }
```

### 4.5 类图（Mermaid）

```mermaid
classDiagram
    class StoryBook {
        +BigInt id
        +String name
        +String normalizedName
        +Date createdAt
        +Date updatedAt
    }

    class Article {
        +BigInt id
        +String title
        +String urlKey
        +String status
        +BigInt categoryId
        +Boolean isStory
        +BigInt storyBookId
        +Date publishedAt
    }

    class StoryService {
        +normalizeStoryName(value) Object
        +listBooks() StoryBookDto[]
    }

    class ArticleService {
        +list(query) Object
        +getByPath(y,m,d,slug) Object
        +adminList(query) Object
        +adminGet(id) Object
        +create(payload) Object
        +update(id, payload) Object
        +remove(id) Object
        -buildRow(payload, excludeId) Object
        -resolveStoryBook(conn, input) BigInt
        -syncTags(conn, id, names) void
    }

    class StoriesPublicRouter {
        +GET_root(req, res, next) void
    }

    class AdminArticleRoutes {
        +requireAuth middleware
        +GET_articles_id(req, res, next) void
        +POST_articles(req, res, next) void
        +PUT_articles_id(req, res, next) void
    }

    class EditorView {
        +render() String
        +mount() void
        +destroy() void
        -save(status) void
        -syncStoryField() void
        -persistDraft() void
        -restoreDraft(draft) void
    }

    class StoryTopicsView {
        +render() String
        +mount() void
        +destroy() void
        -bookHtml(book) String
        -emptyHtml(message) String
    }

    class TopicsView {
        +render() String
        +mount() void
        +destroy() void
    }

    StoryService ..> StoryBook : normalize / aggregate
    ArticleService --> StoryService : normalizeStoryName
    ArticleService ..> StoryBook : select or insert in transaction
    ArticleService --> Article : read / write is_story + story_book_id
    StoriesPublicRouter --> StoryService : listBooks
    AdminArticleRoutes --> ArticleService : adminGet / create / update
    EditorView --> AdminArticleRoutes : isStory + storyBook
    StoryTopicsView --> StoriesPublicRouter : GET /api/stories
    StoryTopicsView ..> Article : chapter links reuse public URL
    TopicsView ..> StoryTopicsView : links to /topics/story
    StoryService o-- Article : filters status = published
```

---

## 5. 程序调用流程（Program Call Flow）

### 5.1 后台保存文章（勾选 + 同事务建书）

```mermaid
sequenceDiagram
    autonumber
    actor Admin as 博主(编辑器)
    participant ED as editor.js
    participant API as api.js
    participant AR as /api/admin/articles
    participant AS as articleService
    participant SS as storyService
    participant DB as MySQL(article / story_book)

    Admin->>ED: 勾选 #edStory → #edStoryBookField.hidden=false
    Admin->>ED: 填【属于】「星之书 第一卷」→ 点击发布
    ED->>ED: save() 校验：isStory=true 且清洗后书名为空 → toast + focus，终止
    ED->>API: post/put(payload: 既有字段 + isStory:true + storyBook)
    API->>AR: POST/PUT (JWT cookie)
    AR->>AS: create / update(payload)
    AS->>SS: normalizeStoryName(storyBook) → {name, normalizedName}
    SS-->>AS: 规范化结果（超 100 字则 badRequest）
    AS->>DB: withTransaction: 校验文章存在/生成 url_key 等既有逻辑
    AS->>DB: SELECT id FROM story_book WHERE normalized_name = ?
    alt 未命中（新书）
        AS->>DB: INSERT story_book (name, normalized_name)
        Note over AS,DB: ER_DUP_ENTRY 则同事务重查复用，展示名不覆盖
    else 命中（复用）
        DB-->>AS: 既有 id，name 保持首次写法
    end
    AS->>DB: INSERT/UPDATE article ... is_story=1, story_book_id=?
    AS->>DB: syncTags()（既有逻辑）
    DB-->>AS: commit ok
    AS-->>AR: {id,url,status,...}
    AR-->>API: {code:0,data}
    API-->>ED: toast + admin:navigate('/admin/posts')

    Note over ED,DB: 取消勾选 → is_story=0 / story_book_id=NULL；书名文本保留但不提交
```

### 5.2 前台故事专题渲染

```mermaid
sequenceDiagram
    autonumber
    actor Visitor as 访客(浏览器)
    participant Menu as menu.js / topics.js
    participant Router as main.js router
    participant ST as storyTopics.js
    participant API as api.js
    participant GR as /api/stories
    participant SS as storyService
    participant DB as MySQL
    participant MO as MotionKit

    Visitor->>Menu: 全屏菜单 SPECIAL【故事】(specialLinks → /topics/story)
    Menu->>Router: a[data-link] → navigate('/topics/story')
    Router->>ST: createStoryTopics()（async factory 内先取数）
    ST->>API: get('/api/stories')
    API->>GR: GET（公开，无鉴权）
    GR->>SS: listBooks()
    SS->>DB: SELECT id,name FROM story_book ORDER BY id
    SS->>DB: SELECT ... FROM article WHERE status='published' AND story_book_id IN (...)
    DB-->>SS: books + articles（组内 published_at ASC）
    SS->>SS: 过滤空书；书籍块按最新章 published_at DESC / id ASC 排序
    SS-->>GR: StoryBookDto[]
    GR-->>API: {code:0,data:[...]}
    API-->>ST: books
    alt books 为空或加载失败
        ST-->>Router: 空态「还没有故事」/「故事加载失败，请稍后再试」
    else 有书
        ST-->>Router: render() 书卡 + 章节链接（href=article.url data-link）
        Router->>ST: mount()
        ST->>MO: observeList('.story-book/.story-chapter', {batch:6,step:60})
    end
    Visitor->>Router: 点章节链接 → 复用现有文章详情页
    Visitor->>Router: 离开页面 → destroy() → dispose observe + 清空引用
```

### 5.3 迁移执行（部署侧，一次性）

```mermaid
sequenceDiagram
    autonumber
    actor Ops as 运维/博主
    participant Docker as docker exec -i
    participant MySQL as mysql_fr4z-mysql_FR4Z-1
    participant App as Express 服务

    Ops->>Docker: 粘贴 §2.7 A（或 B）命令
    Docker->>MySQL: 执行 2026-12-08-story-topic.sql
    MySQL->>MySQL: information_schema 探测 → 条件 CREATE / ALTER
    MySQL->>MySQL: 条件 UPDATE config.specialLinks
    MySQL-->>Ops: Query OK
    Ops->>Docker: 执行 §2.7 C 验证命令
    MySQL-->>Ops: 表 1 行 / 列 2 行 / 配置 1 行
    Ops->>App: 宝塔手动上传变更文件（保留目录结构），按站点习惯重启 Node
    App->>App: 加载 routes/index.js → GET /api/stories 生效
```

---

## 6. 待明确事项与假设（Anything UNCLEAR）

PRD 已拍板全部业务规则，**无阻塞项**。以下为架构默认实现细节，不需再确认：

| # | 假设 | 影响 |
| ---- | ---- | ---- |
| A1 | `normalizeStoryName()` 放在 `storyService.js` 并由 `articleService` 引入；`storyService` 不反向依赖 articleService，无循环依赖 | 单一权威实现，前后端口径一致 |
| A2 | 书籍块上限 500（`LIMIT 500`），与 `/api/games`、`/api/books` 一次全取惯例一致 | 个人博客规模足够；超出再评估分页 |
| A3 | `articleCount` 为附加 DTO 字段（PRD 4.12 示例未列），用于前台显示章节数 |  additive，不影响 PRD 约定 |
| A4 | 前端不做书名规范化计算，只做空/长度即时提示，最终以服务端为准（PRD 4.3） | 避免双实现漂移 |
| A5 | `datalist` 候选书名从 `GET /api/stories` 的 `data.map(b => b.name)` 派生（PRD P1） | 只含已有已发布章节的书名，草稿专属书名不出现，可接受 |
| A6 | 后台文章列表「故事」标记为 P1 可选项；P0 不改 `manage.js` | 见 §9，QA 按开关状态验收 |
| A7 | 表名用 `story_book`（PRD P2 与交付约束均以此命名） | 不与阅读记录 `book` 冲突 |
| A8 | 回滚必须先停服务，否则 `ER_NO_SUCH_TABLE` 会被 errors.js 转成 50000 | 已在 §11 明确顺序 |

---

# Part B · 任务分解

## 7. 任务列表（按依赖顺序，4 个任务）

### T01 — 数据与后端基础设施【P0｜无依赖】

**源文件（6）**
- `sql/schema.sql`（MOD：两列 + 索引 + story_book DDL + 表数注释）
- `sql/seed.sql`（MOD：specialLinks 默认值加【故事】）
- `sql/migrations/2026-12-08-story-topic.sql`（NEW）
- `sql/migrations/2026-12-08-story-topic.rollback.sql`（NEW）
- `server/services/storyService.js`（NEW：`normalizeStoryName` + `listBooks`）
- `server/routes/stories.js`（NEW）+ `server/routes/index.js`（MOD：挂载 `/stories`）

**验收**：§2.7 迁移连跑两次无错；C 命令返回表 1/列 2/配置 1；未登录 `GET /api/stories` → `{"code":0,"data":[]}`；回滚脚本可执行两次。

### T02 — 编辑器字段与保存/读取闭环【P0｜依赖 T01】

**源文件（3）**
- `server/services/articleService.js`（MOD：JOIN、buildRow 规范化、事务内建书与写入两列、adminGet 回填）
- `assets/js/views/admin/editor.js`（MOD：勾选框 + 【属于】+ 校验/聚焦 + payload + 草稿扩展 + 回填）
- `server/routes/admin.js`（MOD：`BACKUP_TABLES` 追加 `story_book`）

**验收**：新书名自动建书且展示名保留；同名（含大小写变体）复用不新增；取消勾选保存后 `is_story=0`/`story_book_id=NULL` 且书行保留；勾选空名前后端均报错且聚焦；超 100 字报错；重开文章回填三项；本地草稿恢复不丢归属；建书与文章写入同事务。

### T03 — 前台故事专题页与入口【P0｜依赖 T01】

**源文件（3）**
- `assets/js/views/storyTopics.js`（NEW：拉数据、书卡/章节、空态/失败态、MotionKit、destroy）
- `assets/js/main.js`（MOD：import + `router.register('/topics/story', ...)`）
- `assets/js/views/topics.js`（MOD：【故事】入口卡，文案按 PRD 4.13）

**验收**：`/topics` → `/topics/story`；直接访问/刷新返回 200 且未登录可看；书块按最新章倒序、章节正序；章节点击进现有文章页；空态「还没有故事」；离开页无重复监听。

### T04 — 样式、SQL 命令复核与集成联调【P1｜依赖 T02、T03】

**源文件（2 + 校验）**
- `assets/css/components.css`（MOD：`.story-*` 全套 + 窄屏）
- `assets/css/admin.css`（可选，末尾兜底 `[hidden]` 样式）
- 复核 §2.7 命令、§10 QA 矩阵、`npm run verify`（Node 16.9）、零新增依赖、交付 zip 目录结构（§11）

**验收**：全中文 UI、纸纹视觉一致；SPECIAL 菜单出现【故事】；XSS/权限/备份回归见 §10；`package.json` 未变；产出可打包目录。

### 7.1 任务依赖图（Mermaid）

```mermaid
graph TD
    T01["T01 数据与后端基础设施<br/>schema/seed/正反迁移/storyService/stories 路由"] --> T02["T02 编辑器闭环<br/>articleService + editor.js + backup 表清单"]
    T01 --> T03["T03 前台故事专题页<br/>storyTopics.js + main.js + topics.js"]
    T02 --> T04["T04 样式与集成联调<br/>components.css + admin.css + QA + zip"]
    T03 --> T04
```

> T02 与 T03 可并行；仅 T04 需要两者完成。团队任务 #3（后端）对应 T01+T02，#4（前端）对应 T03+T04。

---

## 8. 跨文件共享约定（Shared Knowledge）

1. **命名红线**：新表一律 `story_book`，列一律 `is_story` / `story_book_id`，公开接口 `GET /api/stories`，路由文件 `stories.js`；**任何人不得把故事写入现有 `book` 表**（那是阅读记录）。
2. **字段映射**：DB snake_case → API camelCase（`isStory` / `storyBook` / `storyBookId` / `normalizedName`），映射只在 `articleService.adminGet` 与 `storyService` 两处完成。
3. **字段名对齐 PRD**：编辑器 payload 必须是 `isStory`（boolean）+ `storyBook`（string），不要用 `joinStory` / `storyBookName` 等别名；DOM id 用 `#edStory` / `#edStoryBookField` / `#edStoryBook` / `#edStoryBookOptions`。
4. **响应约定**：所有 API 走 `response.sendOk` / `errors.*`，统一 `{code,data,message}`；`api.js` 已自动解包 `data`、非 0 抛 `ApiError`。新端点不得自定义结构。
5. **SQL 安全**：一律 `db.query(sql, params)` 参数化；书名经 `normalizeStoryName()` 清洗后以 `?` 绑定，禁止字符串拼接。
6. **XSS**：前台书名/章节标题一律 `escapeHtml`（`assets/js/dom.js`）；章节 URL 由服务端 `slug.publicUrl` 生成；datalist 候选书名同样 `escapeHtml`；站内跳转 `href="/..." data-link`。
7. **时间与排序**：DB UTC；`db.toIso` 输出 ISO 8601；组内章节 `published_at ASC, id ASC`；书籍块按最新章 `published_at DESC`，并列 `story_book.id ASC`。
8. **代码风格**：新增 JS **无注释**（仅在反直觉处允许一行极简中文，如 `// 唯一键冲突时同事务重查复用`）；SQL 迁移可保留简短中文注释；服务端 CommonJS `require`，前端 ES Modules `export default`。
9. **零新增依赖**：`package.json` 不改；不引入 ORM / 构建工具 / 前端框架。
10. **菜单挂载**：SPECIAL 入口只通过 `config.specialLinks` 数据注入，`menu.js` 逻辑零改动；博主自定义值优先。
11. **清理**：`storyTopics.js` 的 `destroy()` 必须调用 `MotionKit.observeList` 返回的 dispose 函数并清空引用；编辑器 `destroy()` 沿用既有 `persistDraft()` + 事件解绑。
12. **备份完整性**：`BACKUP_TABLES` 必须含 `story_book`，否则备份/恢复丢书籍元数据。
13. **中文文案（PRD 4.13）**：是否添加入故事 / 属于 / 填写书名，如：星之书 第一卷 / 还没有故事 / 故事加载失败，请稍后再试 / 勾选了【是否添加入故事】请填写属于哪本书 / 书名不能超过 100 字。

## 9. P1 可选增强（不进 P0 最小集）

| 项 | 来源 | 落地方式 | 影响文件 |
| ---- | ---- | ---- | ---- |
| 【属于】datalist 候选 | PRD P1 | `editor.js` 加载时 `api.get('/api/stories')` → `books.map(b => b.name)` 填 `#edStoryBookOptions`，全部 `escapeHtml`；失败时留空不影响主流程 | `assets/js/views/admin/editor.js`（已计入 T02，建议顺带实现） |
| 后台文章列表「故事」标记 | PRD P1 | `articleService.adminList()` 用 `EXISTS`/JOIN 判断 `is_story=1` 输出 `isStory`，`manage.js` 在标题旁渲染小标记 | `server/services/articleService.js` + `assets/js/views/admin/manage.js`（P0 不实现；如做需追加这两处改动与 QA） |
| 书籍块折叠/展开 | PRD P2 | 本期明确不做 | — |

---

## 10. 风险与 QA 断言点（R1–R20）

由 QA 任务（#5）产出 `scripts/qa-story-topic.js`，沿用 `qa-game-topic.js` 的 `section()/check()` 与 Fake DOM 风格做静态断言，DB 行为给出命令/手工断言。

| 编号 | 风险点 | 验证步骤 | 通过标准 |
| ---- | ---- | ---- | ---- |
| R1 | 误用 `book` 表 | grep 新代码与 DDL | 只出现 `story_book` / `story_book_id` / `is_story`，无对 `book` 表的故事写入 |
| R2 | 迁移不幂等 | §2.7 A 连跑两次 + C 验证 | 无错；表 1、列 2、配置 1；`specialLinks` 恰为两条 |
| R3 | 回滚不幂等 / 残留 | D 连跑两次再跑 A 恢复 | 无错；列与表消失、配置回游戏单条；A 可重新应用 |
| R4 | 覆盖自定义菜单 | 改 `specialLinks` 为自定义后再跑迁移 | 自定义值原样保留 |
| R5 | 自动建书不生效 | 勾选填新书名保存 | `story_book` +1 行，`article.is_story=1` 且 `story_book_id` 指向它 |
| R6 | 重复建书 / 展示名被覆盖 | 第二篇填同名（大小写变体）保存 | 行数不变；两篇同 id；`name` 保持首次写法 |
| R7 | **取消勾选未解绑**（高优先级） | 编辑故事文章取消勾选并保存 | `is_story=0`、`story_book_id=NULL`；书籍行仍在；前台章节消失 |
| R8 | 勾选空书名 | 勾选但【属于】全空白保存 | 前端 toast「勾选了【是否添加入故事】请填写属于哪本书」+ 聚焦；服务端 40001；不落库 |
| R9 | 超长书名 | 填 101 字保存 | 前后端均报「书名不能超过 100 字」 |
| R10 | 规范化语义 | `  星之书　第一章  `、`ABC` vs `ＡＢＣ`、`（上）` vs `(上)` | 折叠空白后同名合并；`ABC` 与 `ＡＢＣ` 两本；`（上）` 与 `(上)` 两本 |
| R11 | 编辑器回填 | 重开 R5 的文章 | 勾选 checked、【属于】原值、输入框可见；新建文章默认未勾选且隐藏 |
| R12 | 本地草稿丢字段 | 勾选填名 → 不保存离开 → 重进恢复草稿 | 勾选与书名一并恢复且显示/隐藏正确 |
| R13 | 建书与文章不同事务 | 人为让文章 INSERT 失败 / 检查事务代码 | 无孤儿 `story_book` 行；代码在同一 `withTransaction(conn)` 内 |
| R14 | 公开接口鉴权/空态 | 未登录 `GET /api/stories`；空库/仅草稿 | 200 + `data: []`；无 401 |
| R15 | 草稿外泄 | 书下文章均为 draft | 书不返回；草稿不计入章节数 |
| R16 | 排序错误 | 造 3 书 × 多章，含并列时间 | 书块按最新章倒序、并列 id 升序；组内章节正序、并列文章 id 升序 |
| R17 | 菜单入口与直达 | seed + 迁移后开菜单；刷新 `/topics/story` | SPECIAL 含【故事】→ `/topics/story`；直接访问 200 且渲染正常 |
| R18 | 路由生命周期 | `/topics` → `/topics/story` → `/` → 返回 | 无 404、无重复监听、无控制台报错 |
| R19 | 前台 XSS | 书名/章节标题填 `<img src=x onerror=alert(1)>` | 显示纯文本不执行；datalist 候选同样转义 |
| R20 | 备份 / 越界 / 环境 | `GET /api/admin/backup`；grep `package.json`；`npm run verify` | `counts.story_book` 存在；依赖未变；新增 JS 无注释；Node 16.9 校验通过 |

**额外冒烟**：§2.7 命令在 Git Bash（heredoc）与项目根目录（文件重定向）各跑一遍；P1 datalist 开启时验证候选书名转义与失败降级。

---

## 11. 交付与打包注意（硬性约束）

1. **零构建**：静态资源与 CommonJS 服务端由宝塔手动上传；无 Vite/webpack；无 pm2 变更。
2. **部署顺序**：上传文件 → 执行 §2.7 A（迁移）→ 验证 C → 按站点现有方式重启 Node。**回滚时先停服务再执行 D**，避免 `ER_NO_SUCH_TABLE` 被 errors.js 转成 50000。
3. **zip 必须保留完整目录结构**（PRD 文首硬性约束、团队任务 #6）：从项目根目录打包，条目路径必须是 `server/services/storyService.js`、`server/routes/stories.js`、`assets/js/views/storyTopics.js`、`sql/migrations/2026-12-08-story-topic.sql`、`docs/PRD-story-topic.md`、`docs/ARCH-STORY-TOPIC.md` 等相对路径，**不得扁平化到包根**。
   ```bash
   cd /a/002Git/atblog && zip -r deliverables/story-topic-20261208.zip \
     server assets sql docs/PRD-story-topic.md docs/ARCH-STORY-TOPIC.md
   # 校验目录结构（应看到 server/...、assets/...、sql/...、docs/... 前缀）：
   unzip -l deliverables/story-topic-20261208.zip | head -30
   ```
4. **文档即验收依据之一**：本文件与 §2.5 / §2.6 的 SQL、§2.7 的命令、§10 的 QA 矩阵、PRD §5 验收清单共同构成验收依据。
