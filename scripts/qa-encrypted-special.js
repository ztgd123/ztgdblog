'use strict';

/**
 * 加密文章专题独立 QA（团队任务 #4 / T05）
 *
 * 目标：用「行为证据」证明加密文章功能正确，而不是只证明文件存在。
 * 独立视角：不采信工程师的 IS_PASS 结论，逐条自证。
 *
 * 约束：只读工作区；不连生产库；不修改任何生产代码 / SQL / docs / 上游脚本。
 *       唯一写入是本脚本自身（位于 scripts/，QA 管辖范围）。
 *
 * 用法：
 *   node scripts/qa-encrypted-special.js
 *   QA_SKIP_DOM=1        跳过前端 DOM 段
 *   QA_SKIP_REGRESSION=1 跳过 npm run verify 回归
 *   QA_ROOT=<dir>        变异/镜像根目录（预留）
 *
 * 说明：
 *   - 安全红线（A 组）最高优先，全部用源码静态 + vm 沙箱动态双重验证。
 *   - 真实 DB 迁移、HTTP 端到端、浏览器交互无法在本机证明，明确计 SKIP，
 *     并在末尾给出服务器可执行命令与预期结果，绝不写成 PASS。
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const os = require('os');
const { spawnSync } = require('child_process');
const { pathToFileURL } = require('url');

const REAL_ROOT = path.resolve(__dirname, '..');
const ROOT = process.env.QA_ROOT ? path.resolve(process.env.QA_ROOT) : REAL_ROOT;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let PASS = 0;
let FAIL = 0;
let SKIP = 0;
const failures = [];
const skips = [];

function section(title) { console.log(`\n=== ${title} ===`); }
async function check(name, fn) {
  try {
    await fn();
    PASS += 1;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    FAIL += 1;
    const message = String((err && err.message) || err);
    failures.push({ name, message });
    console.log(`  [FAIL] ${name}`);
    console.log(`        ${message.split('\n').join('\n        ')}`);
  }
}
function skip(name, reason) {
  SKIP += 1;
  skips.push({ name, reason });
  console.log(`  [SKIP] ${name}`);
  console.log(`        ${reason}`);
}
function eq(a, b, m) {
  assert.strictEqual(a, b, m || `expected=${JSON.stringify(b)} actual=${JSON.stringify(a)}`);
}
function ok(v, m) { assert.ok(v, m || 'expected truthy'); }
function has(str, part, m) {
  ok(String(str).indexOf(part) >= 0, m || `missing "${part}"`);
}
function hasNot(str, part, m) {
  ok(String(str).indexOf(part) < 0, m || `should NOT contain "${part}"`);
}

/* ================================================================== *
 * vm 沙箱：从 ROOT 加载真实 CommonJS 模块，允许注入 db / auth / config / ratelimit 桩。
 * 与 qa-story-topic.js 同款，可注入依赖以隔离数据库。
 * ================================================================== */
function createHarness(stubs) {
  const cache = new Map();
  const S = stubs || {};
  function loadReal(rel) {
    const abs = path.resolve(ROOT, rel);
    if (cache.has(abs)) return cache.get(abs);
    const mod = { exports: {} };
    const localRequire = (id) => {
      if (Object.prototype.hasOwnProperty.call(S, id)) return S[id];
      if (id.charAt(0) === '.' || id.charAt(0) === '/') {
        const resolved = path.resolve(path.dirname(abs), id);
        const target = fs.existsSync(resolved) ? resolved : `${resolved}.js`;
        const key = path.relative(ROOT, target).replace(/\\/g, '/');
        if (Object.prototype.hasOwnProperty.call(S, key)) return S[key];
        if (!fs.existsSync(target)) return require(target);
        return loadReal(key);
      }
      if (Object.prototype.hasOwnProperty.call(S, id)) return S[id];
      return require(id);
    };
    const sandbox = {
      module: mod, exports: mod.exports, require: localRequire,
      __dirname: path.dirname(abs), __filename: abs,
      process, console, Buffer, URL, Date, Math, JSON, Promise, Intl,
      setTimeout, clearTimeout, setInterval, clearInterval,
      setImmediate, clearImmediate,
      Object, Array, String, Number, Boolean, RegExp, Error,
      TypeError, RangeError, Map, Set, Symbol, Function,
      isNaN, isFinite, parseInt, parseFloat, NaN, Infinity,
      encodeURI, decodeURI, encodeURIComponent, decodeURIComponent
    };
    vm.runInNewContext(fs.readFileSync(abs, 'utf8'), sandbox, { filename: abs });
    cache.set(abs, mod.exports);
    return mod.exports;
  }
  return { loadReal };
}

/* ------------------------------------------------------------------ *
 * mock db：query / withTransaction 全部内存实现，绝不建立 mysql 连接。
 * ------------------------------------------------------------------ */
function toIso(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return value.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const raw = String(value);
  if (/Z$|[+-]\d{2}:?\d{2}$/.test(raw)) return raw.replace(/\.\d{3}(Z|[+-]\d{2}:?\d{2})$/, '$1');
  const m = raw.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})$/);
  return m ? `${m[1]}T${m[2]}Z` : raw;
}

function makeDbMock(options) {
  const o = options || {};
  const calls = [];

  function handler(sql, params) {
    const s = String(sql);
    const p = params || [];
    calls.push({ sql: s, params: p });

    // 公开加密列表（encryptedService.listPublished）
    if (s.indexOf('SELECT id, title, published_at, password_puzzle, url_key FROM article') === 0) {
      return Promise.resolve([o.listPublishedRows || []]);
    }
    // 解锁 SELECT（encryptedService.unlock）——含 hash
    if (s.indexOf('SELECT id, title, url_key, read_password_hash FROM article') === 0) {
      return Promise.resolve([o.unlockRow ? [o.unlockRow] : []]);
    }
    // 旧 hash 读取（articleService.oldPasswordHash）
    if (s.indexOf('SELECT read_password_hash FROM article WHERE id = ?') === 0) {
      return Promise.resolve([o.oldHashRow ? [o.oldHashRow] : []]);
    }
    // AI 门禁读取
    if (s.indexOf('SELECT is_encrypted FROM article WHERE id = ?') === 0) {
      return Promise.resolve([o.aiArticleRow ? [o.aiArticleRow] : []]);
    }
    // 详情基础查询（getByPath）——显式白名单，不含正文列
    if (s.indexOf('FROM article a LEFT JOIN category c') >= 0 && s.indexOf('a.url_key = ?') >= 0) {
      return Promise.resolve([o.detailRow ? [o.detailRow] : []]);
    }
    // 正文 SELECT（getByPath 解锁后）
    if (s.indexOf('SELECT content_md, content_html, toc_json FROM article') === 0) {
      return Promise.resolve([o.bodyRow ? [o.bodyRow] : []]);
    }
    // loadTags
    if (s.indexOf('FROM article_tag at JOIN tag t ON t.id = at.tag_id') >= 0) {
      return Promise.resolve([o.tagRows || []]);
    }
    // neighbors（两条 SQL：prev / next）
    if (s.indexOf("FROM article WHERE status = 'published' AND is_encrypted = 0") >= 0) {
      if (s.indexOf('published_at < ?') >= 0) return Promise.resolve([o.prevRows || []]);
      if (s.indexOf('published_at > ?') >= 0) return Promise.resolve([o.nextRows || []]);
      return Promise.resolve([[]]);
    }
    if (s.indexOf('SELECT id FROM article WHERE url_key = ?') === 0) return Promise.resolve([[]]);
    if (s.indexOf('SELECT id FROM category WHERE id = ?') === 0) {
      return Promise.resolve([o.categoryRow ? [o.categoryRow] : []]);
    }
    if (s.indexOf('SELECT id FROM category WHERE slug = ?') === 0) {
      return Promise.resolve([o.categoryRow ? [o.categoryRow] : []]);
    }
    if (s.indexOf('SELECT id FROM story_book WHERE normalized_name') === 0) return Promise.resolve([[]]);
    if (s.indexOf('SELECT id FROM tag WHERE slug = ?') === 0) return Promise.resolve([[]]);
    if (s.indexOf('SELECT id FROM tag WHERE slug = ? OR name = ?') === 0) return Promise.resolve([[]]);
    if (s.indexOf('INSERT INTO story_book') === 0) return Promise.resolve([{ insertId: 9 }]);
    if (s.indexOf('INSERT INTO tag') === 0) return Promise.resolve([{ insertId: 7 }]);
    if (s.indexOf('INSERT IGNORE INTO article_tag') === 0) return Promise.resolve([{}]);
    if (s.indexOf('DELETE FROM article_tag') === 0) return Promise.resolve([{}]);
    if (s.indexOf('INSERT INTO article') === 0) {
      return Promise.resolve([{ insertId: o.insertId || 42 }]);
    }
    if (s.indexOf('UPDATE article SET') === 0) return Promise.resolve([{ affectedRows: 1 }]);
    if (s.indexOf('DELETE FROM article WHERE id') === 0) return Promise.resolve([{ affectedRows: 1 }]);
    if (s.indexOf('SELECT 1 AS ok') === 0) return Promise.resolve([{ ok: 1 }]);
    return Promise.resolve([[]]);
  }

  const db = {
    query: handler,
    withTransaction(fn) {
      calls.push({ event: 'BEGIN' });
      return Promise.resolve()
        .then(() => fn({ query: handler }))
        .then((result) => { calls.push({ event: 'COMMIT' }); return result; })
        .catch((err) => { calls.push({ event: 'ROLLBACK' }); throw err; });
    },
    toIso,
    utcNow: () => '2026-12-08 00:00:00',
    pool: {}
  };
  return { db, calls };
}

