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
