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

UPDATE config
SET value = '[{"name":"游戏","url":"/topics/game"}]'
WHERE cfg_key = 'specialLinks' AND value IN ('[]', '', 'null');