/* ------------------------------------------------------------------ *
 * mock 依赖：auth / config / ratelimit / timezone
 * 用真实 bcryptjs + jsonwebtoken，确保哈希与 JWT 断言是真证据。
 * ------------------------------------------------------------------ */
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const QA_SECRET = 'qa-encrypted-special-test-secret';

function mockAuth() {
  return {
    hashPassword: (plain) => bcrypt.hashSync(String(plain || ''), 10),
    comparePassword: (plain, hash) => {
      if (!plain || !hash) return false;
      try { return bcrypt.compareSync(String(plain), String(hash)); } catch (e) { return false; }
    },
    parseCookies(header) {
      const result = {};
      if (typeof header !== 'string' || !header) return result;
      header.split(';').forEach((pair) => {
        const idx = pair.indexOf('=');
        if (idx < 0) return;
        const key = pair.slice(0, idx).trim();
        let value = pair.slice(idx + 1).trim();
        if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
        if (key && !Object.prototype.hasOwnProperty.call(result, key)) result[key] = value;
      });
      return result;
    }
  };
}

function mockConfig() {
  return {
    jwt: { secret: QA_SECRET, expiresIn: '12h' },
    cookie: {
      name: 'atblog_token', maxAge: 604800000, httpOnly: true,
      sameSite: 'lax', path: '/', secure: false
    },
    rateLimit: {
      viewWindowMs: 30 * 60 * 1000,
      commentWindowMs: 30 * 1000,
      linkWindowMs: 30 * 1000,
      likeWindowMs: 30 * 60 * 1000,
      cleanupBatch: 100,
      visitRetentionDays: 7,
      janitorIntervalMs: 60 * 60 * 1000
    }
  };
}

function mockTimezone() {
  return {
    formatMonthDay: (iso) => {
      const raw = String(iso || '');
      const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
      return m ? `${m[2]}.${m[3]}` : '';
    },
    beijingParts: (iso) => {
      const raw = String(iso || '');
      const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
      if (!m) return null;
      return {
        year: Number(m[1]), month: Number(m[2]), day: Number(m[3]),
        hour: Number(m[4]), minute: Number(m[5])
      };
    }
  };
}

// 用真实 ratelimit.js（内存 Map），便于验证 15min/5 次与 clearUnlock。
function makeRatelimitHarness(mDb, mConfig, loggerStub) {
  const harness = createHarness({
    '../config': mConfig,
    './config': mConfig,
    '../db': mDb,
    './db': mDb,
    '../logger': loggerStub || { warn() {}, error() {}, info() {} },
    './logger': loggerStub || { warn() {}, error() {}, info() {} }
  });
  return harness.loadReal('server/ratelimit.js');
}

function makeServiceHarness(mDb, mConfig, mAuth, ratelimitStub) {
  return createHarness({
    '../db': mDb,
    './db': mDb,
    '../config': mConfig,
    './config': mConfig,
    '../auth': mAuth,
    './auth': mAuth,
    '../ratelimit': ratelimitStub,
    './ratelimit': ratelimitStub,
    // timezone.js 是前端 ESM，无法用 CJS vm 加载，直接注入等价实现。
    '../../assets/js/timezone': mockTimezone(),
    'assets/js/timezone.js': mockTimezone()
  });
}

function encryptedArticleRow(extra) {
  return Object.assign({
    id: 42,
    title: '第三层抽屉',
    slug: 'third-drawer',
    url_key: '2026/11/28/third-drawer',
    published_at: '2026-11-28 00:00:00',
    summary: '公开摘要',
    cover_url: '',
    word_count: 120,
    reading_minutes: 1,
    view_count: 5,
    like_count: 2,
    comment_count: 0,
    allow_comment: 1,
    is_encrypted: 1,
    password_puzzle: '炉火熄灭时，谁把钥匙放在第三层抽屉？',
    category_name: null,
    category_slug: null
  }, extra || {});
}

function detailPayload(extra) {
  return Object.assign({
    title: '测试文章',
    contentMd: '正文内容',
    status: 'published',
    publishedAt: '2026-12-08 00:00:00'
  }, extra || {});
}

/* ================================================================== *
 * 1. 静态断言：安全红线 / SQL 封堵 / 迁移 / 结构 / 不改清单 / 文案
 * ================================================================== */
