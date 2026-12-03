'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const OLD_HOST = 'linshi.ztgdblog.icu';
const OLD_ROOT = 'ztgdblog.icu';
const NEW_HOST = 'newblog.example';

const ARTICLES = [
  { title: '第一篇 <测试>', url: '/2026/10/12/hello', publishedAt: '2026-10-12 08:30:00', summary: '摘要 & 内容' },
  { title: '第二篇', url: '/2026/11/01/second', publishedAt: '2026-11-01 09:00:00', summary: '第二条摘要' }
];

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

function loadRss(siteUrl, trustProxy, port) {
  const captured = {};
  const res = {
    status(code) { captured.status = code; return this; },
    type(value) { captured.type = value; return this; },
    send(body) { captured.body = body; return this; }
  };
  const sandbox = {
    require(name) {
      if (name === '../config') return { siteUrl, trustProxy };
      if (name === '../services/articleService') {
        return { list: () => Promise.resolve({ list: ARTICLES }) };
      }
      return {};
    },
    module: { exports: {} },
    process: { env: { PORT: String(port || '3210') } }
  };
  sandbox.exports = sandbox.module.exports;
  vm.runInNewContext(read('server/routes/rss.js'), sandbox, { filename: 'rss.js' });
  return { handler: sandbox.module.exports, res, captured };
}

section('A. 根因静态证据');

check('A1 rss.js 不再从 config.siteUrl 拼绝对地址', () => {
  const src = read('server/routes/rss.js');
  ok(src.indexOf('config.siteUrl') === -1, '仍在使用过期的 SITE_URL');
  ok(src.indexOf('requestBaseUrl(req)') !== -1);
  ok(src.indexOf('module.exports.requestBaseUrl') !== -1);
});

check('A2 站点默认 RSS 入口为站内相对路径', () => {
  const site = read('server/routes/site.js');
  ok(site.indexOf("rssUrl: '/rss.xml'") !== -1);
  ok(site.indexOf(OLD_HOST) === -1);
  const seed = read('sql/seed.sql');
  ok(seed.indexOf("('rssUrl',") !== -1 && seed.indexOf("'/rss.xml'") !== -1);
});

section('B. feed 输出跟随当前请求域名');

