'use strict';

/**
 * 故事专题独立 QA（任务 #5）
 * 目标：证明行为正确，而非只证明文件存在。
 * 约束：只读工作区；不连生产库；不修改任何生产代码 / SQL / docs / 他人脚本。
 * 用法：node scripts/qa-story-topic.js
 *       QA_SKIP_REGRESSION=1 / QA_SKIP_DOM=1 / QA_SKIP_MUTATION=1 可分段跑。
 *       QA_ROOT=<dir> 用于变异检测子进程（只读镜像根目录）。
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const os = require('os');
const http = require('http');
const { pathToFileURL } = require('url');
const { spawnSync } = require('child_process');

const REAL_ROOT = path.resolve(__dirname, '..');
const ROOT = process.env.QA_ROOT ? path.resolve(process.env.QA_ROOT) : REAL_ROOT;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let PASS = 0;
let FAIL = 0;
const failures = [];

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
function eq(a, b, m) {
  assert.strictEqual(a, b, m || `expected=${JSON.stringify(b)} actual=${JSON.stringify(a)}`);
}
function ok(v, m) { assert.ok(v, m || 'expected truthy'); }
function has(str, part, m) { ok(String(str).indexOf(part) >= 0, m || `missing "${part}"`); }
function hasNot(str, part, m) { ok(String(str).indexOf(part) < 0, m || `should not contain "${part}"`); }

/* ------------------------------------------------------------------ *
 * vm 沙箱：从 ROOT 加载真实 CommonJS 模块，允许注入 db / errors 等桩。
 * ------------------------------------------------------------------ */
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
      return require(id);
    };
    const sandbox = {
      module: mod, exports: mod.exports, require: localRequire,
      __dirname: path.dirname(abs), __filename: abs,
      process, console, Buffer, URL, Date, Math, JSON, Promise, Intl,
      setTimeout, clearTimeout, setImmediate, clearImmediate,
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
  const books = (o.books || []).map((b) => Object.assign({}, b));
  let nextBookId = o.nextBookId || 1;

  function handler(sql, params) {
    const s = String(sql);
    const p = params || [];
    calls.push({ sql: s, params: p });
    if (s.indexOf('SELECT id FROM story_book WHERE normalized_name') === 0) {
      const found = books.filter((b) => b.normalized_name === p[0]);
      return Promise.resolve([found.length ? [{ id: found[0].id }] : []]);
    }
    if (s.indexOf('INSERT INTO story_book') === 0) {
      const row = { id: o.dupOnInsert ? (o.dupBookId || 88) : nextBookId++, name: p[0], normalized_name: p[1] };
      books.push(row);
      if (o.dupOnInsert) {
        const e = new Error('mock ER_DUP_ENTRY');
        e.code = 'ER_DUP_ENTRY';
        return Promise.reject(e);
      }
      return Promise.resolve([{ insertId: row.id }]);
    }
    if (s.indexOf('SELECT id, name FROM story_book') === 0) return Promise.resolve([o.listBooks || []]);
    if (s.indexOf('SELECT id, title, url_key, published_at, story_book_id FROM article') === 0) {
      return Promise.resolve([o.listArticles || []]);
    }
    if (s.indexOf('SELECT id FROM article WHERE url_key') === 0) return Promise.resolve([[]]);
    if (s.indexOf('SELECT id FROM article WHERE id') === 0) return Promise.resolve([[{ id: 42 }]]);
    if (s.indexOf('SELECT id FROM category') === 0) return Promise.resolve([[]]);
    if (s.indexOf('SELECT id FROM tag') === 0) return Promise.resolve([[]]);
    if (s.indexOf('INSERT INTO tag') === 0) return Promise.resolve([{ insertId: 7 }]);
    if (s.indexOf('INSERT IGNORE INTO article_tag') === 0) return Promise.resolve([{}]);
    if (s.indexOf('DELETE FROM article_tag') === 0) return Promise.resolve([{}]);
    if (s.indexOf('INSERT INTO article') === 0) return Promise.resolve([{ insertId: 42 }]);
    if (s.indexOf('UPDATE article SET') === 0) return Promise.resolve([{ affectedRows: 1 }]);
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
  return { db, calls, books };
}

function serviceHarness(m) {
  return createHarness({ '../db': m.db, 'server/db.js': m.db });
}
function articlePayload(extra) {
  return Object.assign({
    title: '测试文章', contentMd: '正文内容', status: 'draft', publishedAt: '2026-12-08 00:00:00'
  }, extra || {});
}
function articleInsertCall(calls) {
  return calls.filter((c) => c.sql && c.sql.indexOf('INSERT INTO article') === 0)[0];
}
function articleUpdateCall(calls) {
  return calls.filter((c) => c.sql && c.sql.indexOf('UPDATE article SET') === 0)[0];
}
function bookSelectCalls(calls) {
  return calls.filter((c) => c.sql && c.sql.indexOf('SELECT id FROM story_book WHERE normalized_name') === 0);
}
function bookInsertCalls(calls) {
  return calls.filter((c) => c.sql && c.sql.indexOf('INSERT INTO story_book') === 0);
}

/* ================================================================== *
 * 1. 静态断言
 * ================================================================== */
async function s1() {
  section('1. 静态断言（源码结构 / 迁移 / 契约）');

  await check('S1 迁移幂等条件与二进制唯一键', () => {
    const sql = read('sql/migrations/2026-12-08-story-topic.sql');
    has(sql, 'information_schema.TABLES');
    has(sql, "TABLE_NAME = 'story_book'");
    has(sql, 'CREATE TABLE IF NOT EXISTS story_book');
    has(sql, 'information_schema.COLUMNS');
    has(sql, "COLUMN_NAME = 'is_story'");
    has(sql, 'ADD COLUMN is_story TINYINT(1) NOT NULL DEFAULT 0');
    has(sql, 'ADD COLUMN story_book_id BIGINT UNSIGNED NULL');
    has(sql, 'ADD KEY idx_story_book (story_book_id, status, published_at)');
    has(sql, 'normalized_name VARCHAR(100) NOT NULL COLLATE utf8mb4_0900_bin');
    has(sql, 'UNIQUE KEY uk_normalized_name');
    has(sql, 'PREPARE stmt FROM @ddl');
    has(sql, 'EXECUTE stmt');
    has(sql, 'DEALLOCATE PREPARE stmt');
    const upd = /UPDATE config\s+SET value[\s\S]*?WHERE cfg_key = 'specialLinks'\s+AND value IN \(([^)]*)\)/.exec(sql);
    ok(upd, 'specialLinks 条件 UPDATE 缺失');
    hasNot(upd[1], '故事', 'IN 列表不得含新默认值（否则不幂等）');
  });

  await check('S2 回滚脚本幂等且对称', () => {
    const sql = read('sql/migrations/2026-12-08-story-topic.rollback.sql');
    has(sql, "COLUMN_NAME = 'is_story'");
    has(sql, 'DROP COLUMN is_story, DROP COLUMN story_book_id');
    has(sql, 'DROP TABLE IF EXISTS story_book');
    has(sql, "WHERE cfg_key = 'specialLinks'");
    has(sql, "AND value = '[{\"name\":\"游戏\",\"url\":\"/topics/game\"},{\"name\":\"故事\",\"url\":\"/topics/story\"}]'");
    has(sql, 'PREPARE stmt FROM @ddl');
  });

  await check('S3 schema.sql 同步（两列 + 索引 + 表）', () => {
    const sql = read('sql/schema.sql');
    has(sql, 'is_story        TINYINT(1)    NOT NULL DEFAULT 0');
    has(sql, 'story_book_id   BIGINT UNSIGNED NULL');
    has(sql, 'KEY idx_story_book (story_book_id, status, published_at)');
    has(sql, 'CREATE TABLE IF NOT EXISTS story_book');
    has(sql, 'COLLATE utf8mb4_0900_bin');
    has(sql, 'UNIQUE KEY uk_normalized_name (normalized_name)');
  });

  await check('S4 seed.sql 同步（specialLinks 含故事）', () => {
    const sql = read('sql/seed.sql');
    has(sql, "('specialLinks',    '[{\"name\":\"游戏\",\"url\":\"/topics/game\"},{\"name\":\"故事\",\"url\":\"/topics/story\"}]', 'json')");
  });

  await check('S5 BACKUP_TABLES 含 story_book', () => {
    const js = read('server/routes/admin.js');
    const m = /const BACKUP_TABLES = \[([^\]]*)\]/.exec(js);
    ok(m, 'BACKUP_TABLES 未找到');
    ok(m[1].indexOf("'story_book'") >= 0, 'BACKUP_TABLES 缺少 story_book');
  });

  await check('S6 后端路由挂载且 stories 无鉴权', () => {
    const index = read('server/routes/index.js');
    has(index, "const stories = require('./stories')");
    has(index, "router.use('/stories', stories)");
    const route = read('server/routes/stories.js');
    has(route, "router.get('/'");
    has(route, 'storyService.listBooks()');
    has(route, 'response.sendOk');
    hasNot(route, 'requireAuth', '公开读取接口不应挂 requireAuth');
    const admin = read('server/routes/admin.js');
    has(admin, 'router.use(auth.requireAuth)');
    has(admin, "router.post('/articles'");
    has(admin, "router.put('/articles/:id'");
  });

  await check('S7 前端路由注册', () => {
    const js = read('assets/js/main.js');
    has(js, "import createStoryTopics from './views/storyTopics.js'");
    has(js, "router.register('/topics/story', createStoryTopics, 'site')");
    ok(fs.existsSync(path.join(ROOT, 'assets/js/views/storyTopics.js')), 'storyTopics.js 不存在');
  });

  await check('S8 topics 页故事卡', () => {
    const js = read('assets/js/views/topics.js');
    has(js, 'href="/topics/story"');
    has(js, 'STORY');
    has(js, '故事');
    has(js, 'data-link');
  });

  await check('S9 storyTopics 视图契约（fetch / DTO / 样式类）', () => {
    const js = read('assets/js/views/storyTopics.js');
    has(js, "api.get('/api/stories')");
    has(js, 'articleCount');
    has(js, 'publishedAt');
    has(js, 'escapeHtml');
    has(js, 'story-book');
    has(js, 'story-chapter');
    has(js, 'story-empty');
    has(js, 'render()');
    has(js, 'mount()');
    has(js, 'destroy()');
  });

  await check('E1 editor 字段存在', () => {
    const js = read('assets/js/views/admin/editor.js');
    ['edStory', 'edStoryBookField', 'edStoryBook', 'edStoryBookOptions'].forEach((id) => {
      has(js, `id="${id}"`);
      has(js, `#${id}`);
    });
  });

  await check('E2 editor 勾选显隐逻辑', () => {
    const js = read('assets/js/views/admin/editor.js');
    has(js, 'function syncStoryField()');
    has(js, 'field.hidden = !checked');
    has(js, "field.style.display = checked ? '' : 'none'");
    has(js, "storyCheck.addEventListener('change', syncStoryField)");
    has(js, 'syncStoryField();');
  });

  await check('E3 editor 空名校验 + toast + focus', () => {
    const js = read('assets/js/views/admin/editor.js');
    has(js, '勾选了【是否添加入故事】请填写属于哪本书');
    has(js, "bookInput.focus()");
    has(js, 'type: \'error\'');
    has(js, "cleaned.length > 100");
    has(js, '书名不能超过 100 字');
  });

  await check('E4 editor payload 含 isStory/storyBook', () => {
    const js = read('assets/js/views/admin/editor.js');
    const block = /const payload = \{([\s\S]*?)\n    \};/.exec(js);
    ok(block, 'payload 构造块未找到');
    has(block[1], 'isStory', 'payload 缺少 isStory');
    has(block[1], 'storyBook', 'payload 缺少 storyBook');
    has(js, 'const isStory = Boolean((qs(\'#edStory\') || {}).checked)');
    has(js, "const storyBook = isStory ? String((qs('#edStoryBook') || {}).value || '') : ''");
  });

  await check('E5 editor 草稿持久化与恢复含故事字段', () => {
    const js = read('assets/js/views/admin/editor.js');
    has(js, '        isStory,');
    has(js, '        storyBook,');
    has(js, 'check.checked = Boolean(draft.isStory)');
    has(js, 'bookInput.value = String(draft.storyBook || \'\')');
    has(js, 'draftStory === serverStory');
    has(js, 'draftBook === serverBook');
  });

  await check('C1 CSS story-* 样式类存在', () => {
    const css = read('assets/css/components.css');
    ['.story-view', '.story-back', '.story-list', '.story-book', '.story-book__head',
      '.story-book__name', '.story-book__count', '.story-chapters', '.story-chapter',
      '.story-chapter__link', '.story-chapter__date', '.story-empty'].forEach((cls) => has(css, cls));
  });

  await check('X1 specialLinks 无覆盖风险（窄条件 + 不含新默认值）', () => {
    const sql = read('sql/migrations/2026-12-08-story-topic.sql');
    const updates = sql.match(/UPDATE config[\s\S]*?;/g) || [];
    eq(updates.length, 1, '迁移中应只有一条 config UPDATE');
    has(updates[0], "WHERE cfg_key = 'specialLinks'");
    has(updates[0], "AND value IN ('[]', '', 'null', '[{\"name\":\"游戏\",\"url\":\"/topics/game\"}]')");
    const menu = read('assets/js/components/menu.js');
    has(menu, 'specialLinks');
    hasNot(menu, '/topics/story', '菜单逻辑不得硬编码故事入口，应由配置驱动');
  });

  await check('X2 无新增依赖', () => {
    const pkg = JSON.parse(read('package.json'));
    const expected = ['bcryptjs', 'dotenv', 'express', 'jsonwebtoken', 'marked',
      'multer', 'mysql2', 'nodemailer', 'sanitize-html'];
    eq(Object.keys(pkg.dependencies).sort().join(','), expected.join(','));
  });

  await check('X3 未修改他人未提交脚本（本脚本为唯一新增）', () => {
    const rs = spawnSync('git', ['status', '--short', '--', 'scripts/'], {
      cwd: REAL_ROOT, encoding: 'utf8'
    });
    if (rs.status !== 0) return; // 非 git 环境跳过
    const lines = String(rs.stdout || '').split('\n').filter(Boolean);
    // 只校验「已跟踪文件被修改」；他人新脚本的 ?? 未跟踪文件不在本次 QA 管辖范围。
    const unexpected = lines.filter((line) => /^\s*[MDARCU]\s+scripts\//.test(line)
      && line.indexOf('qa-story-topic.js') < 0);
    ok(unexpected.length === 0, `scripts/ 存在他人未提交改动: ${unexpected.join(' | ')}`);
  });
}

