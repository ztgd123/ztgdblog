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
