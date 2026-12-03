-- 阅读专题：新增 book 表 + specialLinks 追加「阅读」入口；重复执行安全。

CREATE TABLE IF NOT EXISTS book (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  title       VARCHAR(200)  NOT NULL COMMENT '书名',
  author      VARCHAR(200)  NOT NULL DEFAULT '' COMMENT '作者',
  finish_date DATE          NOT NULL COMMENT '结束阅读时间',
  douban_url  VARCHAR(500)  NOT NULL DEFAULT '' COMMENT '豆瓣链接',
  article_ids JSON          NULL COMMENT '关联文章 id 数组',
  sort_order  INT           NOT NULL DEFAULT 0,
  created_at  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_finish_date (finish_date DESC, id DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO config (cfg_key, value, type) VALUES
  ('specialLinks', '[{"name":"游戏","url":"/topics/game"},{"name":"阅读","url":"/topics/reading"}]', 'json');

UPDATE config
SET value = CASE
  WHEN value IS NULL OR value = '' OR value = 'null' OR JSON_VALID(value) = 0
    THEN CAST(JSON_ARRAY(CAST(JSON_OBJECT('name', '阅读', 'url', '/topics/reading') AS JSON)) AS CHAR)
  WHEN JSON_SEARCH(value, 'one', '/topics/reading') IS NOT NULL
    THEN value
  ELSE CAST(JSON_ARRAY_APPEND(
    CAST(value AS JSON), '$', CAST(JSON_OBJECT('name', '阅读', 'url', '/topics/reading') AS JSON)
  ) AS CHAR)
END
WHERE cfg_key = 'specialLinks';