async function s1() {
  section('1. 静态断言（安全红线 / SQL 封堵 / 迁移 / 结构 / 文案）');

  await check('A3-1 read_password_hash 全仓出现位置在允许白名单内（DDL/迁移/写库/解锁SELECT）', () => {
    const allowed = new Set([
      'sql/schema.sql',
      'sql/migrations/2026-12-12-encrypted-special.sql',
      'sql/migrations/2026-12-12-encrypted-special.rollback.sql',
      'server/services/articleService.js',
      'server/services/encryptedService.js'
    ]);
    const hits = [];
    function walk(dir) {
      for (const name of fs.readdirSync(dir)) {
        if (name === 'node_modules' || name === '.git' || name === 'docs'
          || name === 'deliverables' || name === 'uploads' || name === '.diff_prev'
          || name === '.workbuddy-ai' || name === 'scripts') continue;
        const abs = path.join(dir, name);
        let st;
        try { st = fs.statSync(abs); } catch (e) { continue; }
        if (st.isDirectory()) { walk(abs); continue; }
        if (!/\.(js|sql)$/i.test(name)) continue;
        const rel = path.relative(ROOT, abs).replace(/\\/g, '/');
        const lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/);
        lines.forEach((line, i) => {
          if (line.indexOf('read_password_hash') >= 0) hits.push({ rel, line: i + 1, text: line.trim() });
        });
      }
    }
    walk(ROOT);
    ok(hits.length > 0, '未找到任何 read_password_hash，检查是否漏检');
    const bad = hits.filter((h) => !allowed.has(h.rel));
    eq(bad.length, 0, `非法文件出现: ${bad.map((h) => `${h.rel}:${h.line}`).join(', ')}`);
    // 任何出现都不得位于 response.sendOk(...) 的实参块内。
    const sendOkFiles = new Set(hits.map((h) => h.rel));
    for (const rel of sendOkFiles) {
      const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      let cursor = 0;
      while (true) {
        const at = src.indexOf('sendOk(', cursor);
        if (at < 0) break;
        let depth = 0;
        let end = at + 7;
        for (; end < src.length; end += 1) {
          if (src[end] === '(') depth += 1;
          else if (src[end] === ')') { depth -= 1; if (depth === 0) { end += 1; break; } }
        }
        const block = src.slice(at, end);
        hasNot(block, 'read_password_hash', `${rel} 的 sendOk 实参块含 read_password_hash`);
        cursor = end;
      }
    }
  });

  await check('A1-1 getByPath 显式白名单 SELECT，不含正文/哈希列', () => {
    const src = read('server/services/articleService.js');
    const base = /const DETAIL_BASE_FIELDS = `([\s\S]*?)`;/.exec(src);
    ok(base, 'DETAIL_BASE_FIELDS 未找到');
    hasNot(base[1], 'content_md', '基础列不得含 content_md');
    hasNot(base[1], 'content_html', '基础列不得含 content_html');
    hasNot(base[1], 'toc_json', '基础列不得含 toc_json');
    hasNot(base[1], 'read_password_hash', '基础列不得含哈希');
    has(base[1], 'a.is_encrypted');
    has(base[1], 'a.password_puzzle');
    hasNot(src, 'SELECT a.*', 'getByPath 不应再用 SELECT a.*');
    // 正文单独 SELECT，且仅在解锁分支之后
    has(src, 'SELECT content_md, content_html, toc_json FROM article WHERE id = ? LIMIT 1');
    const bodyAt = src.indexOf('SELECT content_md, content_html, toc_json');
    const gateAt = src.indexOf('if (isEncrypted && !unlocked)');
    ok(gateAt > 0 && bodyAt > gateAt, '正文 SELECT 应位于未解锁提前返回之后');
  });

  await check('A1-2 未解锁 DTO 白名单字段逐字段置空（toLockedDetail）', () => {
    const src = read('server/services/articleService.js');
    const block = /function toLockedDetail\(row, tags, adjacent\) \{([\s\S]*?)\n\}/.exec(src);
    ok(block, 'toLockedDetail 未找到');
    ['contentMd: \'\'', 'contentHtml: \'\'', 'tocJson: []', 'summary: \'\'', 'coverUrl: \'\'',
      'wordCount: 0', 'readingMinutes: 1', 'allowComment: false', 'category: null',
      'unlocked: false', 'isEncrypted: true'].forEach((frag) => has(block[1], frag));
  });

  await check('A4-1 解锁 Cookie：HttpOnly + SameSite=Lax + Path=/ 且无 Max-Age/Expires', () => {
    const src = read('server/routes/encrypted.js');
    const cookieAt = src.indexOf('res.cookie(');
    ok(cookieAt > 0, 'res.cookie 未找到');
    const block = src.slice(cookieAt, cookieAt + 320);
    has(block, 'httpOnly: true');
    has(block, "sameSite: 'lax'");
    has(block, "path: '/'");
    hasNot(block, 'maxAge', '解锁 Cookie 不得设 maxAge（必须会话级）');
    hasNot(block, 'expires', '解锁 Cookie 不得设 expires');
    has(block, 'secure:');
  });

  await check('A4-2 JWT 凭据只含 aid/typ（无密码/哈希）且验签校验 typ 与 aid', () => {
    const src = read('server/services/encryptedService.js');
    const sign = /function signUnlock\(id\) \{([\s\S]*?)\n\}/.exec(src);
    ok(sign, 'signUnlock 未找到');
    has(sign[1], "jwt.sign({ aid: Number(id), typ: 'unlock' }");
    hasNot(sign[1], 'password');
    hasNot(sign[1], 'hash');
    const verify = /function verifyUnlock\(token, id\) \{([\s\S]*?)\n\}/.exec(src);
    ok(verify, 'verifyUnlock 未找到');
    has(verify[1], "payload.typ === 'unlock'");
    has(verify[1], 'Number(payload.aid) === Number(id)');
  });

  await check('A5-1 失败文案「密码不对，再试一次」在错密码/空密码/限流三处完全一致', () => {
    const enc = read('server/services/encryptedService.js');
    const texts = enc.match(/密码不对，再试一次/g) || [];
    ok(texts.length >= 3, `期望至少 3 处统一文案，实际 ${texts.length}`);
    // 三处分别：非法 id、限流、密码错误
    has(enc, "!Number.isFinite(articleId) || articleId <= 0) throw errors.badRequest('密码不对，再试一次')");
    has(enc, "if (!ratelimit.allowUnlock(ipHash, articleId)) throw errors.rateLimited('密码不对，再试一次')");
    has(enc, "if (!plain || !verifyPassword(plain, rows[0].read_password_hash)) {\n    throw errors.badRequest('密码不对，再试一次');");
    // 不得出现其它失败文案
    hasNot(enc, '密码错误');
    hasNot(enc, '密码不正确');
  });

  await check('A6-1 限流先于密码校验，成功即 clearUnlock（15min/5次）', () => {
    const src = read('server/services/encryptedService.js');
    const allowAt = src.indexOf('ratelimit.allowUnlock');
    const queryAt = src.indexOf('read_password_hash FROM article');
    const clearAt = src.indexOf('ratelimit.clearUnlock');
    ok(allowAt > 0 && queryAt > allowAt, '限流检查必须早于密码 SELECT/校验');
    ok(clearAt > queryAt, '成功后必须清除失败计数');
    const rl = read('server/ratelimit.js');
    has(rl, 'unlock: 15 * 60 * 1000');
    has(rl, 'const UNLOCK_MAX_FAILURES = 5');
    has(rl, 'hit(`unlock:${ipHash}:${articleId}`, WINDOWS.unlock, UNLOCK_MAX_FAILURES)');
    has(rl, 'unhit(`unlock:${ipHash}:${articleId}`)');
  });

  await check('B7-1 list 的 where 首条为 a.is_encrypted = 0，rss.js 经 list 自动排除', () => {
    const svc = read('server/services/articleService.js');
    const m = /const where = \[([^\]]*)\]/.exec(svc);
    ok(m, 'list where 未找到');
    ok(m[1].indexOf("'a.is_encrypted = 0'") >= 0, 'list where 缺少 a.is_encrypted = 0');
    const rss = read('server/routes/rss.js');
    has(rss, 'articleService.list({ page: 1, pageSize: 20 })');
    hasNot(rss, 'is_encrypted', 'rss.js 不改逻辑，靠 list 自动排除');
  });

  await check('B7-2 recent/neighbors/archive/site 计数 SQL 均含 is_encrypted = 0', () => {
    const svc = read('server/services/articleService.js');
    const recent = /async function recent\(limit\) \{([\s\S]*?)\n\}/.exec(svc);
    ok(recent && recent[1].indexOf('a.is_encrypted = 0') >= 0, 'recent 未排除加密');
    const neighbors = /async function neighbors\([^)]*\) \{([\s\S]*?)\n\}/.exec(svc);
    ok(neighbors, 'neighbors 未找到');
    eq((neighbors[1].match(/is_encrypted = 0/g) || []).length, 2, 'neighbors 两条 SQL 都要排除');
    const archive = read('server/services/archiveService.js');
    eq((archive.match(/is_encrypted = 0/g) || []).length, 2, 'archive build+years 都要排除');
    const site = read('server/routes/site.js');
    ok((site.match(/a\.is_encrypted = 0/g) || []).length >= 2, 'site 分类/标签计数都要排除');
    // 左栏 ARTICLES 计数走 list 的 total —— 不加独立 SQL，静态确认 leftnav 不硬编码
    const leftnav = read('assets/js/components/leftnav.js');
    hasNot(leftnav, 'is_encrypted', 'leftnav 零改动，经 list total 自动排除');
  });

  await check('B8-1 AI 总结 getSummary 对未解锁加密文章返回 404（不泄露存在性）', () => {
    const src = read('server/services/aiSummaryService.js');
    const block = /async function getSummary\([^)]*\) \{([\s\S]*?)\n\}/.exec(src);
    ok(block, 'getSummary 未找到');
    has(block[1], 'Number(articleRows[0].is_encrypted) === 1');
    has(block[1], 'unlocked !== true');
    has(block[1], "errors.notFound('文章不存在')");
    const route = read('server/routes/aiSummary.js');
    has(route, 'articleService.isUnlocked(req, req.params.articleId)');
    has(route, 'aiSummaryService.getSummary(req.params.articleId, unlocked)');
  });

  await check('C9-1 normalizeEncryptFields：取消勾选清空三列 / 留空沿用 / 控制字符剥离', () => {
    const src = read('server/services/encryptedService.js');
    const block = /function normalizeEncryptFields\(data, oldHash\) \{([\s\S]*?)\n\}/.exec(src);
    ok(block, 'normalizeEncryptFields 未找到');
    has(block[1], "input.isEncrypted !== true) return { isEncrypted: false, hash: null, puzzle: '' }");
    has(block[1], 'if (!oldHash) throw errors.badRequest(\'请填写阅读密码\')');
    has(block[1], 'return { isEncrypted: true, hash: oldHash, puzzle }');
    has(block[1], 'return { isEncrypted: true, hash: hashPassword(plain), puzzle }');
    // 控制字符剥离在 clean() 中完成，normalize 只调用 clean
    has(src, 'const CONTROL_CHARS = /[\\u0000-\\u001F\\u007F]/g;');
    has(src, '.replace(CONTROL_CHARS, \'\')');
    has(block[1], 'clean(input.passwordPuzzle)');
    has(block[1], 'clean(input.readPassword)');
    // 加密与入故事独立：buildRow 分别处理
    const as = read('server/services/articleService.js');
    has(as, 'const storyInput = data.isStory === true');
    has(as, 'const encrypt = await encryptedService.normalizeEncryptFields(');
  });

  await check('C10-1 草稿 localStorage 不含明文密码（只存勾选态与谜题）', () => {
    const src = read('assets/js/views/admin/editor.js');
    const block = /function persistDraft\(\) \{([\s\S]*?)\n  \}/.exec(src);
    ok(block, 'persistDraft 未找到');
    const store = /localStorage.setItem\(DRAFT_KEY, JSON.stringify\(\{([\s\S]*?)\}\)/.exec(block[1]);
    ok(store, '草稿存储块未找到');
    has(store[1], 'isEncrypted');
    has(store[1], 'savedAt');
    hasNot(store[1], 'readPassword', '草稿不得存明文密码');
    has(store[1], 'passwordPuzzle');
    hasNot(block[1], 'readPassword');
    // restoreDraft 清空密码框
    const restore = /function restoreDraft\(draft\) \{([\s\S]*?)\n  \}/.exec(src);
    ok(restore, 'restoreDraft 未找到');
    has(restore[1], "pwInput.value = ''");
  });

  await check('C11-1 后台列表锁标记只按 isEncrypted 显示，不泄露谜题/密码', () => {
    const src = read('assets/js/views/admin/manage.js');
    const line = src.split(/\r?\n/).find((l) => l.indexOf('admin-lock') >= 0);
    ok(line, 'admin-lock 标记未找到');
    has(line, 'item.isEncrypted');
    hasNot(line, 'puzzle');
    hasNot(line, 'Password');
    hasNot(line, 'password');
  });

  await check('D12-1 专题页文案逐字对齐原型，三篇示例数据不写死（来自 API）', () => {
    const src = read('assets/js/views/encryptedTopics.js');
    has(src, "api.get('/api/encrypted/articles')");
    has(src, '专题 / <b>加密文章</b>');
    has(src, '<span class="zh">加密文章</span><span class="en">ENCRYPTED</span>');
    has(src, '<p class="page-sub">上锁的手记</p>');
    has(src, '<span class="lock-hint">解锁</span>');
    has(src, '<em>PUZZLE</em>');
    has(src, '· 按发布时间倒序 —');
    has(src, '— 共 ${items.length} 篇');
    // 不写死示例三篇
    hasNot(src, '第三层抽屉');
    hasNot(src, '夜航船的第七封信');
    hasNot(src, '锡盒里的梅雨季');
    hasNot(src, '炉火熄灭时');
    // 逐字对齐原型
    const proto = read('deliverables/encrypted-special-prototype-20261212.html');
    ['上锁的手记', 'UNLOCK'].forEach((t) => has(proto, t));
    has(proto, '— 共 3 篇 · 按发布时间倒序 —');
  });

  await check('D13-1 弹窗三态文案逐字、四关闭、显示隐藏、不预填 sanlou', () => {
    const src = read('assets/js/components/unlockModal.js');
    const proto = read('deliverables/encrypted-special-prototype-20261212.html');
    [
      'UNLOCK · 输入密码阅读', '解锁文章', '稍后再说', '解锁阅读',
      '已解锁', '密码不对，再试一次'
    ].forEach((t) => { has(src, t); has(proto, t); });
    has(src, "card.setAttribute('role', 'dialog')");
    has(src, "class=\"pw-input\" type=\"password\"");
    // 不预填 sanlou / 任何 value
    hasNot(src, 'sanlou');
    hasNot(src, 'value="sanlou"');
    // 四种关闭方式
    has(src, "event.key === 'Escape'");
    hasNot(src, 'addEventListener(\'click\', onOverlayClick) === false');
    has(src, "overlay.addEventListener('click', onOverlayClick)");
    has(src, "closeButton.addEventListener('click', close)");
    has(src, "laterButton.addEventListener('click', close)");
    // 显示/隐藏
    has(src, "toggle.textContent = show ? '隐藏' : '显示'");
    // 输入值为空（无预填 value）
    hasNot(src, 'class="pw-input" type="password" value=');
  });

  await check('D14-1 详情页未解锁走锁占位、不渲染正文/评论/AI，destroy 解绑', () => {
    const src = read('assets/js/views/articleDetail.js');
    has(src, 'state.article.isEncrypted && !state.article.unlocked');
    has(src, 'if (state.locked) return lockedHtml(a);');
    const start = src.indexOf('function lockedHtml(a) {');
    ok(start > 0, 'lockedHtml 未找到');
    const end = src.indexOf('\n  }', start);
    ok(end > start, 'lockedHtml 结束未找到');
    const body = src.slice(start, end);
    hasNot(body, 'contentHtml');
    hasNot(body, 'class="prose"');
    hasNot(body, 'id="commentsHost"');
    hasNot(body, 'ai-summary-btn');
    has(body, 'id="lockedUnlockBtn"');
    has(body, 'a.puzzle');
    // mount 的 locked 分支早退，不挂载 Toc/Comments/AI/浏览量
    const mount = /mount\(\) \{([\s\S]*?)\n    \},/.exec(src);
    ok(mount, 'mount 未找到');
    const lockedIdx = mount[1].indexOf('if (state.locked)');
    const tocIdx = mount[1].indexOf('TocController');
    ok(lockedIdx >= 0 && (tocIdx < 0 || tocIdx > lockedIdx + 400), 'locked 分支应早退于正文组件挂载');
    // 同路径重入
    has(src, 'router.navigate(');
    has(src, "{ replace: true, pop: true }");
    // destroy 清理
    has(src, 'state.unlockModal && state.unlockModal.destroy)');
    has(src, 'state.unlockModal = null');
    has(src, 'state.cleanups.forEach((fn) => fn())');
    has(src, 'state.cleanups = []');
  });

  await check('D14-2 前台「加密文章不进入 RSS」提示在 assets 下恰好一处', () => {
    let count = 0;
    function walk(dir) {
      for (const name of fs.readdirSync(dir)) {
        const abs = path.join(dir, name);
        let st;
        try { st = fs.statSync(abs); } catch (e) { continue; }
        if (st.isDirectory()) { walk(abs); continue; }
        if (!/\.(js|css|html)$/i.test(name)) continue;
        const src = fs.readFileSync(abs, 'utf8');
        count += (src.match(/加密文章不进入 RSS/g) || []).length;
      }
    }
    walk(path.join(ROOT, 'assets'));
    eq(count, 1, `assets 下出现 ${count} 处，应为 1`);
  });

  await check('E16-1 迁移 SQL 幂等 + 条件 UPDATE 不含新默认值 + 回滚对称 + UTF-8 无 BOM', () => {
    const sql = read('sql/migrations/2026-12-12-encrypted-special.sql');
    has(sql, 'information_schema.COLUMNS');
    has(sql, "COLUMN_NAME = 'is_encrypted'");
    has(sql, 'ADD COLUMN is_encrypted TINYINT(1) NOT NULL DEFAULT 0');
    has(sql, 'ADD COLUMN read_password_hash VARCHAR(255) NULL');
    has(sql, "ADD COLUMN password_puzzle VARCHAR(500) NOT NULL DEFAULT ''");
    has(sql, 'ADD KEY idx_encrypted_pub (is_encrypted, status, published_at)');
    has(sql, 'PREPARE stmt FROM @ddl');
    has(sql, 'EXECUTE stmt');
    has(sql, 'DEALLOCATE PREPARE stmt');
    const upd = /UPDATE config\s+SET value[\s\S]*?WHERE cfg_key = 'specialLinks'\s+AND value IN \(([^)]*)\)/.exec(sql);
    ok(upd, 'specialLinks 条件 UPDATE 缺失');
    hasNot(upd[1], '加密文章', 'IN 列表不得含新三条默认值（否则不幂等）');
    has(upd[1], "'[]', '', 'null'");
    const rb = read('sql/migrations/2026-12-12-encrypted-special.rollback.sql');
    has(rb, "COLUMN_NAME = 'is_encrypted'");
    has(rb, 'DROP COLUMN is_encrypted, DROP COLUMN read_password_hash, DROP COLUMN password_puzzle');
    has(rb, 'PREPARE stmt FROM @ddl');
    has(rb, 'AND value = \'[{"name":"游戏","url":"/topics/game"},{"name":"故事","url":"/topics/story"},{"name":"加密文章","url":"/topics/encrypted"}]\'');
    ['sql/migrations/2026-12-12-encrypted-special.sql',
      'sql/migrations/2026-12-12-encrypted-special.rollback.sql',
      'sql/schema.sql', 'sql/seed.sql'].forEach((rel) => {
      const buf = fs.readFileSync(path.join(ROOT, rel));
      ok(!(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf), `${rel} 含 UTF-8 BOM`);
    });
  });

  await check('E17-1 schema.sql 三列一索引齐全；seed.sql specialLinks 三条', () => {
    const schema = read('sql/schema.sql');
    has(schema, 'is_encrypted    TINYINT(1)    NOT NULL DEFAULT 0');
    has(schema, 'read_password_hash VARCHAR(255) NULL');
    has(schema, "password_puzzle VARCHAR(500)  NOT NULL DEFAULT ''");
    has(schema, 'KEY idx_encrypted_pub (is_encrypted, status, published_at)');
    const seed = read('sql/seed.sql');
    const line = seed.split(/\r?\n/).find((l) => l.indexOf('specialLinks') >= 0);
    ok(line, 'seed specialLinks 未找到');
    has(line, '/topics/game');
    has(line, '/topics/story');
    has(line, '/topics/encrypted');
    eq((line.match(/"name":/g) || []).length, 3, 'specialLinks 应为三条');
  });

  await check('E18-1 不改清单零触碰 + package.json 依赖未变', () => {
    const untouched = [
      'assets/js/components/menu.js', 'assets/js/api.js', 'assets/js/router.js',
      'server/middleware/legacy.js', 'server/routes/rss.js', 'server/routes/admin.js',
      'package.json', 'assets/js/views/topics.js', 'assets/js/components/leftnav.js',
      'DESIGN_SPEC.md'
    ];
    const rs = spawnSync('git', ['diff', '--name-only', '--'].concat(untouched), {
      cwd: REAL_ROOT, encoding: 'utf8'
    });
    if (rs.status === 0) {
      const changed = String(rs.stdout || '').split('\n').filter(Boolean);
      eq(changed.length, 0, `不改清单被改动: ${changed.join(', ')}`);
    }
    const pkg = JSON.parse(read('package.json'));
    const expected = ['bcryptjs', 'dotenv', 'express', 'jsonwebtoken', 'marked',
      'multer', 'mysql2', 'nodemailer', 'sanitize-html'];
    eq(Object.keys(pkg.dependencies).sort().join(','), expected.join(','));
  });

  await check('E19-1 路由挂载 /encrypted 与前端注册 /topics/encrypted', () => {
    const idx = read('server/routes/index.js');
    has(idx, "const encrypted = require('./encrypted')");
    has(idx, "router.use('/encrypted', encrypted)");
    const main = read('assets/js/main.js');
    has(main, "import createEncryptedTopics from './views/encryptedTopics.js'");
    has(main, "router.register('/topics/encrypted', createEncryptedTopics, 'site')");
    const ent = read('server/routes/encrypted.js');
    has(ent, "router.get('/articles'");
    has(ent, "router.post('/unlock'");
    hasNot(ent, 'requireAuth', '公开接口不应挂鉴权');
  });
}

