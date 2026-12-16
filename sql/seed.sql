-- ============================================================
-- 站点初始数据（幂等：全部 INSERT IGNORE，重复执行不会产生副本、不覆盖后台已改的配置）
-- 前置条件：已执行 schema.sql
-- ============================================================
USE ztgd_atelier_blog;

-- 站点基础配置。type=json 的 value 必须是合法 JSON 字符串
INSERT IGNORE INTO config (cfg_key, value, type) VALUES
  ('siteName',        'ZTGD 的小窝',                                          'string'),
  ('siteNameJp',      'ZTGD の小窝',                                          'string'),
  ('siteNameSub',     '錬金術士のノート',                                       'string'),
  ('avatarUrl',       '',                                                     'string'),
  ('avatarRing',      '1',                                                    'boolean'),
  ('verticalSlogan',  '不思議と出逢う、夢を見た。',                                'string'),
  ('introZh',         '这里存放一些不成体系的记录：工作、读书、路上，以及偶尔的胡思乱想。',   'string'),
  ('introJp',         '不思議と出逢い、夢を見る。紙と墨の小さな工房へようこそ。',        'string'),
  ('since',           '2021',                                                 'number'),
  ('skills',          '["前端开发","纸品收藏","读书","摄影","胡思乱想"]',            'json'),
  ('contacts',        '[{"label":"GITHUB","url":"https://github.com/","text":"ZTGD"},{"label":"EMAIL","url":"mailto:hello@example.com","text":"hello@example.com"}]', 'json'),
  ('nowReading',      '{"title":"等待新的一本书","author":"——","cover":""}',         'json'),
  ('specialLinks',    '[{"name":"游戏","url":"/topics/game"},{"name":"故事","url":"/topics/story"},{"name":"加密文章","url":"/topics/encrypted"}]', 'json'),
  ('notice',          '',                                                     'string'),
  ('rssUrl',          '/rss.xml',                                             'string'),
  ('githubUrl',       'https://github.com/',                                  'string'),
  ('footerText',      '与不可思议相逢，做了一个梦',                               'string'),
  -- 页脚备案区：运行天数起算日 + 版权行 + 三个可点击备案号及其查询地址
  ('sinceDate',       '2024-05-07',                                              'string'),
  ('copyrightLine',   '© 2009-2019 Aliyun.com 版权所有',                         'string'),
  ('policeBeian',     '苏公网安备32068202000631号',                               'string'),
  ('policeBeianUrl',  'https://beian.mps.gov.cn/',                               'string'),
  ('mengIcp',         '萌ICP备20251118号',                                       'string'),
  ('mengIcpUrl',      'https://beian.miit.gov.cn/',                              'string'),
  ('icpBeian',        '苏ICP备2024141506号-1',                                   'string'),
  ('icpBeianUrl',     'https://beian.miit.gov.cn/',                              'string'),
  -- 旧链映射：middleware/legacy.js 读取后生成 301。占位符由中间件解释，不是真实 URL
  ('legacy_redirects','{"/feed/":"/rss.xml","/category/<slug>/feed":"/rss.xml","/shuoshuo":"/notes","/posts":"/articles","/categories":"/articles"}', 'json'),
  ('tiandituTk',       '',                                                     'string'),
  ('footprintCategories', '["旅行","城市漫步","展览","读书","摄影"]',                'json');

-- 占位分类（设计稿"5 个分类"）。uk_slug 保证幂等：重复执行不会新增副本
INSERT IGNORE INTO category (name, slug, description, sort_order) VALUES
  ('生活随笔', 'life',       '日常里的小小记录', 10),
  ('读书笔记', 'reading',    '读过与想读的书',   20),
  ('前端手记', 'frontend',   '代码与造物',       30),
  ('旅途见闻', 'travel',     '在路上',           40),
  ('胡思乱想', 'misc',       '不成体系的念头',   50);

-- 占位标签
INSERT IGNORE INTO tag (name, slug) VALUES
  ('日常',   'daily'),
  ('前端',   'frontend'),
  ('读书',   'book'),
  ('旅行',   'trip'),
  ('笔记',   'note');

-- 友链不做占位：link 表无 url 唯一键，重复执行 seed 会产生副本。
-- 真实友链由后台「友链管理」页写入。
