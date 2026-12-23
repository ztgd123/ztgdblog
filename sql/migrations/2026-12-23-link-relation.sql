SET @has_relation := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'link' AND COLUMN_NAME = 'relation'
);
SET @add_relation := IF(
  @has_relation = 0,
  'ALTER TABLE link ADD COLUMN relation ENUM(''mutual'',''following'') NOT NULL DEFAULT ''mutual'' AFTER rss_url',
  'SELECT 1'
);
PREPARE stmt_relation FROM @add_relation;
EXECUTE stmt_relation;
DEALLOCATE PREPARE stmt_relation;