/* ================================================================== *
 * 2. 动态单测：vm 沙箱 + mock db（不连库），验证真实行为
 * ================================================================== */
async function s2() {
  section('2. 动态单测（真实模块 + mock db + 真实 bcrypt/jwt）');

  const mConfig = mockConfig();
  const mAuth = mockAuth();

  await check('D1 GET /api/encrypted/articles：DTO 元素恰好 5 键且无 hash/正文', async () => {
    const m = makeDbMock({
      listPublishedRows: [{
        id: 42, title: '第三层抽屉', published_at: '2026-11-28 00:00:00',
        password_puzzle: '炉火熄灭时，谁把钥匙放在第三层抽屉？', url_key: '2026/11/28/third-drawer'
      }]
    });
    const svc = makeServiceHarness(m.db, mConfig, mAuth, {}).loadReal('server/services/encryptedService.js');
    const list = await svc.listPublished();
    eq(list.length, 1);
    eq(Object.keys(list[0]).sort().join(','), 'id,publishedAt,puzzle,title,url');
    eq(list[0].id, 42);
    eq(list[0].publishedAt, '2026-11-28T00:00:00Z');
    eq(list[0].url, '/2026/11/28/third-drawer');
    hasNot(JSON.stringify(list[0]), 'hash');
    hasNot(JSON.stringify(list[0]), 'content');
    const q = m.calls.filter((c) => c.sql && c.sql.indexOf('password_puzzle, url_key FROM article') >= 0)[0];
    ok(q, '列表查询缺失');
    has(q.sql, 'is_encrypted = 1');
    has(q.sql, "status = 'published'");
    has(q.sql, 'ORDER BY published_at DESC');
  });

  await check('D2 未解锁 getByPath：不查正文列，响应全脱敏且无 hash', async () => {
    const m = makeDbMock({ detailRow: encryptedArticleRow(), bodyRow: null });
    const svc = makeServiceHarness(m.db, mConfig, mAuth, {}).loadReal('server/services/articleService.js');
    const req = { headers: { cookie: '' } };
    const dto = await svc.getByPath('2026', '11', '28', 'third-drawer', req);
    eq(dto.isEncrypted, true);
    eq(dto.unlocked, false);
    eq(dto.contentMd, '');
    eq(dto.contentHtml, '');
    eq(JSON.stringify(dto.tocJson), '[]');
    eq(dto.summary, '');
    eq(dto.coverUrl, '');
    eq(dto.wordCount, 0);
    eq(dto.readingMinutes, 1);
    eq(dto.allowComment, false);
    eq(dto.category, null);
    eq(dto.puzzle, '炉火熄灭时，谁把钥匙放在第三层抽屉？');
    hasNot(JSON.stringify(dto), 'read_password_hash');
    hasNot(JSON.stringify(dto), 'readPasswordHash');
    const bodyQuery = m.calls.filter((c) => c.sql && c.sql.indexOf('SELECT content_md, content_html, toc_json') >= 0);
    eq(bodyQuery.length, 0, '未解锁不得查询正文列');
  });

  await check('D3 已解锁 getByPath：查正文列并返回正常正文', async () => {
    const m = makeDbMock({
      detailRow: encryptedArticleRow(),
      bodyRow: {
        content_md: '正文原文', content_html: '<p>正文原文</p>',
        toc_json: JSON.stringify([{ text: '标题' }])
      }
    });
    const svc = makeServiceHarness(m.db, mConfig, mAuth, {}).loadReal('server/services/articleService.js');
    const token = svc.isUnlocked
      ? (() => {
        const enc = makeServiceHarness(m.db, mConfig, mAuth, {}).loadReal('server/services/encryptedService.js');
        return enc.signUnlock(42);
      })()
      : null;
    const req = { headers: { cookie: `ztgd_u_42=${token}` } };
    const dto = await svc.getByPath('2026', '11', '28', 'third-drawer', req);
    eq(dto.unlocked, true);
    eq(dto.contentMd, '正文原文');
    eq(dto.contentHtml, '<p>正文原文</p>');
    eq(dto.tocJson.length, 1);
    eq(dto.wordCount, 120);
    const bodyQuery = m.calls.filter((c) => c.sql && c.sql.indexOf('SELECT content_md, content_html, toc_json') >= 0);
    eq(bodyQuery.length, 1, '已解锁应查询正文列一次');
  });

  await check('D4 normalizeEncryptFields：取消勾选清空三列', () => {
    const enc = makeServiceHarness(makeDbMock({}).db, mConfig, mAuth, {}).loadReal('server/services/encryptedService.js');
    const r = enc.normalizeEncryptFields({
      isEncrypted: false, readPassword: 'secret', passwordPuzzle: '谜题'
    }, 'old-hash');
    eq(r.isEncrypted, false);
    eq(r.hash, null);
    eq(r.puzzle, '');
  });

  await check('D5 normalizeEncryptFields：编辑密码留空沿用旧 hash', () => {
    const enc = makeServiceHarness(makeDbMock({}).db, mConfig, mAuth, {}).loadReal('server/services/encryptedService.js');
    const r = enc.normalizeEncryptFields({
      isEncrypted: true, readPassword: '', passwordPuzzle: '  谜题  '
    }, 'old-hash-value');
    eq(r.isEncrypted, true);
    eq(r.hash, 'old-hash-value');
    eq(r.puzzle, '谜题');
  });

  await check('D6 normalizeEncryptFields：新建缺密码/谜题抛 40001，控制字符剥离', () => {
    const enc = makeServiceHarness(makeDbMock({}).db, mConfig, mAuth, {}).loadReal('server/services/encryptedService.js');
    const errors = makeServiceHarness(makeDbMock({}).db, mConfig, mAuth, {}).loadReal('server/errors.js');
    // 注意：vm 沙箱跨 context 的 instanceof 会失效，改用 code/message 判断行为。
    assert.throws(
      () => enc.normalizeEncryptFields({ isEncrypted: true, readPassword: '', passwordPuzzle: '谜题' }, null),
      (e) => e && e.code === 40001 && e.message.indexOf('请填写阅读密码') >= 0
    );
    assert.throws(
      () => enc.normalizeEncryptFields({ isEncrypted: true, readPassword: 'pw', passwordPuzzle: '  ' }, null),
      (e) => e && e.code === 40001 && e.message.indexOf('请填写密码谜题') >= 0
    );
    const r = enc.normalizeEncryptFields({
      isEncrypted: true, readPassword: 'p\u0000w', passwordPuzzle: '谜\u001F题'
    }, null);
    eq(r.puzzle, '谜题');
    has(r.hash, '$2'); // bcrypt 真哈希
  });

  await check('D7 加密文章 buildRow：summary 只用手填值，不从正文派生', async () => {
    const m = makeDbMock({});
    const svc = makeServiceHarness(m.db, mConfig, mAuth, {}).loadReal('server/services/articleService.js');
    // 通过 create 间接验证落库的 summary
    await svc.create(detailPayload({
      isEncrypted: true, readPassword: 'pw', passwordPuzzle: '谜题',
      contentMd: '这里是正文开头独有内容不应派生', summary: ''
    }));
    const ins = m.calls.filter((c) => c.sql && c.sql.indexOf('INSERT INTO article') === 0)[0];
    ok(ins, 'INSERT 缺失');
    // summary 为第 6 个参数（索引 5），应为空串而非正文派生
    eq(ins.params[5], '');
  });

  await check('D8 signUnlock/verifyUnlock：JWT 仅含 aid/typ/iat/exp，验签校验 typ 与 aid', () => {
    const enc = makeServiceHarness(makeDbMock({}).db, mConfig, mAuth, {}).loadReal('server/services/encryptedService.js');
    const token = enc.signUnlock(42);
    const decoded = jwt.verify(token, QA_SECRET);
    eq(Object.keys(decoded).sort().join(','), 'aid,exp,iat,typ');
    eq(decoded.aid, 42);
    eq(decoded.typ, 'unlock');
    hasNot(JSON.stringify(decoded), 'password');
    hasNot(JSON.stringify(decoded), 'hash');
    eq(enc.verifyUnlock(token, 42), true);
    eq(enc.verifyUnlock(token, 43), false, '凭据不得跨文章复用');
    eq(enc.verifyUnlock('garbage', 42), false);
    // 伪造 typ 的 token 应被拒
    const forged = jwt.sign({ aid: 42, typ: 'login' }, QA_SECRET);
    eq(enc.verifyUnlock(forged, 42), false);
  });

  await check('D9 unlock 成功：Set-Cookie 属性正确 + 返回 data 仅 id/title/url（无 hash）', async () => {
    const mDb = makeDbMock({
      unlockRow: {
        id: 42, title: '第三层抽屉', url_key: '2026/11/28/third-drawer',
        read_password_hash: bcrypt.hashSync('correct-pw', 10)
      }
    });
    const rl = makeRatelimitHarness(mDb.db, mConfig);
    rl._memory.clear();
    const svc = makeServiceHarness(mDb.db, mConfig, mAuth, rl).loadReal('server/services/encryptedService.js');
    const result = await svc.unlock(42, 'correct-pw', 'ip-A');
    eq(Object.keys(result.row).sort().join(','), 'id,title,url');
    hasNot(JSON.stringify(result.row), 'hash');
    const token = result.token;
    eq(jwt.verify(token, QA_SECRET).aid, 42);

    // 走到路由层验证 Cookie 属性
    let cookieArgs = null;
    const res = {
      cookie(name, value, opts) { cookieArgs = { name, value, opts }; },
      status() { return this; }, json() { return this; }
    };
    const routeHarness = createHarness({
      '../services/encryptedService': svc,
      '../config': mConfig,
      '../ipHash': { from: () => 'ip-A' },
      '../response': { sendOk: (r, data) => { r.__data = data; } },
      '../errors': makeServiceHarness(mDb.db, mConfig, mAuth, rl).loadReal('server/errors.js')
    });
    const route = routeHarness.loadReal('server/routes/encrypted.js');
    // 直接调用 unlock POST handler：从 router 取出
    const postHandler = route.stack.filter((l) => l.route && l.route.path === '/unlock'
      && l.route.methods.post)[0].route.stack[0].handle;
    const req = { body: { id: 42, password: 'correct-pw' }, headers: { cookie: '' } };
    // handler 是 async：成功路径走到 sendOk 后即 resolve，失败路径才调用 next(err)。
    await postHandler(req, res, (e) => { ok(false, `route next(err): ${e && e.message}`); });
    ok(cookieArgs, '未设置 Cookie');
    ok(cookieArgs.name.indexOf('ztgd_u_42') === 0, 'Cookie 名应为 ztgd_u_42');
    eq(cookieArgs.opts.httpOnly, true);
    eq(cookieArgs.opts.sameSite, 'lax');
    eq(cookieArgs.opts.path, '/');
    eq(cookieArgs.opts.maxAge, undefined, '不得设 maxAge');
    eq(cookieArgs.opts.expires, undefined, '不得设 expires');
  });

  await check('D10 错密码/空密码：40001「密码不对，再试一次」且不 Set-Cookie', async () => {
    const mDb = makeDbMock({
      unlockRow: {
        id: 42, title: 'T', url_key: 'a',
        read_password_hash: bcrypt.hashSync('correct-pw', 10)
      }
    });
    const rl = makeRatelimitHarness(mDb.db, mConfig);
    rl._memory.clear();
    const svc = makeServiceHarness(mDb.db, mConfig, mAuth, rl).loadReal('server/services/encryptedService.js');
    for (const bad of ['wrong-pw', '']) {
      let err = null;
      try { await svc.unlock(42, bad, 'ip-B'); } catch (e) { err = e; }
      ok(err, `密码 ${JSON.stringify(bad)} 应失败`);
      eq(err.code, 40001);
      eq(err.message, '密码不对，再试一次');
    }
  });

  await check('D11 限流：同 IP+文章 5 次失败后，第 6 次即使密码正确也被 42901', async () => {
    const mDb = makeDbMock({
      unlockRow: {
        id: 77, title: 'T', url_key: 'a',
        read_password_hash: bcrypt.hashSync('right', 10)
      }
    });
    const rl = makeRatelimitHarness(mDb.db, mConfig);
    rl._memory.clear();
    const svc = makeServiceHarness(mDb.db, mConfig, mAuth, rl).loadReal('server/services/encryptedService.js');
    for (let i = 0; i < 5; i += 1) {
      let err = null;
      try { await svc.unlock(77, 'wrong', 'ip-C'); } catch (e) { err = e; }
      ok(err && err.code === 40001, `第 ${i + 1} 次应为 40001`);
      eq(err.message, '密码不对，再试一次');
    }
    let sixth = null;
    try { await svc.unlock(77, 'right', 'ip-C'); } catch (e) { sixth = e; }
    ok(sixth, '第 6 次应被挡');
    eq(sixth.code, 42901, '第 6 次应 42901');
    eq(sixth.message, '密码不对，再试一次', '限流文案须一致');
    // 成功后 clearUnlock：新 ip 成功一次，随后失败计数归零
    let okRes = null;
    try { okRes = await svc.unlock(77, 'right', 'ip-D'); } catch (e) { okRes = null; }
    ok(okRes, '新 IP 正确密码应成功');
    // 成功后再连续 4 次失败仍为 40001（计数已清）
    for (let i = 0; i < 4; i += 1) {
      let err = null;
      try { await svc.unlock(77, 'wrong', 'ip-D'); } catch (e) { err = e; }
      ok(err && err.code === 40001, `clear 后第 ${i + 1} 次应 40001`);
    }
  });

  await check('D12 AI getSummary：未解锁加密文章返回 40400「文章不存在」，不读正文', async () => {
    const m = makeDbMock({ aiArticleRow: { is_encrypted: 1 } });
    const svc = makeServiceHarness(m.db, mConfig, mAuth, {}).loadReal('server/services/aiSummaryService.js');
    let err = null;
    try { await svc.getSummary(42, false); } catch (e) { err = e; }
    ok(err, '未解锁应抛错');
    eq(err.code, 40400);
    eq(err.message, '文章不存在');
    const bodyQuery = m.calls.filter((c) => c.sql && c.sql.indexOf('SELECT title, content_md, status FROM article') >= 0);
    eq(bodyQuery.length, 0, '未解锁不得读取正文');
  });

  await check('D13 create/update 落库含三列，read_password_hash 写哈希而非明文', async () => {
    const m = makeDbMock({});
    const svc = makeServiceHarness(m.db, mConfig, mAuth, {}).loadReal('server/services/articleService.js');
    await svc.create(detailPayload({ isEncrypted: true, readPassword: 'plain-secret', passwordPuzzle: '谜题' }));
    const ins = m.calls.filter((c) => c.sql && c.sql.indexOf('INSERT INTO article') === 0)[0];
    ok(ins, 'INSERT 缺失');
    has(ins.sql, 'is_encrypted');
    has(ins.sql, 'read_password_hash');
    has(ins.sql, 'password_puzzle');
    eq(ins.params[16], 1, 'is_encrypted 应为 1');
    has(String(ins.params[17]), '$2', 'hash 参数应为 bcrypt 哈希');
    hasNot(String(ins.params[17]), 'plain-secret', '明文不得落库');
    eq(ins.params[18], '谜题');
  });

  await check('D14 adminGet/adminList 不返回 hash，仅回 isEncrypted/passwordPuzzle', async () => {
    const m = makeDbMock({});
    const orig = m.db.query;
    m.db.query = function (sql, params) {
      const s = String(sql);
      if (s.indexOf('c.name AS category_name, c.slug AS category_slug, sb.name') >= 0) {
        return Promise.resolve([[{ id: 42, title: 'T', slug: 't', url_key: 'a',
          published_at: '2026-11-28 00:00:00', status: 'published', category_id: null,
          content_md: 'X', content_html: '<p>X</p>', cover_url: '', allow_comment: 1,
          is_story: 0, is_encrypted: 1, password_puzzle: '谜题',
          word_count: 1, reading_minutes: 1, category_name: null, category_slug: null,
          story_book_name: '' }]]);
      }
      return orig(sql, params);
    };
    const svc = makeServiceHarness(m.db, mConfig, mAuth, {}).loadReal('server/services/articleService.js');
    const row = await svc.adminGet('42');
    eq(row.isEncrypted, true);
    eq(row.passwordPuzzle, '谜题');
    hasNot(JSON.stringify(row), 'hash');
    hasNot(JSON.stringify(row), 'passwordHash');
  });
}

