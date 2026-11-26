-- 友链申请流程：新增 RSS 地址，扩展状态到「待审核 / 已拒绝」
-- 建议在库上先备份 link 表；本脚本只做加法与枚举扩展，不改动已有行的数据。
-- rss_url 列存在时跳过添加，重复执行安全；status 的 MODIFY 本身可重复执行。

SET @has_rss := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'link' AND COLUMN_NAME = 'rss_url'
);
SET @add_rss := IF(
  @has_rss = 0,
  'ALTER TABLE link ADD COLUMN rss_url VARCHAR(500) NOT NULL DEFAULT '''' AFTER logo_url',
  'SELECT 1'
);
PREPARE stmt FROM @add_rss;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

ALTER TABLE link
  MODIFY COLUMN status ENUM('pending', 'active', 'hidden', 'rejected') NOT NULL DEFAULT 'active';
