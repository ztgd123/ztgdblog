-- 修正历史 RSS 入口域名
-- 旧版本把站内 rssUrl 按服务器 SITE_URL 写成旧域名绝对地址，换域名后菜单和侧栏仍指向旧站。
-- 只处理 config 表中指向本站 RSS 路径的绝对地址；link.rss_url 是外部友链订阅源，不在此处理。
-- 语句幂等：替换为相对路径后旧域名不再出现，重复执行不会产生二次改动。
UPDATE config
SET value = '/rss.xml'
WHERE cfg_key IN ('rssUrl', 'rss_url')
  AND value REGEXP '^https?://(linshi[.]ztgdblog[.]icu|www[.]ztgdblog[.]icu|ztgdblog[.]icu)(:[0-9]{1,5})?/(rss[.]xml|feed/)([?#].*)?$';

-- 复核：执行后应返回 0 行，说明站内 RSS 入口已不再绑定旧域名。
SELECT cfg_key, value FROM config
WHERE cfg_key IN ('rssUrl', 'rss_url')
  AND value LIKE '%ztgdblog.icu%';