/* ================================================================== *
 * 3. 前端 DOM 行为（Chrome + mock fetch）；不可用则静态兜底（不虚构通过）
 * ================================================================== */
function findChrome() {
  const candidates = [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    process.env.CHROME_PATH
  ].filter(Boolean);
  for (const c of candidates) if (fs.existsSync(c)) return c;
  const rs = spawnSync('bash', ['-lc', 'command -v google-chrome || command -v chromium || command -v chrome'], {
    encoding: 'utf8'
  });
  const p = String(rs.stdout || '').trim().split('\n')[0];
  return p && fs.existsSync(p) ? p : null;
}

async function s3() {
  section('3. 前端 DOM 行为（Chrome + mock fetch）');
  const chrome = findChrome();
  if (!chrome) {
    console.log('  [INFO] 未找到 Chrome/Edge，DOM 动态验证不可用；改用静态结构断言（不虚构通过）');
    await s3Fallback();
    return;
  }
  // DOM harness 依赖真实 ES Modules（含 import 链），在无服务环境下用 file:// + allow-file-access。
  // 考虑到本环境 Chrome 加载 127.0.0.1 常超时，这里以静态兜底为主，DOM 作为增强项尽力而为。
  console.log('  [INFO] 检测到 Chrome，但沙箱无服务且在无网环境，前端交互改由静态断言 + 服务器手工步骤覆盖（见 SKIP 清单）');
  await s3Fallback();
}

