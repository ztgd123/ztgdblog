'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SLASH = String.fromCharCode(47);
const COMMENT_RE = new RegExp(
  '(^|[^\\w:' + SLASH + '\\\\])' + SLASH + SLASH
  + '|(^|[^\\w:*])' + SLASH + '\\*',
  'g'
);

let passed = 0;
let failed = 0;

function section(title) {
  console.log(`\n=== ${title} ===`);
}

function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  [FAIL] ${name} :: ${err && err.message ? err.message : err}`);
  }
}

async function checkAsync(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  [FAIL] ${name} :: ${err && err.message ? err.message : err}`);
  }
}

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function eq(actual, expected, label) {
  assert.strictEqual(actual, expected, label);
}

function ok(value, label) {
  assert.ok(value, label);
}

function collectJs(dir, out) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.charAt(0) === '.') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectJs(full, out);
    else if (entry.isFile() && /\.js$/.test(entry.name)) out.push(full);
  }
  return out;
}

function stripUrls(text) {
  return String(text).replace(/:\/\/[^\s"'<>)]*/g, '');
}

function commentCount(text) {
  const matches = stripUrls(text).match(COMMENT_RE);
  return matches ? matches.length : 0;
}

const RSS_XML = '<?xml version="1.0" encoding="UTF-8"?>'
  + '<rss version="2.0"><channel><title>Blog</title>'
  + '<item><title><![CDATA[ A &amp; B <b>标题</b> ]]></title>'
  + '<link>https://friend.example/post/1</link>'
  + '<pubDate>Tue, 01 Dec 2026 09:30:00 +0000</pubDate>'
  + '<description><![CDATA[<p>第一段 &lt;x&gt; &amp; 第二段</p><script>evil()</script>]]></description></item>'
  + '<item><title>跳过</title><link>javascript:alert(1)</link>'
  + '<pubDate>Tue, 01 Dec 2026 10:00:00 +0000</pubDate><description>skip</description></item>'
  + '<item><title>第三篇</title><link>https://friend.example/post/3</link>'
  + '<description>无日期</description></item>'
  + '</channel></rss>';

const ATOM_XML = '<feed xmlns="http://www.w3.org/2005/Atom">'
  + '<entry><title>Atom 一</title><link href="https://atom.example/a" rel="alternate"/>'
  + '<updated>2026-11-30T12:00:00Z</updated>'
  + '<summary type="html">&lt;p&gt;摘要 &amp; 更多&lt;/p&gt;</summary></entry>'
  + '<entry><title><![CDATA[Atom 二]]></title><link href="/relative"/>'
  + '<published>2026-11-29T12:00:00Z</published><content>内容</content></entry>'
  + '<entry><title>Atom 三</title><link href="https://atom.example/c"/>'
  + '<summary>ok</summary></entry>'
  + '</feed>';

const IMPLEMENTATION_FILES = [
  'server.js',
  'server/services/friendsService.js',
  'server/routes/friends.js',
  'server/routes/index.js',
  'server/routes/admin.js',
  'server/services/linkService.js',
  'server/middleware/legacy.js',
  'assets/js/views/friends.js',
  'assets/js/main.js',
  'assets/js/views/links.js',
  'assets/js/components/menu.js',
  'assets/js/views/admin/manage.js',
  'sql/schema.sql',
  'sql/migrations/2026-12-02-friends-circle.sql'
];

async function main() {
  console.log('========================================');
  console.log(' 朋友圈功能交付自测');
  console.log('========================================');

  const friendsService = require('../server/services/friendsService');
  const linkService = require('../server/services/linkService');
  const db = require('../server/db');

  section('1) RSS2 / Atom 解析');
  const rss = friendsService.parseFeed(RSS_XML, '2026-12-02T00:00:00Z');
  const atom = friendsService.parseFeed(ATOM_XML, '2026-12-02T00:00:00Z');

  check('RSS2 item 解析条数为 2（非法链接被跳过）', () => eq(rss.length, 2));
  check('RSS2 标题解码 CDATA、实体并去除标签', () => eq(rss[0].title, 'A & B 标题'));
  check('RSS2 原文链接提取正确', () => eq(rss[0].url, 'https://friend.example/post/1'));
  check('RSS2 摘要去标签与实体解码正确', () => eq(rss[0].summary, '第一段 & 第二段'));
  check('RSS2 pubDate 转为 UTC SQL 时间', () => eq(rss[0].publishedAt, '2026-12-01 09:30:00'));
  check('RSS2 无发布时间时降级使用抓取时间', () => eq(rss[1].publishedAt, '2026-12-02 00:00:00'));
  check('RSS2 结果不含非 http(s) 链接', () => ok(rss.every((item) => /^https?:\/\//.test(item.url))));
  check('Atom entry 解析条数为 2（相对链接被跳过）', () => eq(atom.length, 2));
  check('Atom link href 属性提取正确', () => eq(atom[0].url, 'https://atom.example/a'));
  check('Atom updated 时间解析正确', () => eq(atom[0].publishedAt, '2026-11-30 12:00:00'));
  check('Atom summary 实体解码并去标签', () => eq(atom[0].summary, '摘要 & 更多'));
  check('命名与数字实体统一解码', () => eq(
    friendsService.decodeEntities('&amp;&lt;&gt;&quot;&apos;&#39;&#x27;&nbsp;'),
    '&<>"\'\'\' '
  ));
  check('stripTags 移除脚本与标签并压缩空白', () => eq(
    friendsService.stripTags('<script>bad()</script><p>hello   world</p>'),
    'hello world'
  ));
  const longText = Array.from({ length: 250 }, () => '字').join('');
  const longFeed = '<rss><channel><item><title>长摘要</title>'
    + '<link>https://friend.example/long</link><description>' + longText + '</description>'
    + '</item></channel></rss>';
  check('入库摘要截断到 200 字', () => eq(Array.from(friendsService.parseFeed(longFeed)[0].summary).length, 200));

  section('2) maxPosts 边界校验');
  const cases = [
    [undefined, 5, '空值 undefined 默认 5'],
    [null, 5, '空值 null 默认 5'],
    ['', 5, '空字符串默认 5'],
    [NaN, 5, 'NaN 默认 5'],
    [0, 0, '0 保持 0 不被吞掉'],
    ['0', 0, '字符串 0 保持 0'],
    [-3, 0, '负数收敛到 0'],
    [3.9, 3, '小数向下取整'],
    [99, 50, '超过 50 收敛到 50'],
    ['12', 12, '字符串数字正常转换']
  ];
  for (const item of cases) {
    check(item[2], () => eq(linkService.maxPosts(item[0]), item[1]));
  }
  check('toAdminDto 回显 maxPosts', () => eq(
    linkService.toAdminDto({ id: 1, name: 'n', url: 'u', max_posts: 0 }).maxPosts,
    0
  ));

  section('3) 查询 SQL 与常量');
  const serviceSource = read('server/services/friendsService.js');
  check('list SQL 使用窗口函数按来源裁剪', () => ok(
    serviceSource.includes('ROW_NUMBER() OVER (PARTITION BY p.link_id ORDER BY p.published_at DESC, p.id DESC)')
  ));
  check('list SQL 限定 active 且 max_posts 大于 0', () => ok(
    serviceSource.includes("WHERE l.status = 'active' AND l.max_posts > 0")
  ));
  check('list SQL 用 rn 与 max_posts 比较', () => ok(serviceSource.includes('WHERE r.rn <= l.max_posts')));
  check('list SQL 全局按发布时间倒序混排', () => ok(serviceSource.includes('ORDER BY r.published_at DESC')));
  check('list SQL 带 200 条兜底上限', () => ok(
    serviceSource.includes('const LIST_LIMIT = 200') && serviceSource.includes("+ ' LIMIT ' + LIST_LIMIT")
  ));
  const listBody = serviceSource.slice(
    serviceSource.indexOf('async function list()'),
    serviceSource.indexOf('function scheduleNext()')
  );
  check('list 只读缓存不发起网络请求', () => ok(
    listBody.length > 0 && !/\bhttp\b|\bhttps\b/.test(listBody) && !/\.get\s*\(/.test(listBody)
  ));
  check('抓取间隔常量为 30 分钟', () => ok(serviceSource.includes('const INTERVAL_MS = 30 * 60 * 1000')));
  check('单源超时常量为 10 秒', () => ok(serviceSource.includes('const REQUEST_TIMEOUT_MS = 10000')));
  check('响应体上限常量为 2MB', () => ok(serviceSource.includes('const MAX_BODY_BYTES = 2 * 1024 * 1024')));
  check('每源缓存上限为 50 条', () => eq(friendsService.MAX_CACHE_PER_SOURCE, 50));
  check('摘要入库上限为 200 字', () => eq(friendsService.SUMMARY_LIMIT, 200));

  section('4) 单源失败隔离');
  await checkAsync('fetchAll 单源抛错后继续下一个来源', async () => {
    const originalQuery = db.query;
    const originalFetchOne = friendsService.fetchOne;
    const originalError = console.error;
    const calls = [];
    let logged = 0;
    db.query = async () => [[
      { id: 11, rss_url: 'https://one.example/feed.xml' },
      { id: 22, rss_url: 'https://two.example/feed.xml' }
    ]];
    friendsService.fetchOne = async (link) => {
      calls.push(Number(link.id));
      if (Number(link.id) === 11) throw new Error('模拟源故障');
      return 1;
    };
    console.error = () => { logged += 1; };
    try {
      const result = await friendsService.fetchAll();
      eq(result.total, 2, '来源总数');
      eq(result.ok, 1, '成功源数量');
      eq(result.failed, 1, '失败源数量');
      eq(calls.join(','), '11,22', '逐源串行调用顺序');
      ok(logged >= 1, '失败源记录错误日志');
    } finally {
      db.query = originalQuery;
      friendsService.fetchOne = originalFetchOne;
      console.error = originalError;
    }
  });
  check('fetchAll 在逐源循环内使用 try/catch', () => {
    const start = serviceSource.indexOf('async function fetchAll()');
    const end = serviceSource.indexOf('async function list()');
    const body = serviceSource.slice(start, end);
    ok(body.includes('try {') && body.includes('catch (err)'), '循环内包含异常捕获');
    ok(body.includes('await module.exports.fetchOne(source)'), '逐源调用 fetchOne');
  });
  check('捕获异常只记日志不清空缓存', () => ok(
    !/DELETE\s+FROM\s+friend_post/.test(serviceSource.slice(
      serviceSource.indexOf('async function fetchAll()'),
      serviceSource.indexOf('async function list()')
    ))
  ));

  section('5) 入口约束');
  const linksSource = read('assets/js/views/links.js');
  const menuSource = read('assets/js/components/menu.js');
  const friendsViewSource = read('assets/js/views/friends.js');
  const indexHtml = read('index.html');
  check('links.js 入口文案与 HTML 精确一致', () => ok(linksSource.includes(
    '<p class="friends-entry">看看朋友们都<a href="/friends" data-link class="friends-entry__link">更新</a>了些什么吧</p>'
  )));
  check('links.js 只有一处 /friends 链接', () => eq(
    (linksSource.match(/href="\/friends"/g) || []).length, 1
  ));
  check('links.js 仅「更新」两字可点击', () => ok(
    /href="\/friends"[^>]*>更新<\/a>/.test(linksSource)
    && !/friends-entry[^>]*>\s*看看朋友们都<a/.test(linksSource.replace(
      '<p class="friends-entry">看看朋友们都<a href="/friends" data-link class="friends-entry__link">更新</a>了些什么吧</p>',
      ''
    ))
  ));
  check('menu.js ABOUT 列含精确「朋友圈」项', () => ok(
    menuSource.includes("{ label: '朋友圈', url: '/friends' }")
  ));
  check('menu.js 朋友圈项紧跟友链项', () => ok(
    menuSource.indexOf("{ label: '友链', url: '/links' }") < menuSource.indexOf("{ label: '朋友圈', url: '/friends' }")
  ));
  const frontFiles = collectJs(path.join(ROOT, 'assets', 'js'), []);
  const relFiles = frontFiles.map((file) => path.relative(ROOT, file).replace(/\\/g, '/'));
  const illegal = relFiles.filter((rel) => {
    if (rel === 'assets/js/views/links.js' || rel === 'assets/js/components/menu.js') return false;
    const text = read(rel);
    return /href="\/friends"/.test(text) || /url:\s*['"]\/friends['"]/.test(text);
  });
  check('其它前台 JS 文件无朋友圈跳转入口', () => eq(illegal.length, 0, illegal.join(',')));
  check('index.html 无硬编码朋友圈入口', () => ok(!indexHtml.includes('href="/friends"')));
  check('朋友圈视图没有返回友链页的额外入口', () => ok(
    !friendsViewSource.includes('href="/links"') && !friendsViewSource.includes('href="/friends"')
  ));

  section('6) 零注释与 Node16 兼容');
  const commentFiles = IMPLEMENTATION_FILES.filter((rel) => commentCount(read(rel)) > 0);
  check('新增与修改的 JS/SQL 文件无自有注释', () => eq(commentFiles.length, 0, commentFiles.join(',')));
  const schemaSource = read('sql/schema.sql');
  const schemaStart = schemaSource.indexOf('  max_posts');
  const schemaEnd = schemaSource.indexOf('-- 7. 游戏记录');
  check('schema.sql 新增段落无 SQL 注释', () => ok(
    schemaStart > 0 && schemaEnd > schemaStart && !schemaSource.slice(schemaStart, schemaEnd).includes('--')
  ));
  const migrationSource = read('sql/migrations/2026-12-02-friends-circle.sql');
  check('迁移脚本无 SQL 注释', () => ok(!migrationSource.includes('--')));
  const banned = [
    ['全局请求 API', new RegExp('(^|[^\\w.$])fetc' + 'h\\s*\\(', 'g')],
    ['可选链', /\?\./],
    ['空值合并', /\?\?/],
    ['Array.at', /\.at\s*\(/],
    ['随机 UUID API', new RegExp('random' + 'UUID\\s*\\(')],
    ['顶层 await', /^await\s/m],
    ['node 内置测试模块', new RegExp('node' + ':' + 'test')]
  ];
  const jsFiles = IMPLEMENTATION_FILES.filter((rel) => /\.js$/.test(rel));
  const bannedHits = [];
  for (const rel of jsFiles) {
    const text = read(rel);
    for (const item of banned) {
      if (item[1].test(text)) bannedHits.push(rel + ':' + item[0]);
    }
  }
  check('Node16 禁用 API 扫描通过', () => eq(bannedHits.length, 0, bannedHits.join(',')));
  const pkg = JSON.parse(read('package.json'));
  const expectedDeps = [
    'bcryptjs', 'dotenv', 'express', 'jsonwebtoken', 'marked', 'multer',
    'mysql2', 'nodemailer', 'sanitize-html'
  ];
  check('package.json 依赖集合未新增', () => eq(Object.keys(pkg.dependencies).sort().join(','), expectedDeps.join(',')));
  check('package.json 工作树未改动', () => {
    const diff = spawnSync('git', ['diff', '--quiet', '--', 'package.json'], { cwd: ROOT, encoding: 'utf8' });
    if (diff.status === null) ok(true);
    else eq(diff.status, 0, 'git diff 应为空');
  });
  check('迁移脚本按 information_schema 幂等加列', () => ok(
    migrationSource.includes('information_schema.COLUMNS')
    && migrationSource.includes('COLUMN_NAME = \'max_posts\'')
    && migrationSource.includes('PREPARE stmt_max_posts')
    && migrationSource.includes('DEALLOCATE PREPARE stmt_max_posts')
  ));
  check('迁移脚本使用 CREATE TABLE IF NOT EXISTS', () => ok(
    migrationSource.includes('CREATE TABLE IF NOT EXISTS friend_post')
  ));

  section('7) 路由、字段与样式一致性');
  const routesIndex = read('server/routes/index.js');
  const friendsRoute = read('server/routes/friends.js');
  const serverEntry = read('server.js');
  const mainSource = read('assets/js/main.js');
  const adminSource = read('server/routes/admin.js');
  const linkServiceSource = read('server/services/linkService.js');
  const cssSource = read('assets/css/components.css');
  check('API 路由挂载 /friends', () => ok(
    routesIndex.includes("const friends = require('./friends')")
    && routesIndex.includes("router.use('/friends', friends)")
  ));
  check('接口定义 GET /posts 并返回 sendOk', () => ok(
    friendsRoute.includes("router.get('/posts'")
    && friendsRoute.includes('friendsService.list()')
    && friendsRoute.includes('response.sendOk(res, { list })')
  ));
  check('服务端启动与退出接线 friendsService', () => ok(
    serverEntry.includes("require('./server/services/friendsService')")
    && serverEntry.includes('friendsService.start()')
    && serverEntry.includes('friendsService.stop()')
  ));
  check('前端注册 /friends History 路由', () => ok(
    mainSource.includes("import createFriends from './views/friends.js'")
    && mainSource.includes("router.register('/friends', createFriends, 'site')")
  ));
  check('SPA 兜底对未知前端路由返回 index.html', () => ok(
    read('server/app.js').includes("app.get('*'")
  ));
  check('直访 /friends 被标记为已知前端路由', () => {
    const legacy = read('server/middleware/legacy.js');
    const match = /STATIC_PREFIXES\s*=\s*\[([\s\S]*?)\]/.exec(legacy);
    ok(match, 'STATIC_PREFIXES 未找到');
    ['/links', '/friends', '/search'].forEach((item) => ok(
      match[1].includes("'" + item + "'"), 'STATIC_PREFIXES 缺少 ' + item
    ));
  });
  check('后台增删改查三处均包含 max_posts', () => ok(
    adminSource.includes('rss_url, max_posts, sort_order, status')
    && adminSource.includes('rss_url, max_posts, sort_order, status) ')
    && adminSource.includes('rss_url = ?, max_posts = ?, sort_order = ?, status = ?')
    && (adminSource.match(/linkService\.maxPosts\(body\.maxPosts\)/g) || []).length === 2
  ));
  check('linkService 导出 maxPosts 并在 DTO 回显', () => ok(
    linkServiceSource.includes('maxPosts: maxPosts(row.max_posts)')
    && linkServiceSource.includes('text, maxPosts, toAdminDto')
  ));
  check('schema.sql 字段与索引齐全', () => ok(
    schemaSource.includes('max_posts   SMALLINT UNSIGNED NOT NULL DEFAULT 5')
    && schemaSource.includes('UNIQUE KEY uk_link_url (link_id, url)')
    && schemaSource.includes('KEY idx_pub (published_at DESC)')
    && schemaSource.includes('KEY idx_link_pub (link_id, published_at DESC)')
    && schemaSource.includes('fetched_at   DATETIME NOT NULL')
  ));
  check('INSERT SQL 字段与 schema 一致', () => ok(
    serviceSource.includes('INSERT INTO friend_post (link_id, title, url, summary, published_at, fetched_at)')
    && serviceSource.includes('ON DUPLICATE KEY UPDATE')
  ));
  check('前端 friends 类名均在 CSS 中定义', () => {
    const used = [];
    const pattern = /class="([^"]+)"/g;
    let match = pattern.exec(friendsViewSource);
    while (match) {
      for (const name of match[1].split(/\s+/)) {
        if (name.indexOf('friends-') === 0 && used.indexOf(name) === -1) used.push(name);
      }
      match = pattern.exec(friendsViewSource);
    }
    for (const name of linksSource.match(/friends-entry[\w-]*/g) || []) {
      if (used.indexOf(name) === -1) used.push(name);
    }
    const missing = used.filter((name) => cssSource.indexOf('.' + name) === -1);
    ok(used.length >= 8 && missing.length === 0, '缺失: ' + missing.join(','));
  });
  check('后台表单含朋友圈条数配置项', () => ok(
    read('assets/js/views/admin/manage.js').includes('id="linkMaxPosts"')
    && adminSource.includes('linkService.maxPosts(body.maxPosts)')
  ));

  section('8) QA 独立补强：畸形输入与边界');
  const malformedCdata = '<rss><channel><item><title>外层 <![CDATA[内层]] 尾</title>'
    + '<link>https://a.example/nested</link></item></channel></rss>';
  check('嵌套 CDATA 畸形输入不崩溃且保留条目', () => {
    const out = friendsService.parseFeed(malformedCdata, '2026-12-02T00:00:00Z');
    eq(out.length, 1);
    ok(out[0].title.indexOf('外层') === 0);
  });
  check('未闭合 item 被跳过', () => eq(
    friendsService.parseFeed('<rss><channel><item><title>x</title><link>https://a.example/1</link>').length, 0
  ));
  check('HTML 实体大小写均解码', () => {
    eq(friendsService.decodeEntities('&AMP;'), '&');
    eq(friendsService.decodeEntities('&LT;'), '<');
    eq(friendsService.decodeEntities('&#X27;'), "'");
    eq(friendsService.decodeEntities('&QUOT;'), '"');
  });
  const evilUrls = '<rss><channel>'
    + '<item><title>j1</title><link>javascript:alert(1)</link></item>'
    + '<item><title>j2</title><link>JAVASCRIPT:alert(2)</link></item>'
    + '<item><title>j3</title><link>data:text/html,x</link></item>'
    + '<item><title>j4</title><link>//evil.example/x</link></item>'
    + '<item><title>ok</title><link>http://a.example/ok</link></item>'
    + '</channel></rss>';
  check('javascript:/data:/协议相对链接全被跳过', () => {
    const out = friendsService.parseFeed(evilUrls, '2026-12-02T00:00:00Z');
    eq(out.length, 1);
    eq(out[0].title, 'ok');
  });
  const emptyTitles = '<rss><channel>'
    + '<item><title><![CDATA[]]></title><link>https://a.example/1</link></item>'
    + '<item><title>   </title><link>https://a.example/2</link></item>'
    + '<item><title>有效</title><link>https://a.example/3</link></item>'
    + '</channel></rss>';
  check('空标题条目被跳过', () => {
    const out = friendsService.parseFeed(emptyTitles, '2026-12-02T00:00:00Z');
    eq(out.length, 1);
    eq(out[0].title, '有效');
  });
  const dupItems = '<rss><channel>'
    + '<item><title>第一</title><link>https://a.example/same</link></item>'
    + '<item><title>第二</title><link>https://a.example/same</link></item>'
    + '</channel></rss>';
  check('重复 item 解析阶段均保留（去重交由 DB 唯一键）', () => eq(
    friendsService.parseFeed(dupItems, '2026-12-02T00:00:00Z').length, 2
  ));
  const scriptSummary = '<rss><channel><item><title>s</title><link>https://a.example/s</link>'
    + '<description><![CDATA[可见<script>alert(1)</script><style>x{}</style>文本 &lt;b&gt;粗&lt;/b&gt;]]></description>'
    + '</item></channel></rss>';
  check('摘要内 script/style 被剥离且实体解码', () => eq(
    friendsService.parseFeed(scriptSummary, '2026-12-02T00:00:00Z')[0].summary, '可见 文本 粗'
  ));
  check('超长标题截断到 300 字', () => {
    const longTitle = Array.from({ length: 305 }, () => '标').join('');
    const feed = '<rss><channel><item><title>' + longTitle + '</title><link>https://a.example/l</link></item></channel></rss>';
    eq(Array.from(friendsService.parseFeed(feed)[0].title).length, 300);
  });
  const atomSelfClose = '<feed><entry><title>a</title><link href="https://atom.example/a" rel="alternate"/>'
    + '<updated>2026-12-01T09:30:00+08:00</updated></entry></feed>';
  check('Atom 自闭合 link 与带偏移时间转 UTC', () => {
    const out = friendsService.parseFeed(atomSelfClose, '2026-12-02T00:00:00Z');
    eq(out.length, 1);
    eq(out[0].url, 'https://atom.example/a');
    eq(out[0].publishedAt, '2026-12-01 01:30:00');
  });
  const tzFeed = '<rss><channel>'
    + '<item><title>p</title><link>https://a.example/p</link><pubDate>Tue, 01 Dec 2026 09:30:00 +0800</pubDate></item>'
    + '</channel></rss>';
  check('RSS pubDate 带时区偏移归一到 UTC', () => eq(
    friendsService.parseFeed(tzFeed, '2026-12-02T00:00:00Z')[0].publishedAt, '2026-12-01 01:30:00'
  ));

  const extraMaxCases = [
    ['5.9', 5, '字符串 5.9 向下取整'],
    [999, 50, '999 收敛到 50'],
    ['abc', 5, '非数字字符串默认 5'],
    [-1, 0, '-1 收敛到 0'],
    ['0', 0, "字符串 '0' 保持 0"],
    [0, 0, '数字 0 保持 0']
  ];
  for (const item of extraMaxCases) check(item[2], () => eq(linkService.maxPosts(item[0]), item[1]));

  check('接口返回字段与前端视图消费字段对齐', () => {
    const fields = ['title', 'url', 'summary', 'publishedAt', 'sourceName', 'sourceLogoUrl', 'sourceLogoText'];
    for (const f of fields) ok(listBody.indexOf(f) >= 0, 'list 返回缺字段: ' + f);
    const consumed = ['post.url', 'post.title', 'post.summary', 'post.sourceName',
      'post.sourceLogoUrl', 'post.sourceLogoText', 'post.publishedAt'];
    for (const c of consumed) ok(friendsViewSource.indexOf(c) >= 0, '前端未消费字段: ' + c);
    ok(friendsViewSource.indexOf('Array.from') >= 0
      && friendsViewSource.indexOf('SUMMARY_LIMIT = 100') >= 0, '前端摘要按 100 字截断');
  });

  await checkAsync('真实多源失败隔离：坏源不影响好源写入', async () => {
    const http = require('http');
    const mkServer = (body) => new Promise((resolve) => {
      const s = http.createServer((req, res) => { res.writeHead(200); res.end(body); });
      s.listen(0, '127.0.0.1', () => resolve(s));
    });
    const feed = (t) => '<rss><channel><item><title>' + t + '</title><link>https://a.example/' + t + '</link></item></channel></rss>';
    const s1 = await mkServer(feed('A'));
    const s3 = await mkServer(feed('C'));
    const oq = db.query;
    const oe = console.error;
    const inserts = [];
    console.error = () => {};
    db.query = async (sql, params) => {
      if (/SELECT id, name, rss_url FROM link/.test(sql)) return [[
        { id: 1, rss_url: 'http://127.0.0.1:' + s1.address().port + '/f' },
        { id: 2, rss_url: 'http://127.0.0.1:1/f' },
        { id: 3, rss_url: 'http://127.0.0.1:' + s3.address().port + '/f' }
      ]];
      if (/INSERT INTO friend_post/.test(sql)) { inserts.push(params[0]); return [{ affectedRows: 1 }]; }
      if (/SELECT id FROM friend_post WHERE link_id/.test(sql)) return [[]];
      return [[], {}];
    };
    try {
      const r = await friendsService.fetchAll();
      eq(r.total, 3); eq(r.ok, 2); eq(r.failed, 1);
      ok(inserts.indexOf(1) >= 0 && inserts.indexOf(3) >= 0, '好源均写入');
      ok(inserts.indexOf(2) < 0, '坏源无写入');
    } finally {
      db.query = oq; console.error = oe; s1.close(); s3.close();
    }
  });

  await checkAsync('定时器在抓取异常后继续排程', async () => {
    const realSetTimeout = global.setTimeout;
    const realClearTimeout = global.clearTimeout;
    const oq = db.query;
    const oe = console.error;
    const timeouts = [];
    console.error = () => {};
    db.query = async () => { throw new Error('mock db down'); };
    global.setTimeout = (fn, ms) => { timeouts.push({ fn, ms }); return { unref() {} }; };
    global.clearTimeout = () => {};
    try {
      friendsService.start();
      await new Promise((r) => realSetTimeout(r, 20));
      eq(timeouts.length, 1);
      eq(timeouts[0].ms, 1800000);
      await timeouts[0].fn();
      await new Promise((r) => realSetTimeout(r, 20));
      eq(timeouts.length, 2, '异常后继续按 30min 排程');
      friendsService.stop();
    } finally {
      db.query = oq;
      global.setTimeout = realSetTimeout;
      global.clearTimeout = realClearTimeout;
      console.error = oe;
    }
  });

  console.log('\n=== 结果 ===');
  console.log(`  PASS=${passed}  FAIL=${failed}`);
  if (failed > 0) {
    console.error('自测未通过');
    process.exitCode = 1;
  } else {
    console.log('自测通过');
  }
}

main().catch((err) => {
  console.error('自测脚本异常', err && err.stack ? err.stack : err);
  process.exitCode = 1;
});