/* ================================================================== *
 * 2. 动态单测（mock db，不连库）
 * ================================================================== */
async function s2() {
  section('2. 动态单测（normalizeStoryName / articleService / listBooks）');

  const dummy = makeDbMock({});
  const harness = serviceHarness(dummy);
  const storyService = harness.loadReal('server/services/storyService.js');
  const errors = harness.loadReal('server/errors.js');

  await check('N1 空值与全空白 → 空 name', () => {
    [undefined, null, '', '   ', '\t\n\u3000'].forEach((v) => {
      const r = storyService.normalizeStoryName(v);
      eq(r.name, '', `input=${JSON.stringify(v)}`);
      eq(r.normalizedName, '');
    });
  });

  await check('N2 控制字符被剥离', () => {
    eq(storyService.normalizeStoryName('A\u0000B\u001FC\u007F').name, 'ABC');
  });

  await check('N3 U+3000 转半角、连续空白折叠、trim', () => {
    eq(storyService.normalizeStoryName('星\u3000之\u3000书').name, '星 之 书');
    eq(storyService.normalizeStoryName('星\t\n 之\u3000书').name, '星 之 书');
    eq(storyService.normalizeStoryName('  星之书  ').name, '星之书');
  });

  await check('N4 NFC 归一化', () => {
    const a = storyService.normalizeStoryName('e\u0301');
    const b = storyService.normalizeStoryName('\u00e9');
    eq(a.name, '\u00e9');
    eq(a.name, b.name);
    eq(a.normalizedName, b.normalizedName);
  });

  await check('N5 100 字通过 / 101 字抛 40001', () => {
    const s100 = '书'.repeat(100);
    eq(storyService.normalizeStoryName(s100).name, s100);
    assert.throws(
      () => storyService.normalizeStoryName('书'.repeat(101)),
      (e) => e instanceof errors.AppError && e.code === 40001 && e.message.indexOf('100 字') >= 0
    );
  });

  await check('N6 仅 ASCII 大写小写化；ＡＢＣ ≠ ABC', () => {
    const upper = storyService.normalizeStoryName('ABC');
    eq(upper.name, 'ABC');
    eq(upper.normalizedName, 'abc');
    const full = storyService.normalizeStoryName('ＡＢＣ');
    eq(full.normalizedName, 'ＡＢＣ');
    ok(upper.normalizedName !== full.normalizedName, '全角字母不得与半角合并');
  });

  await check('N7 全角/半角括号不互转：（上）≠ (上)', () => {
    const a = storyService.normalizeStoryName('（上）');
    const b = storyService.normalizeStoryName('(上)');
    eq(a.name, '（上）');
    eq(b.name, '(上)');
    ok(a.normalizedName !== b.normalizedName, '全角标点不得与半角合并');
  });

  await check('A1 create 新建书：SELECT → INSERT book → INSERT article(is_story=1)', async () => {
    const m = makeDbMock({});
    const svc = serviceHarness(m).loadReal('server/services/articleService.js');
    const result = await svc.create(articlePayload({ isStory: true, storyBook: '星之书 第一卷' }));
    eq(result.id, 42);
    eq(bookSelectCalls(m.calls).length, 1);
    eq(bookSelectCalls(m.calls)[0].params[0], '星之书 第一卷');
    eq(bookInsertCalls(m.calls).length, 1);
    eq(bookInsertCalls(m.calls)[0].params[0], '星之书 第一卷');
    eq(bookInsertCalls(m.calls)[0].params[1], '星之书 第一卷');
    const ins = articleInsertCall(m.calls);
    ok(ins, 'article INSERT 不存在');
    eq(ins.params[14], 1, 'is_story 应为 1');
    eq(ins.params[15], 1, 'story_book_id 应为新书 id');
  });

  await check('A2 create 复用同名（大小写不同）书，不覆盖展示名', async () => {
    const m = makeDbMock({ books: [{ id: 7, name: 'ABC 卷一', normalized_name: 'abc 卷一' }], nextBookId: 99 });
    const svc = serviceHarness(m).loadReal('server/services/articleService.js');
    await svc.create(articlePayload({ isStory: true, storyBook: 'abc 卷一' }));
    eq(bookSelectCalls(m.calls)[0].params[0], 'abc 卷一');
    eq(bookInsertCalls(m.calls).length, 0, '复用时不应新建书');
    eq(articleInsertCall(m.calls).params[15], 7);
    ok(!m.calls.some((c) => /UPDATE story_book/.test(c.sql)), '复用时不得覆盖展示名');
  });

  await check('A3 ER_DUP_ENTRY 同事务重查复用', async () => {
    const m = makeDbMock({ dupOnInsert: true, dupBookId: 88 });
    const svc = serviceHarness(m).loadReal('server/services/articleService.js');
    await svc.create(articlePayload({ isStory: true, storyBook: '星之书' }));
    eq(bookSelectCalls(m.calls).length, 2, '冲突后应在同一事务重查');
    eq(bookInsertCalls(m.calls).length, 1);
    eq(articleInsertCall(m.calls).params[15], 88);
    ok(m.calls.some((c) => c.event === 'COMMIT'), '事务应提交');
  });

  await check('A4 update 改名复用原书 / 取消勾选写 0+NULL', async () => {
    const m1 = makeDbMock({ books: [{ id: 7, name: 'ABC 卷一', normalized_name: 'abc 卷一' }] });
    const svc1 = serviceHarness(m1).loadReal('server/services/articleService.js');
    await svc1.update('42', articlePayload({ isStory: true, storyBook: 'abc 卷一' }));
    eq(articleUpdateCall(m1.calls).params[14], 1);
    eq(articleUpdateCall(m1.calls).params[15], 7);
    eq(bookInsertCalls(m1.calls).length, 0);

    const m2 = makeDbMock({});
    const svc2 = serviceHarness(m2).loadReal('server/services/articleService.js');
    await svc2.update('42', articlePayload({ isStory: false, storyBook: '应被忽略' }));
    eq(articleUpdateCall(m2.calls).params[14], 0);
    eq(articleUpdateCall(m2.calls).params[15], null);
    eq(bookSelectCalls(m2.calls).length + bookInsertCalls(m2.calls).length, 0, '取消勾选不应访问 story_book');
  });

  await check('A5 勾选空名 → 40001，且未开启事务', async () => {
    const m = makeDbMock({});
    const svc = serviceHarness(m).loadReal('server/services/articleService.js');
    for (const bad of ['   ', '　', '\u0000\u001F']) {
      let err = null;
      try { await svc.create(articlePayload({ isStory: true, storyBook: bad })); } catch (e) { err = e; }
      ok(err && err.code === 40001, `input=${JSON.stringify(bad)} 应抛 40001`);
      has(err.message, '请填写属于哪本书');
    }
    ok(!m.calls.some((c) => c.event === 'BEGIN'), '校验失败不应开启事务');
  });

  await check('A6 事务调用顺序：BEGIN < book SELECT < article INSERT < COMMIT', async () => {
    const m = makeDbMock({});
    const svc = serviceHarness(m).loadReal('server/services/articleService.js');
    await svc.create(articlePayload({ isStory: true, storyBook: '顺序书' }));
    const idx = (pred) => m.calls.findIndex(pred);
    const begin = idx((c) => c.event === 'BEGIN');
    const sel = idx((c) => c.sql && c.sql.indexOf('SELECT id FROM story_book') === 0);
    const ins = idx((c) => c.sql && c.sql.indexOf('INSERT INTO article') === 0);
    const commit = idx((c) => c.event === 'COMMIT');
    ok(begin >= 0 && sel > begin && ins > sel && commit > ins,
      `顺序异常 begin=${begin} sel=${sel} ins=${ins} commit=${commit}`);
  });

  await check('A7 adminGet 返回 isStory/storyBook', async () => {
    const m = makeDbMock({});
    const orig = m.db.query;
    m.db.query = function (sql, params) {
      if (String(sql).indexOf('SELECT a.*, c.name AS category_name') === 0) {
        return Promise.resolve([[{
          id: 42, title: 'T', slug: 't', url_key: '2026/12/08/t', status: 'published',
          published_at: '2026-12-08 00:00:00', category_id: null,
          content_md: 'X', content_html: '<p>X</p>', allow_comment: 1,
          is_story: 1, story_book_name: '星之书', word_count: 1, reading_minutes: 1
        }]]);
      }
      return orig(sql, params);
    };
    const svc = serviceHarness(m).loadReal('server/services/articleService.js');
    const row = await svc.adminGet('42');
    eq(row.isStory, true);
    eq(row.storyBook, '星之书');
  });

  await check('L1 listBooks 分组 / 章节顺序 / DTO / 按最新章倒序', async () => {
    const books = [{ id: 1, name: '甲' }, { id: 2, name: '乙' }, { id: 3, name: '空书' }];
    const articles = [
      { id: 10, title: '甲1', url_key: '2026/01/01/jia1', published_at: '2026-01-01 00:00:00', story_book_id: 1 },
      { id: 11, title: '甲2', url_key: '2026/01/02/jia2', published_at: '2026-01-02 00:00:00', story_book_id: 1 },
      { id: 20, title: '乙1', url_key: '2026/01/05/yi1', published_at: '2026-01-05 00:00:00', story_book_id: 2 }
    ];
    const m = makeDbMock({ listBooks: books, listArticles: articles });
    const svc = serviceHarness(m).loadReal('server/services/storyService.js');
    const res = await svc.listBooks();
    eq(res.length, 2, '零章节书应被过滤');
    eq(res[0].id, 2);
    eq(res[1].id, 1);
    eq(res[1].name, '甲');
    eq(res[1].articleCount, 2);
    eq(res[1].articles[0].id, 10);
    eq(res[1].articles[1].id, 11);
    eq(res[1].articles[0].url, '/2026/01/01/jia1');
    eq(res[1].articles[0].publishedAt, '2026-01-01T00:00:00Z');
    eq(Object.keys(res[0]).sort().join(','), 'articleCount,articles,id,name');
    eq(Object.keys(res[0].articles[0]).sort().join(','), 'id,publishedAt,title,url');
    const q = m.calls.filter((c) => c.sql.indexOf('SELECT id, title, url_key') === 0)[0];
    ok(q, '文章查询缺失');
    has(q.sql, "status = 'published'");
    has(q.sql, 'ORDER BY published_at ASC, id ASC');
    eq(q.params.join(','), '1,2,3');
  });

  await check('L2 空书过滤 + 最新章时间并列按书 id ASC', async () => {
    const books = [{ id: 1, name: '甲' }, { id: 2, name: '乙' }, { id: 3, name: '空' }];
    const articles = [
      { id: 10, title: '甲1', url_key: 'a1', published_at: '2026-01-01 00:00:00', story_book_id: 1 },
      { id: 11, title: '甲2', url_key: 'a2', published_at: '2026-01-05 00:00:00', story_book_id: 1 },
      { id: 20, title: '乙1', url_key: 'b1', published_at: '2026-01-05 00:00:00', story_book_id: 2 }
    ];
    const m = makeDbMock({ listBooks: books, listArticles: articles });
    const svc = serviceHarness(m).loadReal('server/services/storyService.js');
    const res = await svc.listBooks();
    eq(res.length, 2);
    eq(res[0].id, 1);
    eq(res[1].id, 2);
    eq(res[0].articles[0].id, 10);
    eq(res[0].articles[1].id, 11);
  });

  await check('L3 无书籍时只查一次且返回 []', async () => {
    const m = makeDbMock({ listBooks: [], listArticles: [] });
    const svc = serviceHarness(m).loadReal('server/services/storyService.js');
    eq((await svc.listBooks()).length, 0);
    eq(m.calls.length, 1);
  });
}