async function asyncChecks() {
  await checkAsync('B1 老 SITE_URL 下 feed 全部链接跟随当前 Host', async () => {
    const { handler, res, captured } = loadRss('https://' + OLD_HOST, 1);
    await handler({ headers: { host: NEW_HOST, 'x-forwarded-proto': 'https' } }, res, (err) => { throw err; });
    eq(captured.status, 200);
    eq(captured.type, 'application/rss+xml; charset=utf-8');
    ok(captured.body.indexOf(OLD_HOST) === -1, 'feed 泄漏老域名');
    ok(captured.body.indexOf(OLD_ROOT) === -1, 'feed 泄漏老根域名');
    ok(captured.body.indexOf('https://' + NEW_HOST + '/2026/10/12/hello') !== -1);
    ok(captured.body.indexOf('<link>https://' + NEW_HOST + '/</link>') !== -1);
    ok(captured.body.indexOf('<guid isPermaLink="true">https://' + NEW_HOST + '/2026/11/01/second</guid>') !== -1);
    eq((captured.body.match(/<item>/g) || []).length, 2);
    ok(captured.body.indexOf('第一篇 &lt;测试&gt;') !== -1);
    ok(captured.body.indexOf('摘要 &amp; 内容') !== -1);
    ok(new RegExp('<pubDate>[^<]+</pubDate>').test(captured.body));
    ok(captured.body.indexOf('<language>zh-CN</language>') !== -1);
  });

  await checkAsync('B2 Host 优先于 X-Forwarded-Host，协议取 X-Forwarded-Proto 首值', async () => {
    const { handler, res, captured } = loadRss('https://' + OLD_HOST, 1);
    await handler({ headers: {
      host: NEW_HOST,
      'x-forwarded-host': 'evil.example',
      'x-forwarded-proto': 'https, http'
    } }, res, (err) => { throw err; });
    ok(captured.body.indexOf('https://' + NEW_HOST + '/') !== -1);
    ok(captured.body.indexOf('evil.example') === -1, 'X-Forwarded-Host 伪造生效');
    ok(captured.body.indexOf(', http') === -1);
  });

  await checkAsync('B3 无转发头时按 Host 与端口生成 http 链接', async () => {
    const { handler, res, captured } = loadRss('https://' + OLD_HOST, 1);
    await handler({ headers: { host: 'local.example:3210' } }, res, (err) => { throw err; });
    ok(captured.body.indexOf('http://local.example:3210/2026/10/12/hello') !== -1);
    ok(captured.body.indexOf(OLD_HOST) === -1);
  });

  await checkAsync('B4 非法 Host 回退本机，不把控制字符写入 XML', async () => {
    const { handler, res, captured } = loadRss('https://' + OLD_HOST, 1);
    await handler({ headers: { host: 'bad host\r\nX: 1' } }, res, (err) => { throw err; });
    ok(captured.body.indexOf('http://localhost:3210/2026/10/12/hello') !== -1);
    ok(captured.body.indexOf('bad host') === -1);
  });

  check('B5 requestBaseUrl 覆盖各类请求形态', () => {
    const { handler } = loadRss('https://' + OLD_HOST, 1);
    const base = handler.requestBaseUrl;
    eq(base({ headers: { host: 'a.example', 'x-forwarded-proto': 'https' } }), 'https://a.example');
    eq(base({ headers: { host: 'b.example:3210' } }), 'http://b.example:3210');
    eq(base({ headers: {} }), 'http://localhost:3210');
    eq(base({ headers: { host: 'c.example', 'x-forwarded-host': 'd.example' } }), 'http://c.example');
    eq(base({ headers: { 'x-forwarded-host': 'd.example', 'x-forwarded-proto': 'https' } }), 'https://d.example');
    eq(base({ headers: { host: 'bad host' } }), 'http://localhost:3210');
  });

  check('B6 RSS 缓存头与路由挂载保持不变', () => {
    const cache = read('server/middleware/cacheHeaders.js');
    ok(cache.indexOf('public, max-age=300, stale-while-revalidate=60') !== -1);
    const app = read('server/app.js');
    ok(app.indexOf("app.use('/rss.xml', cacheHeaders.rssShortCache)") !== -1);
    ok(app.indexOf("app.get('/rss.xml', require(rssFile))") !== -1);
  });

  check('B7 标准端口按协议剥离，非标准端口保留', () => {
    const trusted = loadRss('https://' + OLD_HOST, 1).handler.requestBaseUrl;
    const plain = loadRss('https://' + OLD_HOST, 0).handler.requestBaseUrl;
    eq(trusted({ headers: { host: 'ztgdblog.icu:443', 'x-forwarded-proto': 'https' } }), 'https://ztgdblog.icu');
    eq(trusted({ headers: { host: 'ztgdblog.icu:443' } }), 'https://ztgdblog.icu');
    eq(trusted({ headers: { host: 'ztgdblog.icu:443', 'x-forwarded-proto': 'http' } }), 'https://ztgdblog.icu');
    eq(trusted({ headers: { host: 'local.example:80', 'x-forwarded-proto': 'http' } }), 'http://local.example');
    eq(trusted({ headers: { host: 'local.example:8080', 'x-forwarded-proto': 'https' } }), 'https://local.example:8080');
    eq(trusted({ headers: { host: 'local.example:3210', 'x-forwarded-proto': 'http' } }), 'http://local.example:3210');
    eq(plain({ headers: { host: 'ztgdblog.icu:80' } }), 'http://ztgdblog.icu');
    eq(plain({ headers: { host: 'ztgdblog.icu:8080' } }), 'http://ztgdblog.icu:8080');
  });

  check('B8 未开启 trustProxy 时 Host :443 推断 https，伪造 XFP 不生效', () => {
    const plain = loadRss('https://' + OLD_HOST, 0).handler.requestBaseUrl;
    eq(plain({ headers: { host: 'ztgdblog.icu:443' } }), 'https://ztgdblog.icu');
    eq(plain({ headers: { host: 'ztgdblog.icu:443', 'x-forwarded-proto': 'http' } }), 'https://ztgdblog.icu');
    eq(plain({ headers: { host: 'ztgdblog.icu', 'x-forwarded-proto': 'https' } }), 'http://ztgdblog.icu');
    eq(plain({ headers: { host: 'ztgdblog.icu:443', 'x-forwarded-host': 'evil.example' } }), 'https://ztgdblog.icu');
    eq(plain({ headers: { host: 'bad host\r\nX: 1:443' } }), 'http://localhost:3210');
    eq(plain({ headers: { host: 'evil.example:443', 'x-forwarded-proto': 'javascript:alert(1)' } }), 'https://evil.example');
  });

  await checkAsync('B9 feed 链接不再出现 http 明文 443 端口', async () => {
    const { handler, res, captured } = loadRss('https://' + OLD_HOST, 0);
    await handler({ headers: { host: 'ztgdblog.icu:443', 'x-forwarded-proto': 'https' } }, res, (err) => { throw err; });
    eq(captured.status, 200);
    ok(captured.body.indexOf('http://ztgdblog.icu:443') === -1);
    ok(captured.body.indexOf('ztgdblog.icu:443') === -1);
    ok(captured.body.indexOf('https://ztgdblog.icu/2026/10/12/hello') !== -1);
    ok(captured.body.indexOf('<link>https://ztgdblog.icu/</link>') !== -1);
    ok(captured.body.indexOf('<guid isPermaLink="true">https://ztgdblog.icu/2026/11/01/second</guid>') !== -1);
  });

  check('B10 显式 XFP=http 不覆盖 Host :443 的 https 推断', () => {
    const trusted = loadRss('https://' + OLD_HOST, 1).handler.requestBaseUrl;
    const plain = loadRss('https://' + OLD_HOST, 0).handler.requestBaseUrl;
    eq(trusted({ headers: { host: 'ztgdblog.icu:443', 'x-forwarded-proto': 'http' } }), 'https://ztgdblog.icu');
    eq(trusted({ headers: { host: 'ztgdblog.icu:443', 'x-forwarded-proto': 'http, https' } }), 'https://ztgdblog.icu');
    eq(trusted({ headers: { host: 'local.example:8080', 'x-forwarded-proto': 'http' } }), 'http://local.example:8080');
    eq(trusted({ headers: { host: 'local.example:80', 'x-forwarded-proto': 'http' } }), 'http://local.example');
    eq(plain({ headers: { host: 'ztgdblog.icu:443', 'x-forwarded-proto': 'http' } }), 'https://ztgdblog.icu');
    eq(plain({ headers: { host: 'z:g@evil.example:443' } }), 'http://localhost:3210');
    eq(plain({ headers: { host: 'a..b.example:443' } }), 'http://localhost:3210');
    eq(plain({ headers: { host: 'bad host:443' } }), 'http://localhost:3210');
    eq(plain({ headers: {} }), 'http://localhost:3210');
  });

  await checkAsync('B11 XFP=http 场景下 feed 输出仍为 https 且无冗余端口', async () => {
    const { handler, res, captured } = loadRss('https://' + OLD_HOST, 1);
    await handler({ headers: { host: 'ztgdblog.icu:443', 'x-forwarded-proto': 'http' } }, res, (err) => { throw err; });
    eq(captured.status, 200);
    ok(captured.body.indexOf('http://') === -1);
    ok(captured.body.indexOf(':443') === -1);
    ok(captured.body.indexOf('https://ztgdblog.icu/2026/10/12/hello') !== -1);
    ok(captured.body.indexOf('<link>https://ztgdblog.icu/</link>') !== -1);
  });

  check('B12 fallback 端口为 443 且空 headers 时不误判 https', () => {
    const base = loadRss('https://' + OLD_HOST, 0, '443').handler.requestBaseUrl;
    eq(base({ headers: {} }), 'http://localhost:443');
  });
}

