CREATE TABLE IF NOT EXISTS movie_state (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  revision BIGINT UNSIGNED NOT NULL DEFAULT 0,
  initialized TINYINT(1) NOT NULL DEFAULT 0,
  imported_at DATETIME NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS movie_category (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(32) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_movie_category_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS movie_record (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  category_id BIGINT UNSIGNED NOT NULL,
  article_id BIGINT UNSIGNED NULL,
  title VARCHAR(180) NOT NULL,
  tmdb_type ENUM('movie','tv') NULL,
  tmdb_id INT UNSIGNED NULL,
  metadata_reviewed TINYINT(1) NOT NULL DEFAULT 0,
  poster VARCHAR(512) NOT NULL DEFAULT '',
  release_year SMALLINT UNSIGNED NULL,
  tmdb_rating DECIMAL(4,2) UNSIGNED NULL,
  genre VARCHAR(200) NOT NULL DEFAULT '',
  director VARCHAR(500) NOT NULL DEFAULT '',
  actors VARCHAR(1600) NOT NULL DEFAULT '',
  summary TEXT NOT NULL,
  watched DATE NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_movie_category (category_id, id),
  KEY idx_movie_article (article_id),
  KEY idx_movie_tmdb (tmdb_type, tmdb_id),
  CONSTRAINT fk_movie_category FOREIGN KEY (category_id) REFERENCES movie_category(id) ON DELETE RESTRICT,
  CONSTRAINT fk_movie_article FOREIGN KEY (article_id) REFERENCES article(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

START TRANSACTION;
INSERT INTO movie_state (id) VALUES (1) ON DUPLICATE KEY UPDATE id = 1;
INSERT INTO movie_category (name)
SELECT defaults_list.name FROM (
  SELECT 1 AS pos, '纪录片' AS name UNION ALL SELECT 2, '电视剧' UNION ALL SELECT 3, '动漫' UNION ALL SELECT 4, '电影'
) AS defaults_list JOIN movie_state s ON s.id = 1 AND s.initialized = 0
WHERE NOT EXISTS (SELECT 1 FROM (SELECT COUNT(*) AS total FROM movie_category) AS existing WHERE total > 0)
ORDER BY defaults_list.pos;
UPDATE movie_state SET initialized = 1 WHERE id = 1;
COMMIT;