/* ================================================================== *
 * 3. 前端 DOM 行为（Chrome + mock fetch）；不可用则静态兜底
 * ================================================================== */
const HARNESS_HTML = `<!doctype html><html><head><meta charset="utf-8">
<script src="__TZ_URL__"></script>
<script>
window.__qa = { payloads: [], toasts: [] };
window.fetch = function (url, opts) {
  opts = opts || {};
  var method = opts.method || 'GET';
  if (opts.body && typeof opts.body === 'string') {
    try { window.__qa.payloads.push({ url: url, method: method, body: JSON.parse(opts.body) }); } catch (e) {}
  }
  var data = {};
  if (url.indexOf('/api/admin/categories') >= 0) data = { list: [] };
  else if (url.indexOf('/api/stories') >= 0) data = [{ id: 1, name: '星之书' }];
  else if (url.indexOf('/api/admin/preview') >= 0) data = { contentHtml: '<p>ok</p>', wordCount: 1, readingMinutes: 1, toc: [] };
  else if (url.indexOf('/api/admin/articles') >= 0) data = { id: 42, wordCount: 1, readingMinutes: 1, toc: [] };
  return Promise.resolve({ status: 200, json: function () { return Promise.resolve({ code: 0, data: data, message: 'ok' }); } });
};
document.addEventListener('admin:toast', function (e) { window.__qa.toasts.push((e.detail && e.detail.message) || ''); });
</script></head><body>
<div id="view"></div><pre id="qa-result">PENDING</pre>
<script type="module">
(async function () {
  var R = { checks: [], error: '' };
  function t(name, cond, detail) { R.checks.push({ name: name, pass: !!cond, detail: detail || '' }); }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  try {
    var mod = await import('__EDITOR_URL__');
    var createEditor = mod.default;
    var view = await createEditor({ params: {} });
    document.getElementById('view').innerHTML = view.render();
    view.mount();
    await wait(150);
    var check = document.getElementById('edStory');
    var field = document.getElementById('edStoryBookField');
    var book = document.getElementById('edStoryBook');
    var opts = document.getElementById('edStoryBookOptions');
    t('DOM-F1 字段存在', !!(check && field && book && opts), '');
    t('DOM-F2 默认隐藏', field.hidden === true && field.style.display === 'none', field.hidden + '/' + field.style.display);
    check.checked = true;
    check.dispatchEvent(new Event('change'));
    t('DOM-F3 勾选后显示', field.hidden === false && field.style.display === '', field.hidden + '/' + field.style.display);
    document.getElementById('edTitle').value = '测试标题';
    book.value = '　';
    var tb = window.__qa.toasts.length;
    var pb = window.__qa.payloads.length;
    document.querySelector('[data-save="draft"]').click();
    await wait(60);
    var nt = window.__qa.toasts.slice(tb);
    t('DOM-F4 空名 toast', nt.some(function (m) { return m.indexOf('请填写属于哪本书') >= 0; }), JSON.stringify(nt));
    t('DOM-F5 空名 focus', document.activeElement === book, '');
    t('DOM-F6 空名不发请求', window.__qa.payloads.length === pb, '');
    book.value = '星之书';
    window.__qa.payloads.length = 0;
    document.querySelector('[data-save="draft"]').click();
    await wait(120);
    var p = window.__qa.payloads.filter(function (x) { return x.method === 'POST' && x.url.indexOf('/api/admin/articles') >= 0; })[0];
    t('DOM-F7 payload 字段', !!(p && p.body.isStory === true && p.body.storyBook === '星之书'), JSON.stringify(p && p.body));
    view.destroy();
    localStorage.setItem('atblog:draft:new', JSON.stringify({ title: '草稿标题', contentMd: '草稿正文', isStory: true, storyBook: '草稿书', savedAt: Date.now() }));
    var v2 = await createEditor({ params: {} });
    document.getElementById('view').innerHTML = v2.render();
    v2.mount();
    await wait(150);
    var notice = document.getElementById('edDraftNotice');
    t('DOM-F8 草稿提示可见', !!notice && notice.hidden === false, '');
    document.getElementById('edDraftRestore').click();
    await wait(60);
    t('DOM-F9 草稿恢复故事字段', document.getElementById('edStory').checked === true && document.getElementById('edStoryBook').value === '草稿书', '');
    t('DOM-F10 恢复后字段可见', document.getElementById('edStoryBookField').hidden === false, '');
    v2.destroy();
  } catch (e) {
    R.error = String((e && e.stack) || e);
  }
  document.getElementById('qa-result').textContent = JSON.stringify(R);
})();
</script></body></html>`;

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/c/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'
  ];
  for (let i = 0; i < candidates.length; i += 1) {
    if (candidates[i] && fs.existsSync(candidates[i])) return candidates[i];
  }
  return null;
}

