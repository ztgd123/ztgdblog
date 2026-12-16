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
