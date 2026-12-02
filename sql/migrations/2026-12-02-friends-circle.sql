SET @has_max_posts := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'link' AND COLUMN_NAME = 'max_posts'
);
SET @add_max_posts := IF(
  @has_max_posts = 0,
  'ALTER TABLE link ADD COLUMN max_posts SMALLINT UNSIGNED NOT NULL DEFAULT 5 AFTER rss_url',
  'SELECT 1'
);
PREPARE stmt_max_posts FROM @add_max_posts;
EXECUTE stmt_max_posts;
DEALLOCATE PREPARE stmt_max_posts;

CREATE TABLE IF NOT EXISTS friend_post (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  link_id      BIGINT UNSIGNED NOT NULL,
  title        VARCHAR(300) NOT NULL,
  url          VARCHAR(500) NOT NULL,
  summary      VARCHAR(500) NOT NULL DEFAULT '',
  published_at DATETIME NOT NULL,
  fetched_at   DATETIME NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uk_link_url (link_id, url),
  KEY idx_pub (published_at DESC),
  KEY idx_link_pub (link_id, published_at DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