// Chrome 在本机无法加载 127.0.0.1:port（spawnSync 超时），但 file:// + --allow-file-access-from-files
// 可以正常执行 ES module import，因此把 harness 写到系统临时目录用 file URL 加载。
function writeHarnessFile(dir) {
  const editorUrl = pathToFileURL(path.join(ROOT, 'assets/js/views/admin/editor.js')).href;
  const tzUrl = pathToFileURL(path.join(ROOT, 'assets/js/timezone.js')).href;
  const html = HARNESS_HTML.replace('__EDITOR_URL__', editorUrl).replace('__TZ_URL__', tzUrl);
  const file = path.join(dir, 'harness.html');
  fs.writeFileSync(file, html);
  return file;
}

async function s3() {
  section('3. 前端 DOM 行为（Chrome + mock fetch）');
  if (process.env.QA_SKIP_DOM === '1') {
    console.log('  [INFO] QA_SKIP_DOM=1，跳过 DOM 段');
    return;
  }
  const chrome = findChrome();
  if (!chrome) {
    console.log('  [INFO] 未找到 Chrome/Edge，DOM 动态验证不可用；改用静态结构断言（不虚构通过）');
    await s3StaticFallback();
    return;
  }

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'atblog-qa-chrome-'));
  let harnessFile = null;
  try {
    harnessFile = writeHarnessFile(profile);
    if (process.env.QA_DOM_DEBUG === '1') console.log(`  [DEBUG] harnessFile=${harnessFile}`);
    const rs = spawnSync(chrome, [
      '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
      '--no-first-run', '--disable-extensions', '--disable-background-networking',
      '--no-proxy-server', '--allow-file-access-from-files',
      `--user-data-dir=${profile}`, '--virtual-time-budget=8000', '--dump-dom',
      pathToFileURL(harnessFile).href
    ], { encoding: 'utf8', timeout: 45000, maxBuffer: 32 * 1024 * 1024 });

    const out = String(rs.stdout || '');
    const m = /<pre id="qa-result">([\s\S]*?)<\/pre>/.exec(out);
    if (!m) {
      console.log(`  [INFO] Chrome 未产出结果标记，改用静态结构断言；stderr=${String(rs.stderr || '').slice(0, 200)}`);
      if (process.env.QA_DOM_DEBUG === '1') {
        console.log(`  [DEBUG] spawnError=${String((rs.error && rs.error.message) || '')} stdout[0:2000]=${out.slice(0, 2000)}`);
      }
      await s3StaticFallback();
      return;
    }
    let text = m[1].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    let result;
    try { result = JSON.parse(text); } catch (e) {
      console.log(`  [INFO] Chrome 结果无法解析：${text.slice(0, 200)}；改用静态结构断言`);
      await s3StaticFallback();
      return;
    }
    if (result.error) {
      await check('DOM-H 页面脚本无异常', () => { ok(false, result.error); });
    } else {
      for (const c of result.checks) {
        const item = c;
        await check(`DOM:${item.name}`, () => {
          ok(item.pass, item.detail || 'DOM 行为断言失败');
        });
      }
      eqCount(result.checks, 10);
    }
  } catch (err) {
    console.log(`  [INFO] Chrome 启动失败：${String(err.message || err)}；改用静态结构断言`);
    await s3StaticFallback();
  } finally {
    if (process.env.QA_DOM_KEEP !== '1') {
      try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* ignore */ }
    }
  }
}