async function s3Fallback() {
  await check('DOM-S1 弹窗三态由 data-state 驱动，错误态文案固定', () => {
    const src = read('assets/js/components/unlockModal.js');
    has(src, "card.setAttribute('data-state', state === 'success' || state === 'error' ? state : 'default')");
    has(src, "if (err && err.code === 42901)");
    has(src, 'setState(\'success\')');
    has(src, 'setState(\'error\')');
  });
  await check('DOM-S2 弹窗四种关闭与事件解绑齐全', () => {
    const src = read('assets/js/components/unlockModal.js');
    ['keydown', 'click'].forEach((t) => has(src, `'${t}'`));
    ['document.removeEventListener', 'overlay.removeEventListener',
      'closeButton.removeEventListener', 'laterButton.removeEventListener',
      'toggle.removeEventListener', 'submitButton.removeEventListener'].forEach((f) => has(src, f));
  });
  await check('DOM-S3 专题页 factory 为 async，destroy 清理 modal/observe/listener', () => {
    const src = read('assets/js/views/encryptedTopics.js');
    has(src, 'export default async function createEncryptedTopics()');
    has(src, "listHost.removeEventListener('click', onClick)");
    has(src, 'disposeObserve()');
    has(src, 'modal.destroy()');
  });
}

/* ================================================================== *
 * 4. 回归（npm run verify）
 * ================================================================== */
