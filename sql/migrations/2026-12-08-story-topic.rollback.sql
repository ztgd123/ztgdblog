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