section('C. 菜单与侧栏 RSS 入口');

check('C1 全屏菜单 RSS 入口按当前域名解析', () => {
  const src = read('assets/js/components/menu.js');
  ok(src.indexOf("resolveUrl(site.rssUrl, '/rss.xml')") !== -1);
  ok(src.indexOf("{ label: 'RSS', url: rssUrl, isNew: true }") !== -1);
  ok(src.indexOf(OLD_HOST) === -1);
});

check('C2 侧栏 RSS 入口走 resolveUrl，相对路径原样返回', () => {
  const src = read('assets/js/components/siteIdentity.js');
  ok(src.indexOf('[data-rail="rss"]') !== -1);
  ok(src.indexOf("if (raw.charAt(0) === '/') return raw;") !== -1);
  const start = src.indexOf('export function resolveUrl');
  const end = src.indexOf('export function avatarHtml');
  ok(start !== -1 && end !== -1 && start < end);
  const body = src.slice(start, end).replace('export function resolveUrl', 'function resolveUrl')
    + '\nmodule.exports.resolveUrl = resolveUrl;';
  const sandbox = { module: { exports: {} } };
  sandbox.exports = sandbox.module.exports;
  vm.runInNewContext(body, sandbox, { filename: 'siteIdentity.js' });
  const resolveUrl = sandbox.module.exports.resolveUrl;
  eq(resolveUrl('/rss.xml', '/rss.xml'), '/rss.xml');
  eq(resolveUrl('', '/rss.xml'), '/rss.xml');
  eq(resolveUrl('  /feed/  ', '/rss.xml'), '/feed/');
  eq(resolveUrl('javascript:alert(1)', '/rss.xml'), '/rss.xml');
});

