-- 相册：album + album_item 两张表；重复执行安全。
-- 回滚见 sql/migrations/2026-12-22-albums.rollback.sql

CREATE TABLE IF NOT EXISTS album (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  title       VARCHAR(120)    NOT NULL,
  description VARCHAR(500)    NOT NULL DEFAULT '',
  sort_order  INT             NOT NULL DEFAULT 0,
  created_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_sort (sort_order, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS album_item (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  album_id    BIGINT UNSIGNED NOT NULL,
  image_url   VARCHAR(1000)   NOT NULL,
  description VARCHAR(500)    NOT NULL DEFAULT '',
  created_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '上传时间（UTC），创建后不可修改',
  PRIMARY KEY (id),
  KEY idx_album_time (album_id, created_at DESC, id DESC),
  CONSTRAINT fk_album_item_album FOREIGN KEY (album_id) REFERENCES album (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