function eqCount(list, n) {
  if (list.length !== n) throw new Error(`DOM 用例数量应为 ${n}，实际 ${list.length}`);
}

async function s3StaticFallback() {
  const js = read('assets/js/views/admin/editor.js');
  await check('DOM-S1 静态兜底：勾选显隐代码路径', () => {
    has(js, 'field.hidden = !checked');
    has(js, "field.style.display = checked ? '' : 'none'");
    has(js, "storyCheck.addEventListener('change', syncStoryField)");
  });
  await check('DOM-S2 静态兜底：空名拦截 + focus', () => {
    has(js, "bookInput.focus()");
    has(js, '勾选了【是否添加入故事】请填写属于哪本书');
  });
  await check('DOM-S3 静态兜底：payload / 草稿字段', () => {
    has(js, '      isStory,');
    has(js, '        isStory,');
    has(js, 'check.checked = Boolean(draft.isStory)');
  });
}

/* ================================================================== *
 * 4. 回归
 * ================================================================== */
function runScript(rel, envExtra) {
  const cmd = `"${process.execPath}" "${path.join(REAL_ROOT, rel)}"`;
  const env = Object.assign({}, process.env, { QA_SKIP_BASELINE: '1' }, envExtra || {});
  try {
    return { out: require('child_process').execSync(cmd, {
      cwd: REAL_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env, timeout: 180000
    }), status: 0 };
  } catch (err) {
    return {
      out: String((err && err.stdout) || '') + String((err && err.stderr) || ''),
      status: err && err.status || 1
    };
  }
}