section('D. 历史脏数据迁移');

check('D1 迁移 SQL 只修 config 站内入口且复核在 UPDATE 之后', () => {
  const sql = read('sql/migrations/2026-12-03-rss-domain.sql');
  const flat = sql.replace(/\s+/g, ' ');
  ok(flat.indexOf("UPDATE config SET value = '/rss.xml'") !== -1);
  ok(sql.indexOf("cfg_key IN ('rssUrl', 'rss_url')") !== -1);
  ok(sql.indexOf('linshi[.]ztgdblog[.]icu') !== -1);
  ok(sql.indexOf('ztgdblog[.]icu') !== -1);
  ok(sql.indexOf('rss[.]xml|feed/') !== -1);
  ok(!/\bUPDATE\s+link\b/i.test(sql), '不得修改友链订阅源');
  ok(sql.indexOf('SELECT cfg_key, value FROM config') !== -1);
  ok(sql.indexOf('UPDATE config') < sql.indexOf('SELECT cfg_key, value FROM config'));
});

check('D2 迁移幂等且不误伤外部订阅源', () => {
  const sql = read('sql/migrations/2026-12-03-rss-domain.sql');
  const matched = /value REGEXP '([^']+)'/.exec(sql);
  ok(matched, 'SQL 中缺少 REGEXP 条件');
  const pattern = new RegExp(matched[1], 'i');
  const fix = (value) => (pattern.test(value) ? '/rss.xml' : value);
  const oldA = 'https://' + OLD_HOST + '/rss.xml';
  const oldB = 'http://' + OLD_ROOT + '/feed/';
  const external = 'https://friend.example/feed/';
  const external2 = 'https://cdn.example.com/rss.xml';
  eq(fix(oldA), '/rss.xml');
  eq(fix(oldB), '/rss.xml');
  eq(fix(external), external);
  eq(fix(external2), external2);
  eq(fix(fix(oldA)), '/rss.xml', '重复执行不应再次改动');
});

section('E. 既有功能保持');

check('E1 朋友圈 RSS 抓取链路未受影响', () => {
  const service = read('server/services/friendsService.js');
  ok(service.indexOf('SELECT id, name, rss_url FROM link') !== -1);
  ok(service.indexOf('downloadFeed(link && link.rss_url)') !== -1);
  const linkService = read('server/services/linkService.js');
  ok(linkService.indexOf("httpUrl(data.rssUrl, 'RSS 地址')") !== -1);
  const admin = read('server/routes/admin.js');
  ok(admin.indexOf('rss_url = ?, max_posts = ?, sort_order = ?, status = ?') !== -1);
});

check('E2 后台 rssUrl 提示与校验保留', () => {
  const manage = read('assets/js/views/admin/manage.js');
  ok(manage.indexOf('站内资源路径以 / 开头') !== -1);
  ok(manage.indexOf("example: '/rss.xml'") !== -1);
});

check('E3 交付 JS 无解释性注释', () => {
  const blockMarker = String.fromCharCode(47, 42);
  const lineMarker = String.fromCharCode(47, 47);
  ['server/routes/rss.js', 'scripts/qa-rss-domain.js'].forEach((rel) => {
    const src = read(rel);
    const stripped = src.replace(/:\/\/[^\s"'<>)]*/g, '');
    ok(stripped.indexOf(blockMarker) === -1, `${rel} 含块注释`);
    src.split(/\r?\n/).forEach((line) => ok(line.trim().indexOf(lineMarker) !== 0, `${rel} 含行注释`));
  });
});

asyncChecks().then(() => {
  console.log('\n=== 结果 ===');
  console.log(`  PASS=${passed}  FAIL=${failed}`);
  if (failed) process.exitCode = 1;
  else console.log('RSS 域名跟随验收通过');
});
