-- 修正历史足迹照片域名
-- 旧版本把站内 /uploads/ 路径按服务器 SITE_URL 拼成绝对地址，换域名后仍指向旧站。
-- 本语句只还原旧域名下的站内 /uploads/ 路径；外部图床的 http(s) URL 不受影响。
-- 语句幂等：替换后旧域名不再出现，重复执行不会产生二次改动。
UPDATE footprint
SET photos = REGEXP_REPLACE(
  photos,
  'https?://linshi[.]ztgdblog[.]icu/uploads/',
  '/uploads/',
  1,
  0,
  'i'
)
WHERE photos LIKE '%linshi.ztgdblog.icu%'
  AND photos LIKE '%/uploads/%';

-- 复核：执行后应返回 0 行，说明旧域名的站内上传路径已全部清理。
SELECT id, photos FROM footprint
WHERE REGEXP_LIKE(photos, 'https?://linshi[.]ztgdblog[.]icu/uploads/', 'i');