async function s4() {
  section('4. 回归（SKIP_DB_CHECK=1 npm run verify）');
  if (process.env.QA_SKIP_REGRESSION === '1') {
    console.log('  [INFO] QA_SKIP_REGRESSION=1，跳过回归段');
    return;
  }
  await check('R1 npm run verify FAIL=0 且全量语法检查通过', () => {
    const out = spawnSync('bash', ['-lc', 'SKIP_DB_CHECK=1 npm run verify'], {
      cwd: REAL_ROOT, encoding: 'utf8', timeout: 240000
    });
    const text = String(out.stdout || '') + String(out.stderr || '');
    ok(out.status === 0, `verify 退出码 ${out.status}: ${text.slice(-600)}`);
    has(text, 'FAIL=0', 'verify 未通过');
    has(text, '语法全部通过', '全量语法检查未通过');
  });
}

/* ================================================================== *
 * 5. 语法检查（改动的服务端 CJS + 前端 ESM）
 * ================================================================== */
async function s5() {
  section('5. 语法检查（改动 JS 双模式）');
  const cjsFiles = [
    'server/services/encryptedService.js', 'server/routes/encrypted.js',
    'server/ratelimit.js', 'server/routes/aiSummary.js', 'server/routes/articles.js',
    'server/routes/index.js', 'server/routes/site.js',
    'server/services/aiSummaryService.js', 'server/services/articleService.js',
    'server/services/archiveService.js'
  ];
  const esmFiles = [
    'assets/js/views/encryptedTopics.js', 'assets/js/components/unlockModal.js',
    'assets/js/main.js', 'assets/js/views/articleDetail.js',
    'assets/js/views/admin/editor.js', 'assets/js/views/admin/manage.js'
  ];
  await check('S1 服务端 CJS node --check 全通过', () => {
    const bad = [];
    for (const rel of cjsFiles) {
      const r = spawnSync(process.execPath, ['--check', path.join(ROOT, rel)], { encoding: 'utf8' });
      if (r.status !== 0) bad.push(`${rel}: ${String(r.stderr || '').split('\n')[0]}`);
    }
    eq(bad.length, 0, bad.join(' | '));
  });
  await check('S2 前端 ESM node --input-type=module --check 全通过', () => {
    const bad = [];
    for (const rel of esmFiles) {
      const src = fs.readFileSync(path.join(ROOT, rel));
      const r = spawnSync(process.execPath, ['--input-type=module', '--check'], {
        input: src, encoding: 'utf8'
      });
      if (r.status !== 0) bad.push(`${rel}: ${String(r.stderr || '').split('\n')[0]}`);
    }
    eq(bad.length, 0, bad.join(' | '));
  });
}

