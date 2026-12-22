-- 碎碎念改为从 memos 同步：note 表新增同步键 memo_name + 唯一索引；重复执行安全（幂等）。
-- 设计说明见 docs/memos-sync-design.md；回滚见 2026-12-17-memos-sync.rollback.sql
--
-- 【关键修正 / 为什么不是直接在 memo_name 上建 UNIQUE】
-- InnoDB 唯一索引允许多个 NULL，但【不允许多个空字符串 ''】。
-- 若按直觉写成 `memo_name VARCHAR(128) NOT NULL DEFAULT ''` + UNIQUE(memo_name)，
-- 则所有 memo_name='' 的历史行（未同步数据）彼此冲突，插入第二条就报 ERROR 1062。
-- 因此采用「生成列 + 唯一索引建在生成列上」的标准做法：
--   memo_name = ''      -> 生成列 memo_name_key = NULLIF('', '') = NULL -> 不参与唯一校验 -> 可重复；
--   memo_name = 'memos/abc' -> 生成列 = 'memos/abc'                -> 唯一 -> ON DUPLICATE KEY UPDATE 生效。
-- 这样既保留用户拍板的 NOT NULL DEFAULT ''，又实现「空串可重复 + 按 name 去重」。

-- 1) 加列 + 生成列：memo_name 列不存在才执行（MySQL 8.4 无 ADD COLUMN IF NOT EXISTS，故用 information_schema + PREPARE）
SET @has_col := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'note' AND COLUMN_NAME = 'memo_name'
);
SET @ddl := IF(
  @has_col = 0,
  'ALTER TABLE note
     ADD COLUMN memo_name VARCHAR(128) NOT NULL DEFAULT '''' COMMENT ''memos 资源名，如 memos/abc；同步 upsert 键'',
     ADD COLUMN memo_name_key VARCHAR(128) GENERATED ALWAYS AS (NULLIF(memo_name, '''')) STORED',
  'SELECT 1'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 2) 唯一索引建在生成列上：索引不存在才加（与加列分开，避免单条 ALTER 引用新列的兼容风险）
SET @has_idx := (
  SELECT COUNT(*) FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'note' AND INDEX_NAME = 'uk_note_memo_name'
);
SET @ddl := IF(
  @has_idx = 0,
  'ALTER TABLE note ADD UNIQUE KEY uk_note_memo_name (memo_name_key)',
  'SELECT 1'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 3) 可选自检：执行后可用下面语句确认结构（不会修改数据）
-- SHOW COLUMNS FROM note LIKE 'memo_name%';
-- SHOW INDEX FROM note WHERE Key_name = 'uk_note_memo_name';
