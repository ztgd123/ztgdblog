-- ============================================================
-- ZTGD 的小窝 · 数据库结构 (MySQL 8.4.4)
-- 17 张物理表 = 16 个实体 + 1 张文章标签关联表
-- 统一 utf8mb4 / utf8mb4_0900_ai_ci：中文 slug 必须 4 字节字符集
-- 所有 DATETIME 按 UTC 存储；接口层转成 ISO 8601 带 Z 输出
-- ============================================================

CREATE DATABASE IF NOT EXISTS ztgd_atelier_blog
  DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
USE ztgd_atelier_blog;

-- 1. 文章
CREATE TABLE IF NOT EXISTS article (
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
  is_story        TINYINT(1)    NOT NULL DEFAULT 0 COMMENT '是否加入故事',
  story_book_id   BIGINT UNSIGNED NULL COMMENT '所属故事书籍 id',
  is_encrypted    TINYINT(1)    NOT NULL DEFAULT 0 COMMENT '是否加密文章',
  read_password_hash VARCHAR(255) NULL COMMENT 'bcryptjs 哈希，绝不公开',
  password_puzzle VARCHAR(500)  NOT NULL DEFAULT '' COMMENT '公开密码谜题，utf8mb4',
  created_at      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_url_key  (url_key),
  KEY idx_status_pub (status, published_at DESC),
  KEY idx_cat_pub    (category_id, status, published_at DESC),
  KEY idx_story_book (story_book_id, status, published_at),
  KEY idx_encrypted_pub (is_encrypted, status, published_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 2. 分类
CREATE TABLE IF NOT EXISTS category (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name        VARCHAR(64)  NOT NULL,
  slug        VARCHAR(120) NOT NULL,
  description VARCHAR(255) NOT NULL DEFAULT '',
  sort_order  SMALLINT     NOT NULL DEFAULT 0,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_slug   (slug),
  KEY idx_sort (sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 3. 标签
CREATE TABLE IF NOT EXISTS tag (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name       VARCHAR(64)  NOT NULL,
  slug       VARCHAR(120) NOT NULL,
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_slug   (slug)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 3b. 文章-标签关联（第 11 张物理表；与 album_item 一样使用真外键）
CREATE TABLE IF NOT EXISTS article_tag (
  article_id BIGINT UNSIGNED NOT NULL,
  tag_id     BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (article_id, tag_id),
  KEY idx_tag_article (tag_id, article_id),
  CONSTRAINT fk_at_article FOREIGN KEY (article_id) REFERENCES article(id) ON DELETE CASCADE,
  CONSTRAINT fk_at_tag     FOREIGN KEY (tag_id)     REFERENCES tag(id)     ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 4. 说说
CREATE TABLE IF NOT EXISTS note (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  content       TEXT         NOT NULL COMMENT '原始文本（可含 Markdown）',
  -- MySQL 8.4 不允许 TEXT/BLOB/JSON 列使用字面量默认值（ERROR 1101），故改用表达式默认值 DEFAULT ('')，保留“默认空字符串”语义
  content_html  TEXT         NOT NULL DEFAULT (''),
  images_json   JSON         NULL COMMENT '图片相对路径数组，如 ["/uploads/images/xxx.jpg"]',
  label         VARCHAR(64)  NOT NULL DEFAULT '' COMMENT '如 随便啦（十）',
  view_count    INT UNSIGNED NOT NULL DEFAULT 0,
  like_count    INT UNSIGNED NOT NULL DEFAULT 0,
  comment_count INT UNSIGNED NOT NULL DEFAULT 0,
  published_at  DATETIME     NOT NULL COMMENT 'UTC',
  status        ENUM('draft','published') NOT NULL DEFAULT 'published',
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_status_pub (status, published_at DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 5. 评论（created_at 例外：不加 ON UPDATE，由应用显式写入以保留历史原时间）
CREATE TABLE IF NOT EXISTS comment (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  target_type  ENUM('article','note') NOT NULL,
  target_id    BIGINT UNSIGNED NOT NULL,
  parent_id    BIGINT UNSIGNED NULL,
  author_name  VARCHAR(64)  NOT NULL,
  author_email VARCHAR(128) NOT NULL DEFAULT '',
  author_url   VARCHAR(255) NOT NULL DEFAULT '',
  author_avatar VARCHAR(500) NOT NULL DEFAULT '',
  content      TEXT         NOT NULL COMMENT '入库前已 sanitize-html',
  status       ENUM('pending','approved','spam') NOT NULL DEFAULT 'pending',
  ip_hash      VARCHAR(64)  NOT NULL DEFAULT '',
  created_at   DATETIME     NOT NULL COMMENT '应用显式写入（UTC）',
  updated_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_target   (target_type, target_id, status, created_at),
  KEY idx_status_t (status, created_at),
  KEY idx_ip_time  (ip_hash, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 6. 友链
CREATE TABLE IF NOT EXISTS link (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name        VARCHAR(64)  NOT NULL,
  url         VARCHAR(500) NOT NULL,
  description VARCHAR(255) NOT NULL DEFAULT '',
  logo_text   VARCHAR(8)   NOT NULL DEFAULT '',
  logo_url    VARCHAR(500) NOT NULL DEFAULT '',
  rss_url     VARCHAR(500) NOT NULL DEFAULT '',
  relation    ENUM('mutual','following') NOT NULL DEFAULT 'mutual',
  max_posts   SMALLINT UNSIGNED NOT NULL DEFAULT 5,
  sort_order  SMALLINT     NOT NULL DEFAULT 0,
  status      ENUM('pending','active','hidden','rejected') NOT NULL DEFAULT 'active',
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_sort_status (sort_order, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS friend_post (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  link_id      BIGINT UNSIGNED NOT NULL,
  title        VARCHAR(300) NOT NULL,
  url          VARCHAR(500) NOT NULL,
  summary      VARCHAR(500) NOT NULL DEFAULT '',
  published_at DATETIME NOT NULL,
  fetched_at   DATETIME NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uk_link_url (link_id, url),
  KEY idx_pub (published_at DESC),
  KEY idx_link_pub (link_id, published_at DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 7. 故事书籍（自己写的小说；内部实体，无独立后台）
CREATE TABLE IF NOT EXISTS story_book (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name            VARCHAR(100)  NOT NULL COMMENT '展示书名：首次保存时的清洗后写法，不转小写、复用时不覆盖',
  normalized_name VARCHAR(100)  NOT NULL COLLATE utf8mb4_0900_bin COMMENT '去重键：仅 ASCII 大写转小写后的值',
  created_at      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT 'UTC',
  updated_at      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_normalized_name (normalized_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 8. 游戏记录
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

-- 阅读
CREATE TABLE IF NOT EXISTS book (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  title       VARCHAR(200)  NOT NULL COMMENT '书名',
  author      VARCHAR(200)  NOT NULL DEFAULT '' COMMENT '作者',
  finish_date DATE          NOT NULL COMMENT '结束阅读时间',
  douban_url  VARCHAR(500)  NOT NULL DEFAULT '' COMMENT '豆瓣链接',
  article_ids JSON          NULL COMMENT '关联文章 id 数组',
  sort_order  INT           NOT NULL DEFAULT 0,
  is_favorite TINYINT(1)    NOT NULL DEFAULT 0 COMMENT '本年最爱标记',
  created_at  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_finish_date (finish_date DESC, id DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 足迹
CREATE TABLE IF NOT EXISTS footprint (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  place_name  VARCHAR(200)  NOT NULL,
  visit_date  DATE          NOT NULL,
  city        VARCHAR(100)  NOT NULL DEFAULT '',
  category    VARCHAR(50)   NOT NULL DEFAULT '',
  photos      TEXT          NULL,
  reason      TEXT          NULL,
  latitude    DECIMAL(10,7) NOT NULL,
  longitude   DECIMAL(10,7) NOT NULL,
  sort_order  INT           NOT NULL DEFAULT 0,
  created_at  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_sort_date (sort_order, visit_date DESC, id DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 9. 站点配置（cfg_key 避开 MySQL 保留字 key）
CREATE TABLE IF NOT EXISTS config (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  cfg_key    VARCHAR(64)  NOT NULL,
  value      TEXT         NULL,
  type       ENUM('string','json','number','boolean') NOT NULL DEFAULT 'string',
  updated_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_cfg_key (cfg_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 10. 管理员
CREATE TABLE IF NOT EXISTS admin_user (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  username      VARCHAR(64)  NOT NULL,
  password_hash VARCHAR(255) NOT NULL COMMENT 'bcryptjs',
  last_login_at DATETIME     NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_username (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 11. 防刷访问记录（kind=view|like；评论限流复用 comment.idx_ip_time）
CREATE TABLE IF NOT EXISTS visit_record (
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

-- 相册
CREATE TABLE IF NOT EXISTS album (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  title       VARCHAR(120)    NOT NULL,
  description VARCHAR(500)    NOT NULL DEFAULT '',
  sort_order  INT             NOT NULL DEFAULT 0,
  created_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_sort (sort_order, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 相册图片
CREATE TABLE IF NOT EXISTS album_item (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  album_id    BIGINT UNSIGNED NOT NULL,
  image_url   VARCHAR(1000)   NOT NULL,
  description VARCHAR(500)    NOT NULL DEFAULT '',
  created_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '上传时间（UTC），创建后不可修改',
  PRIMARY KEY (id),
  KEY idx_album_time (album_id, created_at DESC, id DESC),
  CONSTRAINT fk_album_item_album FOREIGN KEY (album_id) REFERENCES album (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS movie_tmdb_private (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  read_token VARCHAR(4096) CHARACTER SET ascii COLLATE ascii_bin NOT NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS movie_state (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  revision BIGINT UNSIGNED NOT NULL DEFAULT 0,
  initialized TINYINT(1) NOT NULL DEFAULT 0,
  imported_at DATETIME NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS movie_category (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(32) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_movie_category_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS movie_record (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  category_id BIGINT UNSIGNED NOT NULL,
  article_id BIGINT UNSIGNED NULL,
  title VARCHAR(180) NOT NULL,
  tmdb_type ENUM('movie','tv') NULL,
  tmdb_id INT UNSIGNED NULL,
  metadata_reviewed TINYINT(1) NOT NULL DEFAULT 0,
  poster VARCHAR(512) NOT NULL DEFAULT '',
  release_year SMALLINT UNSIGNED NULL,
  tmdb_rating DECIMAL(4,2) UNSIGNED NULL,
  genre VARCHAR(200) NOT NULL DEFAULT '',
  director VARCHAR(500) NOT NULL DEFAULT '',
  actors VARCHAR(1600) NOT NULL DEFAULT '',
  summary TEXT NOT NULL,
  watched DATE NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_movie_category (category_id, id),
  KEY idx_movie_article (article_id),
  KEY idx_movie_tmdb (tmdb_type, tmdb_id),
  CONSTRAINT fk_movie_category FOREIGN KEY (category_id) REFERENCES movie_category(id) ON DELETE RESTRICT,
  CONSTRAINT fk_movie_article FOREIGN KEY (article_id) REFERENCES article(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

START TRANSACTION;
INSERT INTO movie_state (id) VALUES (1) ON DUPLICATE KEY UPDATE id = 1;
INSERT INTO movie_category (name)
SELECT defaults_list.name FROM (
  SELECT 1 AS pos, '纪录片' AS name UNION ALL SELECT 2, '电视剧' UNION ALL SELECT 3, '动漫' UNION ALL SELECT 4, '电影'
) AS defaults_list JOIN movie_state s ON s.id = 1 AND s.initialized = 0
WHERE NOT EXISTS (SELECT 1 FROM (SELECT COUNT(*) AS total FROM movie_category) AS existing WHERE total > 0)
ORDER BY defaults_list.pos;
UPDATE movie_state SET initialized = 1 WHERE id = 1;
COMMIT;
