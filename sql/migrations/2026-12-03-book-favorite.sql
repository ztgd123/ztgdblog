-- 阅读专题：为 book 表追加「本年最爱」标记；重复执行安全，只加这一列。

SET @atblog_col_exists = (
  SELECT COUNT(*)
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'book'
    AND COLUMN_NAME = 'is_favorite'
);

SET @atblog_sql = IF(
  @atblog_col_exists = 0,
  'ALTER TABLE `book` ADD COLUMN `is_favorite` TINYINT(1) NOT NULL DEFAULT 0 COMMENT ''本年最爱标记''',
  'SELECT 1'
);

PREPARE atblog_stmt FROM @atblog_sql;
EXECUTE atblog_stmt;
DEALLOCATE PREPARE atblog_stmt;
