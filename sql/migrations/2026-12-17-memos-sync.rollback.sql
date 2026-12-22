-- 碎碎念 memos 同步回滚：删除 note.memo_name、生成列 memo_name_key 及其唯一索引；重复执行安全。
-- 警告：回滚后本地 note 表将失去「按 memos name 去重」能力，
--       若同步流程仍在线上运行，再次执行同步会因无唯一键而无法 upsert，请先停用同步入口再回滚。

-- 1) 删除唯一索引（按 information_schema 判断存在，避免 DROP INDEX 报错）
SET @has_idx := (
  SELECT COUNT(*) FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'note' AND INDEX_NAME = 'uk_note_memo_name'
);
SET @ddl := IF(
  @has_idx = 1,
  'ALTER TABLE note DROP INDEX uk_note_memo_name',
  'SELECT 1'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 2) 删除生成列 memo_name_key
SET @has_gcol := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'note' AND COLUMN_NAME = 'memo_name_key'
);
SET @ddl := IF(
  @has_gcol = 1,
  'ALTER TABLE note DROP COLUMN memo_name_key',
  'SELECT 1'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 3) 删除同步键 memo_name（本地镜像数据与评论关联本身不删除）
SET @has_col := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'note' AND COLUMN_NAME = 'memo_name'
);
SET @ddl := IF(
  @has_col = 1,
  'ALTER TABLE note DROP COLUMN memo_name',
  'SELECT 1'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