async function s4() {
  section('4. 回归（不连库）');
  if (process.env.QA_SKIP_REGRESSION === '1') {
    console.log('  [INFO] QA_SKIP_REGRESSION=1，跳过回归段');
    return;
  }

  await check('R1 npm run verify FAIL=0（SKIP_DB_CHECK=1）', () => {
    const out = spawnSync('bash', ['-lc', 'SKIP_DB_CHECK=1 npm run verify'], {
      cwd: REAL_ROOT, encoding: 'utf8', timeout: 240000
    });
    const text = String(out.stdout || '') + String(out.stderr || '');
    ok(out.status === 0, `verify 退出码 ${out.status}: ${text.slice(-500)}`);
    has(text, 'FAIL=0', 'verify 未通过');
  });

  for (const file of ['qa-ai-summary.js', 'qa-reading-books.js', 'qa-mail-notify.js', 'qa-music.js']) {
    const rel = `scripts/${file}`;
    if (!fs.existsSync(path.join(REAL_ROOT, rel))) continue;
    await check(`R2 ${file} 可运行且 FAIL=0（qa-music 历史失败容忍）`, () => {
      const r = runScript(rel);
      const m = /PASS=(\d+)\s+FAIL=(\d+)/.exec(r.out);
      ok(m, `未输出 PASS/FAIL 摘要: ${r.out.split('\n').slice(-4).join(' | ')}`);
      const fail = Number(m[2]);
      if (file === 'qa-music.js') {
        const known = [
          '换绑 case 一次性吸附到新槽', // team-lead 已记录：旧断言要求已移除的 rebound 块
          '全屏 CSS：inset:0 + 深蓝渐变' // 音乐功能遗留：.music-modal 用 var(--paper) 而非 radial-gradient
        ];
        const failNames = r.out.split('\n')
          .filter((line) => line.indexOf('  [FAIL] ') >= 0)
          .map((line) => line.split('  [FAIL] ')[1].trim());
        const unknown = failNames.filter((name) => !known.some((k) => name.indexOf(k) >= 0));
        ok(unknown.length === 0, `qa-music 出现新增失败: ${unknown.join(' | ')}`);
        if (fail > 0) {
          console.log(`  [INFO] qa-music ${fail} 条失败均为历史失败：${failNames.join(' | ')}`);
        }
      } else {
        eq(fail, 0, `${file} 回归失败: ${m[0]}`);
      }
    });
  }
}