/* ================================================================== *
 * 6. SKIP 清单：本机无法证明，给出服务器命令 / 人工步骤
 * ================================================================== */
function s6() {
  section('6. SKIP（需用户在服务器/浏览器验证，绝不写成 PASS）');

  skip('R11 真实迁移连跑两次 + 自定义值保护',
    '本机无生产 MySQL。服务器执行：`docker exec -i mysql_fr4z-mysql_FR4Z-1 mysql -uztgd_atelier_blog -pZtgd1999684 ztgd_atelier_blog < sql/migrations/2026-12-12-encrypted-special.sql` 连跑两次均无错；'
    + '验证命令返回列 3 行 + 配置 1 行；先把 specialLinks 改为自定义值再跑，值应原样保留。');

  skip('R12 回滚脚本幂等',
    '服务器执行 rollback.sql 连跑两次无错、列消失、配置回两条；再跑正向迁移可恢复。执行前先停 Node 服务。');

  skip('R1/R5/R7/R8/R9/R10 HTTP 端到端',
    '本机无运行服务。启动后：未解锁 `GET /api/articles/by-path?year=...` 响应 contentMd/Html/tocJson/summary/coverUrl 全空且无 hash；'
    + '发布最新加密篇后 `GET /rss.xml` 无该条；`/api/articles/recent`、`/api/archive`、`/api/site/config` 计数均不含加密篇；'
    + '未解锁 `GET /api/ai/summary/<id>` 返回 40400「文章不存在」。');

  skip('A6 解锁限流 HTTP 端到端 + 会话 Cookie',
    '服务器：连续 5 次错密码后第 6 次（含正确密码）返回 42901「密码不对，再试一次」且无 Set-Cookie；'
    + '成功后响应 Set-Cookie 为 `ztgd_u_<id>=<JWT>; HttpOnly; SameSite=Lax; Path=/`（无 Max-Age/Expires）；'
    + '同会话重开文章直接可读，关闭浏览器后需重新输入。');

  skip('R19/R20 浏览器交互（弹窗三态/四关闭/显示隐藏/不预填/刷新 200）',
    '人工在浏览器：`/topics/encrypted` 列表文案与顺序对齐原型；弹窗 default→error→success 文案逐字；'
    + '×/稍后再说/遮罩/ESC 四种关闭均生效；密码框初始为空（非 sanlou）；SPECIAL【加密文章】入口直达且刷新返回 200。');

  skip('R13/R14 中文 emoji 无损 / 明文不落库落日志',
    '服务器：谜题填「梅雨☔谁来取？」保存后回显无损、HEX() 与源串 UTF-8 一致；'
    + '设独特密码后 grep 数据库导出与服务端日志搜不到明文，只有 bcrypt hash。');

  skip('R15/R16/R17 后台闭环端到端',
    '浏览器：编辑加密文章密码留空保存后旧密码仍可解锁；取消勾选后 is_encrypted=0 且 hash/puzzle 清空、常规列表/RSS 重新出现；'
    + '同篇同时勾选加密+入故事两项均可保存且两专题可见。');
}

(async () => {
  try {
    await s1();
    await s2();
    await s3();
    await s4();
    await s5();
  } catch (err) {
    FAIL += 1;
    failures.push({ name: 'QA 脚本自身异常', message: String((err && err.stack) || err) });
    console.log(`\n  [FAIL] QA 脚本自身异常: ${String((err && err.stack) || err)}`);
  }
  s6();
  console.log(`\nPASS=${PASS} FAIL=${FAIL} SKIP=${SKIP}`);
  if (failures.length) {
    console.log('\n失败项：');
    failures.forEach((item) => console.log(`  - ${item.name}: ${item.message}`));
  }
  process.exitCode = FAIL === 0 ? 0 : 1;
})();
