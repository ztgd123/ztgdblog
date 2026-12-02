CREATE TABLE IF NOT EXISTS footprint (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  place_name  VARCHAR(200)  NOT NULL,
  visit_date  DATE          NOT NULL,
  city        VARCHAR(100)  NOT NULL DEFAULT '',
  category    VARCHAR(50)   NOT NULL DEFAULT '',
  photos      TEXT          NULL,
  reason      TEXT          NULL,
  latitude    DECIMAL(10,7) NOT NULL,
  longitude   DECIMAL(10,7) NOT NULL,
  sort_order  INT           NOT NULL DEFAULT 0,
  created_at  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_sort_date (sort_order, visit_date DESC, id DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO config (cfg_key, value, type) VALUES
  ('tiandituTk', '', 'string'),
  ('footprintCategories', '["旅行","城市漫步","展览","读书","摄影"]', 'json');