/* ================================================================== *
 * 5. 变异检测（只在系统临时目录镜像 + 变异，工作区生产文件零改动）
 * ================================================================== */
const COPY_FILES = [
  'package.json',
  'sql/migrations/2026-12-08-story-topic.sql',
  'sql/migrations/2026-12-08-story-topic.rollback.sql',
  'sql/schema.sql', 'sql/seed.sql',
  'server/routes/admin.js', 'server/routes/stories.js', 'server/routes/index.js',
  'server/services/storyService.js', 'server/services/articleService.js',
  'server/errors.js', 'server/db.js', 'server/slug.js', 'server/markdown.js',
  'server/logger.js', 'server/services/metaService.js',
  'assets/js/timezone.js', 'assets/js/main.js',
  'assets/js/views/topics.js', 'assets/js/views/storyTopics.js',
  'assets/js/views/admin/editor.js', 'assets/js/components/menu.js',
  'assets/css/components.css'
];

const MUTATIONS = [
  {
    id: 'M1', file: 'server/services/storyService.js', expect: 'N6',
    find: 'name.replace(/[A-Z]/g, (ch) => ch.toLowerCase())',
    replace: 'name.toLowerCase()',
    desc: '去重键由「仅 ASCII 大写转小写」改为全量 toLowerCase'
  },
  {
    id: 'M2', file: 'server/services/storyService.js', expect: 'L2',
    find: 'if (!chapters.length) continue;',
    replace: 'if (false) continue;',
    desc: '取消零章节书过滤'
  },
  {
    id: 'M3', file: 'server/services/articleService.js', expect: 'A1',
    find: 'row.coverUrl, row.status, row.allowComment, row.storyInput ? 1 : 0, storyBookId, now, now',
    replace: 'row.coverUrl, row.status, row.allowComment, 0, storyBookId, now, now',
    desc: 'create 时 is_story 恒写 0'
  },
  {
    id: 'M4', file: 'server/services/articleService.js', expect: 'A2',
    find: 'if (rows.length) return Number(rows[0].id);',
    replace: 'if (false) return Number(rows[0].id);',
    desc: '已存在书籍不再复用'
  },
  {
    id: 'M5', file: 'assets/js/views/admin/editor.js', expect: 'E4',
    find: '      isStory,\n      storyBook',
    replace: '      storyBook',
    desc: '前端 payload 丢失 isStory 字段'
  }
];

