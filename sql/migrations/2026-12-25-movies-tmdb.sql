SET @movie_changes = (
  SELECT CONCAT_WS(', ',
    IF(COUNT(CASE WHEN column_name = 'tmdb_type' THEN 1 END) = 0, 'ADD COLUMN tmdb_type ENUM(''movie'',''tv'') NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'tmdb_id' THEN 1 END) = 0, 'ADD COLUMN tmdb_id INT UNSIGNED NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'tmdb_rating' THEN 1 END) = 0, 'ADD COLUMN tmdb_rating DECIMAL(4,2) UNSIGNED NULL', NULL),
    IF(COUNT(CASE WHEN column_name = 'metadata_reviewed' THEN 1 END) = 0, 'ADD COLUMN metadata_reviewed TINYINT(1) NOT NULL DEFAULT 0', NULL)
  ) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'movie_record'
);
SET @movie_changes = CONCAT_WS(', ', NULLIF(@movie_changes, ''),
  IF(EXISTS(SELECT 1 FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'movie_record' AND index_name = 'idx_movie_tmdb'), NULL, 'ADD INDEX idx_movie_tmdb (tmdb_type, tmdb_id)'));
SET @movie_sql = IF(@movie_changes = '', 'SELECT 1', CONCAT('ALTER TABLE movie_record ', @movie_changes));
PREPARE movie_upgrade FROM @movie_sql;
EXECUTE movie_upgrade;
DEALLOCATE PREPARE movie_upgrade;