function copyCurated(dest) {
  COPY_FILES.forEach((rel) => {
    const src = path.join(REAL_ROOT, rel);
    const dst = path.join(dest, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, fs.readFileSync(src));
  });
}

function runChild(rootDir) {
  const cmd = `"${process.execPath}" "${path.join(REAL_ROOT, 'scripts/qa-story-topic.js')}"`;
  const rs = spawnSync('bash', ['-lc', cmd], {
    cwd: REAL_ROOT, encoding: 'utf8', timeout: 240000,
    env: Object.assign({}, process.env, {
      QA_ROOT: rootDir, QA_SKIP_DOM: '1', QA_SKIP_REGRESSION: '1', QA_SKIP_MUTATION: '1'
    })
  });
  return String(rs.stdout || '') + String(rs.stderr || '');
}

async function s5() {
  section('5. 变异检测（临时目录镜像，工作区零改动）');
  if (process.env.QA_SKIP_MUTATION === '1') {
    console.log('  [INFO] QA_SKIP_MUTATION=1，跳过变异段');
    return;
  }

  const baselineDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atblog-qa-base-'));
  let detected = 0;
  try {
    copyCurated(baselineDir);
    const baseOut = runChild(baselineDir);
    const baseMatch = /PASS=(\d+)\s+FAIL=(\d+)/.exec(baseOut);
    await check('M0 变异基线：未变异镜像 FAIL=0', () => {
      ok(baseMatch, `基线未输出摘要: ${baseOut.slice(-300)}`);
      eq(Number(baseMatch[2]), 0, `基线存在失败: ${baseOut.split('\n').filter((l) => l.indexOf('[FAIL]') >= 0).join(' | ')}`);
    });

    MUTATIONS.forEach((mut) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), `atblog-qa-mut-${mut.id}-`));
      try {
        copyCurated(dir);
        const target = path.join(dir, mut.file);
        const before = fs.readFileSync(target, 'utf8');
        let src = before.replace(/\r\n/g, '\n');
        const find = mut.find.replace(/\r\n/g, '\n');
        ok(src.indexOf(find) >= 0, `${mut.id} 变异点未在镜像中找到（脚本需更新）`);
        src = src.replace(find, mut.replace.replace(/\r\n/g, '\n'));
        fs.writeFileSync(target, src);
        const out = runChild(dir);
        const failLines = out.split('\n').filter((l) => l.indexOf('[FAIL]') >= 0);
        const hit = failLines.some((l) => l.indexOf(mut.expect) >= 0);
        if (hit) detected += 1;
        console.log(`  ${hit ? '[DETECTED]' : '[MISSED]  '} ${mut.id} ${mut.desc} → 期望失败项 ${mut.expect}`);
        if (!hit) {
          failures.push({ name: `MUT-${mut.id}`, message: `变异未被检出；输出摘要=${(/PASS=\d+\s+FAIL=\d+/.exec(out) || [''])[0]}` });
          FAIL += 1;
        } else {
          PASS += 1;
        }
      } finally {
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
      }
    });

    console.log(`  变异检出率：${detected}/${MUTATIONS.length}`);
    console.log('  还原说明：所有变异均写入系统临时目录镜像，每次变异后删除；工作区生产文件从未写入。');
  } finally {
    try { fs.rmSync(baselineDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
}

(async () => {
  await s1();
  await s2();
  await s3();
  await s4();
  await s5();
  console.log(`\nPASS=${PASS} FAIL=${FAIL}`);
  if (failures.length) {
    console.log('\n失败项：');
    failures.forEach((item) => console.log(`  - ${item.name}: ${item.message}`));
  }
  process.exitCode = FAIL === 0 ? 0 : 1;
})();
