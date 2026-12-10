'use strict';

/**
 * AI 总结功能独立验证：源码断言 + vm 沙箱 + 可编程 https / db stub。
 * 为什么用沙箱而不是真实上游：QA 不能依赖外网，也不能让真实 Key 出现在任何测试输出里。
 */

const vm = require('vm');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { execSync, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const SECRET = 'QA_AI_KEY_NEVER_SENT_TO_BROWSER_7f3c';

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
function eq(a, b, m) { assert.strictEqual(a, b, m || `expected=${JSON.stringify(b)} actual=${JSON.stringify(a)}`); }
function ok(v, m) { assert.ok(v, m || 'expected truthy'); }
function has(str, part, m) { ok(String(str).indexOf(part) >= 0, m || `missing "${part}"`); }
function hasNot(str, part, m) { ok(String(str).indexOf(part) < 0, m || `should not contain "${part}"`); }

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
      isNaN, isFinite, parseInt, parseFloat, NaN, Infinity
    };
    vm.runInNewContext(fs.readFileSync(abs, 'utf8'), sandbox, { filename: abs });
    cache.set(abs, mod.exports);
    return mod.exports;
  }
  return { loadReal };
}

function makeLogger() {
  const lines = [];
  const push = (...args) => {
    lines.push(args.map((item) => (item instanceof Error ? item.message : String(item))).join(' '));
  };
  return { debug: push, info: push, warn: push, error: push, lines, setLevel() { return true; }, LEVELS: {} };
}

function successBody(text) {
  return JSON.stringify({ choices: [{ message: { content: text } }] });
}

function createUpstreamStub() {
  const calls = [];
  const queue = [];
  function fire(options, cb) {
    const req = new EventEmitter();
    let payload = '';
    req.write = (chunk) => { payload += String(chunk); };
    req.destroy = () => {};
    req.end = () => {
      const spec = queue.length ? queue.shift() : { statusCode: 200, body: successBody('一句话概括。\n要点一。\n要点二。') };
      calls.push({ options, payload, spec });
      const res = new EventEmitter();
      res.statusCode = spec.statusCode || 200;
      res.setEncoding = () => {};
      cb(res);
      setTimeout(() => {
        if (spec.body !== undefined && spec.body !== null) res.emit('data', String(spec.body));
        res.emit('end');
      }, spec.delayMs || 0);
    };
    return req;
  }
  return {
    calls, queue,
    request: (options, cb) => fire(options, cb),
    reset() { calls.length = 0; queue.length = 0; }
  };
}

function createDbStub(article, config) {
  const calls = [];
  function query(sql, params) {
    const values = params || [];
    calls.push({ sql, params: values });
    if (sql.indexOf('SELECT title, content_md, status FROM article') === 0) {
      return Promise.resolve([[Object.assign({}, article)], []]);
    }
    if (sql.indexOf('SELECT cfg_key, value, type FROM config WHERE cfg_key IN') === 0) {
      const rows = [];
      values.forEach((key) => {
        if (config.has(key)) rows.push({ cfg_key: key, value: config.get(key), type: 'string' });
      });
      return Promise.resolve([rows, []]);
    }
    if (sql.indexOf('SELECT value FROM config WHERE cfg_key = ?') === 0) {
      const key = String(values[0]);
      return Promise.resolve([config.has(key) ? [{ value: config.get(key) }] : [], []]);
    }
    if (sql.indexOf('INSERT INTO config') === 0) {
      config.set(String(values[0]), String(values[1]));
      return Promise.resolve([{ affectedRows: 1 }, []]);
    }
    return Promise.resolve([[], []]);
  }
  return { query, calls };
}

/* ================================================================== *
 * 1. 哈希与缓存语义
 * ================================================================== */
async function s1() {
  section('1) 哈希口径 / 缓存命中 / 内容变更');

  const constants = require(path.join(ROOT, 'server/services/aiConstants.js'));
  const article = { title: '测试文章', content_md: '第一段\n第二段', status: 'published' };
  const config = new Map([
    [constants.CONFIG_KEYS.ENABLED, '1'],
    [constants.CONFIG_KEYS.API_KEY, SECRET],
    [constants.CONFIG_KEYS.MODEL, 'agnes-test'],
    [constants.CONFIG_KEYS.MAX_CHARS, '20000']
  ]);
  const upstream = createUpstreamStub();
  const logger = makeLogger();
  const harness = createHarness({ '../db': createDbStub(article, config), 'https': upstream, '../logger': logger });
  const service = harness.loadReal('server/services/aiSummaryService.js');

  await check('H1 hash 归一化 CRLF→LF，标题与正文共同入摘要', () => {
    const a = service.computeHash('标题\r\n副标题', '甲\r\n乙');
    const b = service.computeHash('标题\n副标题', '甲\n乙');
    eq(a, b);
    const expected = crypto.createHash('sha256').update('标题\n副标题\n甲\n乙', 'utf8').digest('hex');
    eq(a, expected);
    ok(service.computeHash('标题', '甲') !== service.computeHash('标题', '乙'));
  });

  let firstResult = null;
  await check('H2 首次未命中调用上游一次，缓存写入 JSON 成功结果', async () => {
    firstResult = await service.getSummary(7);
    eq(upstream.calls.length, 1);
    eq(firstResult.cached, false);
    eq(firstResult.model, 'agnes-test');
    has(firstResult.summary, '一句话概括');
    eq(firstResult.hash.length, 64);
    eq(/^[0-9a-f]+$/.test(firstResult.hash), true);
    const cached = JSON.parse(config.get(constants.cacheKey(7)));
    eq(cached.hash, firstResult.hash);
    eq(cached.summary, firstResult.summary);
    eq(typeof cached.createdAt, 'string');
    hasNot(upstream.calls[0].payload, SECRET, '请求正文不应包含 Key');
    has(upstream.calls[0].payload, '"model":"agnes-test"');
  });

  await check('H3 同内容再次请求命中缓存，上游调用数为 0', async () => {
    upstream.reset();
    const second = await service.getSummary(7);
    eq(upstream.calls.length, 0, '缓存命中不应调用上游');
    eq(second.cached, true);
    eq(second.summary, firstResult.summary);
    eq(second.hash, firstResult.hash);
  });

  await check('H4 正文变更导致 hash 变化，重新调用上游并覆盖缓存', async () => {
    article.content_md = '第一段\n第二段\n新增第三段';
    upstream.reset();
    const changed = await service.getSummary(7);
    eq(upstream.calls.length, 1);
    eq(changed.cached, false);
    ok(changed.hash !== firstResult.hash);
    const cached = JSON.parse(config.get(constants.cacheKey(7)));
    eq(cached.hash, changed.hash);
    eq(config.get(constants.cacheKey(7)).indexOf('新增第三段'), -1, '缓存不应保存正文');
  });

  await check('H5 改 Key / 模型不会让旧缓存失效', async () => {
    config.set(constants.CONFIG_KEYS.MODEL, 'agnes-new');
    upstream.reset();
    const result = await service.getSummary(7);
    eq(upstream.calls.length, 0);
    eq(result.cached, true);
    // 缓存里记录的是当初生成总结的模型，改配置不刷新旧缓存。
    eq(result.model, 'agnes-test');
    config.set(constants.CONFIG_KEYS.MODEL, 'agnes-test');
  });

  await check('H6 标题变更也视为内容变更', () => {
    ok(service.computeHash('旧标题', '正文') !== service.computeHash('新标题', '正文'));
  });

  await check('H7 非公开文章拒绝总结', async () => {
    article.status = 'draft';
    try {
      await service.getSummary(7);
      throw new Error('草稿不应生成总结');
    } catch (err) {
      eq(err.code, 40400);
    } finally {
      article.status = 'published';
    }
  });

  await check('H8 未配置 Key / 模型时抛 46006，且零上游调用', async () => {
    config.delete(constants.CONFIG_KEYS.API_KEY);
    upstream.reset();
    try {
      await service.getSummary(7);
      throw new Error('未配置时应报错');
    } catch (err) {
      eq(err.code, 46006);
    } finally {
      config.set(constants.CONFIG_KEYS.API_KEY, SECRET);
    }
    eq(upstream.calls.length, 0);
  });
}

/* ================================================================== *
 * 2. 并发去重与失败不写缓存
 * ================================================================== */
async function s2() {
  section('2) 并发去重 / 上游失败 / 日志脱敏');

  const constants = require(path.join(ROOT, 'server/services/aiConstants.js'));
  const article = { title: '并发文章', content_md: '共同正文', status: 'published' };
  const config = new Map([
    [constants.CONFIG_KEYS.ENABLED, '1'],
    [constants.CONFIG_KEYS.API_KEY, SECRET],
    [constants.CONFIG_KEYS.MODEL, 'agnes-test']
  ]);
  const upstream = createUpstreamStub();
  const logger = makeLogger();
  const harness = createHarness({ '../db': createDbStub(article, config), 'https': upstream, '../logger': logger });
  const service = harness.loadReal('server/services/aiSummaryService.js');

  await check('D1 同一文章并发两次只发一次上游请求', async () => {
    upstream.queue.push({ statusCode: 200, body: successBody('并发摘要。\n要点。'), delayMs: 15 });
    const [a, b] = await Promise.all([service.getSummary(11), service.getSummary(11)]);
    eq(upstream.calls.length, 1);
    eq(a.summary, b.summary);
    eq(service._internals.inflight.size, 0, '结束后必须清空去重表');
  });

  await check('D2 不同文章并发互不影响', async () => {
    article.content_md = '另一篇正文';
    upstream.queue.push({ statusCode: 200, body: successBody('另一篇摘要。') });
    upstream.queue.push({ statusCode: 200, body: successBody('并发摘要。') });
    await Promise.all([service.getSummary(12), service.getSummary(11)]);
    eq(upstream.calls.length, 3);
  });

  await check('F1 上游 502 返回 46007，不写缓存且可重试', async () => {
    config.delete(constants.cacheKey(12));
    upstream.reset();
    upstream.queue.push({
      statusCode: 502,
      body: JSON.stringify({ error: { code: 'bad_gateway', message: `failure for ${SECRET}` } })
    });
    try {
      await service.getSummary(12);
      throw new Error('上游失败应抛错');
    } catch (err) {
      eq(err.code, 46007);
      eq(err.httpStatus, 502);
      eq(err.message, 'AI 总结服务暂时不可用');
    }
    eq(config.has(constants.cacheKey(12)), false, '失败结果不得写缓存');
    upstream.queue.push({ statusCode: 200, body: successBody('重试成功。') });
    const retried = await service.getSummary(12);
    eq(retried.cached, false);
    eq(retried.summary, '重试成功。');
  });

  await check('F2 空内容视为上游失败', async () => {
    config.delete(constants.cacheKey(12));
    upstream.reset();
    upstream.queue.push({ statusCode: 200, body: successBody('   ') });
    try {
      await service.getSummary(12);
      throw new Error('空内容应失败');
    } catch (err) {
      eq(err.code, 46007);
    }
    eq(config.has(constants.cacheKey(12)), false);
  });

  await check('F3 日志与响应不含 Key 明文，只留 code/message', () => {
    hasNot(logger.lines.join('\n'), SECRET, '日志泄漏 Key');
    has(logger.lines.join('\n'), 'bad_gateway');
    has(logger.lines.join('\n'), '[REDACTED]');
  });

  await check('F4 请求头携带 Authorization 但仅存在于进程内', () => {
    ok(upstream.calls.length >= 1);
    const headers = upstream.calls[0].options.headers;
    eq(headers.Authorization, `Bearer ${SECRET}`);
    eq(headers['Content-Type'], 'application/json');
    ok(Number(headers['Content-Length']) > 0);
  });
}

/* ================================================================== *
 * 3. 后台配置脱敏
 * ================================================================== */
async function s3() {
  section('3) GET / PUT /config 的 Key 安全');

  const constants = require(path.join(ROOT, 'server/services/aiConstants.js'));
  const logger = makeLogger();
  const configRows = [
    { cfg_key: 'site_name', value: 'Blog', type: 'string', updated_at: new Date() },
    { cfg_key: constants.CONFIG_KEYS.API_KEY, value: SECRET, type: 'string', updated_at: new Date() },
    { cfg_key: constants.CONFIG_KEYS.MODEL, value: 'agnes-test', type: 'string', updated_at: new Date() }
  ];
  const writes = [];
  const dbStub = {
    query(sql, params) {
      if (sql.indexOf('FROM config ORDER BY') >= 0) return Promise.resolve([configRows.map((r) => Object.assign({}, r)), []]);
      if (sql.indexOf('SELECT id FROM config') === 0) return Promise.resolve([[], []]);
      if (sql.indexOf('INSERT INTO config') === 0 || sql.indexOf('UPDATE config') === 0) {
        writes.push({ sql, params });
        return Promise.resolve([{ affectedRows: 1, insertId: 1 }, []]);
      }
      if (sql.indexOf('SELECT * FROM config') >= 0) return Promise.resolve([configRows.map((r) => Object.assign({}, r)), []]);
      return Promise.resolve([[], []]);
    },
    toIso(value) { return value ? new Date(value).toISOString() : null; }
  };
  const empty = {};
  const stubs = {
    '../db': dbStub, '../logger': logger, '../config': {}, '../markdown': empty, '../slug': empty,
    '../upload': { imageUpload: { single: () => (req, res, next) => next() }, saveUploadedFile: () => ({}) },
    '../auth': { requireAuth: (req, res, next) => next() },
    '../services/metaService': empty, '../services/articleService': empty,
    '../services/noteService': empty, '../services/commentService': empty,
    '../services/linkService': empty, '../services/gameService': empty,
    '../services/bookService': empty, '../services/footprintService': empty,
    '../services/mailService': empty,
    './admin-music': require('express').Router()
  };
  const harness = createHarness(stubs);
  const router = harness.loadReal('server/routes/admin.js');

  function handlerFor(method, routePath) {
    for (const layer of router.stack) {
      if (layer.route && layer.route.path === routePath && layer.route.methods[method]) {
        return layer.route.stack[layer.route.stack.length - 1].handle;
      }
    }
    return null;
  }
  function mockRes() {
    return {
      statusCode: 200, headersSent: false,
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; return this; }
    };
  }

  await check('C1 GET /config 只返回掩码与 configured，不含明文', async () => {
    const res = mockRes();
    await handlerFor('get', '/config')({}, res, (err) => { throw err; });
    const text = JSON.stringify(res.body);
    hasNot(text, SECRET);
    const item = res.body.data.list.find((row) => row.key === constants.CONFIG_KEYS.API_KEY);
    ok(item, '缺少 ai_api_key 配置项');
    eq(item.value, '******');
    eq(item.masked, true);
    eq(item.configured, true);
    eq(res.statusCode, 200);
  });

  await check('C2 PUT /config 掩码或空串跳过，不覆盖已存 Key', async () => {
    const before = writes.length;
    for (const value of ['******', '', '   ']) {
      const res = mockRes();
      await handlerFor('put', '/config')({ body: { items: { ai_api_key: value } } }, res, (err) => { throw err; });
      ok(res.body.data.skipped.indexOf('ai_api_key') >= 0, JSON.stringify(res.body.data));
    }
    eq(writes.length, before);
    hasNot(JSON.stringify(writes), SECRET);
    eq(configRows.find((row) => row.cfg_key === 'ai_api_key').value, SECRET);
  });

  await check('C3 PUT /config 新 Key 可以覆盖并落库', async () => {
    const res = mockRes();
    await handlerFor('put', '/config')({ body: { items: { ai_api_key: 'NEW_SECRET_VALUE' } } }, res, (err) => { throw err; });
    ok(res.body.data.saved.indexOf('ai_api_key') >= 0);
    ok(writes.some((w) => String(w.params).indexOf('NEW_SECRET_VALUE') >= 0));
  });

  await check('C4 GET /backup 中 AI Key 被脱敏', async () => {
    const res = mockRes();
    await handlerFor('get', '/backup')({}, res, (err) => { throw err; });
    const text = JSON.stringify(res.body);
    hasNot(text, SECRET);
    const row = res.body.data.tables.config.find((x) => x.cfg_key === 'ai_api_key');
    eq(row.value, '[REDACTED]');
  });

  await check('C5 后台 KEY 与日志无明文泄漏', () => {
    hasNot(logger.lines.join('\n'), SECRET);
  });
}

/* ================================================================== *
 * 4. 路由与前端源码断言
 * ================================================================== */
async function s4() {
  section('4) 路由挂载 / 前端交互 / XSS 防护');

  const indexSrc = read('server/routes/index.js');
  const routeSrc = read('server/routes/aiSummary.js');
  const detailSrc = read('assets/js/views/articleDetail.js');
  const modalSrc = read('assets/js/components/aiSummaryModal.js');
  const cssSrc = read('assets/css/components.css');
  const manageSrc = read('assets/js/views/admin/manage.js');

  await check('R1 /api/ai/summary/:articleId 已挂载', () => {
    has(indexSrc, "require('./aiSummary')");
    has(indexSrc, "router.use('/ai', aiSummary)");
    has(routeSrc, "router.get('/summary/:articleId'");
    has(routeSrc, 'aiSummaryService.getSummary(req.params.articleId)');
  });

  await check('R2 错误码 46006 / 46007 及构造函数已导出', () => {
    const src = read('server/errors.js');
    has(src, 'AI_NOT_CONFIGURED: 46006');
    has(src, 'AI_UPSTREAM_FAILED: 46007');
    has(src, '46007: 502');
    has(src, 'function aiNotConfigured');
    has(src, 'function aiUpstreamFailed');
    has(src, 'aiNotConfigured,');
    has(src, 'aiUpstreamFailed,');
  });

  await check('R3 按钮位于 article-meta 末尾且文案正确', () => {
    const start = detailSrc.indexOf("'<div class=\"article-meta\">'");
    const end = detailSrc.indexOf("'</div>'", start);
    ok(start >= 0 && end > start, '找不到 article-meta 渲染段');
    const meta = detailSrc.slice(start, end);
    has(meta, 'aiSummaryBtn');
    has(meta, '查看AI总结');
    ok(meta.indexOf('aiSummaryBtn') > meta.indexOf('commentCount'), '按钮必须在 meta 行末尾');
    has(cssSrc, '.ai-summary-btn {');
    has(cssSrc.split('.ai-summary-btn {')[1].slice(0, 160), 'margin-left: auto');
  });

  await check('R4 总结内容不插入 #articleProse', () => {
    const proseLine = detailSrc.split('\n').find((line) => line.indexOf('#articleProse') >= 0 && line.indexOf('innerHTML') >= 0);
    ok(!proseLine || proseLine.indexOf('contentHtml') >= 0, '不得把总结写入正文容器');
    hasNot(detailSrc, 'articleProse.innerHTML');
    hasNot(detailSrc, 'insertAdjacentHTML');
  });

  await check('R5 弹窗三种关闭出口与 SPA 清理', () => {
    has(modalSrc, "event.key === 'Escape'");
    has(modalSrc, 'removeEventListener(\'keydown\'');
    has(modalSrc, 'event.target === overlay');
    has(modalSrc, 'ai-summary__close');
    has(modalSrc, 'ai-summary__done');
    has(modalSrc, 'overlay.parentNode.removeChild(overlay)');
    has(detailSrc, 'state.aiSummaryModal.destroy()');
    has(detailSrc, 'aiBtn.removeEventListener(\'click\'');
  });

  await check('R6 模型输出经 escapeHtml 转义后分段渲染', () => {
    has(modalSrc, "import { escapeHtml } from '../dom.js'");
    has(modalSrc, 'renderSummaryBody');
    const bodyFn = modalSrc.slice(modalSrc.indexOf('export function renderSummaryBody'), modalSrc.indexOf('function loadingHtml'));
    has(bodyFn, 'escapeHtml(line)');
    hasNot(bodyFn, 'escapeHtml(summary)');
  });

  await check('R7 loading / 纸感样式 / 动效降级', () => {
    has(modalSrc, '正在通读全文，稍等片刻…');
    has(modalSrc, '每篇仅生成一次 · 内容更新后自动重算');
    has(modalSrc, 'AI SUMMARY');
    has(modalSrc, 'aria-modal');
    has(cssSrc, 'max-height: 80vh');
    has(cssSrc, '@keyframes ai-summary-breath');
    const reduced = cssSrc.slice(cssSrc.lastIndexOf('@media (prefers-reduced-motion: reduce)'));
    has(reduced, '.ai-summary__pulse { animation: none; }');
    has(cssSrc, '@media (max-width: 480px)');
    has(cssSrc, '.mp-cover { width: 38px; height: 38px; }');
  });

  await check('R8 renderSummaryBody 实际转义恶意文本', async () => {
    const source = modalSrc
      .replace("import { escapeHtml } from '../dom.js';", 'function escapeHtml(v) { return String(v).split("&").join("&amp;").split("<").join("&lt;").split(">").join("&gt;"); }')
      .replace('export function renderSummaryBody', 'function renderSummaryBody')
      .replace('export function openAiSummary', 'function openAiSummary')
      .replace('export function closeAiSummary', 'function closeAiSummary')
      .replace(/export default[\s\S]*$/, '')
      + '\nmodule.exports = { renderSummaryBody };\n';
    const mod = { exports: {} };
    vm.runInNewContext(source, { module: mod, exports: mod.exports, String, Array, RegExp, Object });
    const html = mod.exports.renderSummaryBody('<img src=x onerror=alert(1)>\n正常要点');
    hasNot(html, '<img');
    has(html, '&lt;img');
    eq((html.match(/<p class="ai-summary__line">/g) || []).length, 2);
  });

  await check('R9 后台新增四项配置且 Key 为密码框', () => {
    ['ai_summary_enabled', 'ai_api_key', 'ai_model', 'ai_summary_max_chars'].forEach((key) => {
      has(manageSrc, `key: '${key}'`);
    });
    has(manageSrc, "key: 'ai_api_key', label: 'Agnes API Key', type: 'string', password: true");
    has(manageSrc, 'defaultOn: true');
  });
}

/* ================================================================== *
 * 5. 语法 / 基线回归
 * ================================================================== */
async function s5() {
  section('5) 语法、依赖与基线回归');

  await check('V1 新增服务端文件通过 node --check', () => {
    ['server/services/aiConstants.js', 'server/services/aiSummaryService.js',
      'server/routes/aiSummary.js', 'scripts/qa-ai-summary.js'].forEach((rel) => {
      const result = spawnSync(process.execPath, ['--check', path.join(ROOT, rel)], { encoding: 'utf8' });
      eq(result.status, 0, `${rel}: ${String(result.stderr || '').split('\n')[0]}`);
    });
  });

  await check('V2 新增前端文件通过 ESM 语法检查', () => {
    ['assets/js/components/aiSummaryModal.js', 'assets/js/views/articleDetail.js'].forEach((rel) => {
      const source = read(rel);
      const result = spawnSync(process.execPath, ['--input-type=module', '--check'], { input: source, encoding: 'utf8' });
      eq(result.status, 0, `${rel}: ${String(result.stderr || '').split('\n')[0]}`);
    });
  });

  await check('V3 package.json / package-lock.json 无 diff', () => {
    const out = execSync('git status --short -- package.json package-lock.json', { cwd: ROOT, encoding: 'utf8' });
    eq(out.trim(), '');
  });

  if (process.env.QA_SKIP_BASELINE === '1') {
    console.log('  [SKIP] 基线脚本（QA_SKIP_BASELINE=1）');
    return;
  }

  await check('V4 npm run verify FAIL=0', () => {
    const out = execSync('npm run verify', { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    has(out, 'FAIL=0');
  });

  await check('V5 qa-reading-books / qa-mail-notify 不回归（FAIL=0）', () => {
    ['scripts/qa-reading-books.js', 'scripts/qa-mail-notify.js'].forEach((rel) => {
      if (!fs.existsSync(path.join(ROOT, rel))) return;
      const out = execSync(`"${process.execPath}" "${path.join(ROOT, rel)}"`, {
        cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
        env: Object.assign({}, process.env, { QA_SKIP_BASELINE: '1' })
      });
      has(out, 'FAIL=0', `${rel} 未通过`);
    });
  });

  await check('V5b qa-music 无新增失败（仅已知历史失败 1 条）', () => {
    let out = '';
    try {
      out = execSync(`"${process.execPath}" "${path.join(ROOT, 'scripts/qa-music.js')}"`, {
        cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
        env: Object.assign({}, process.env, { QA_SKIP_BASELINE: '1' })
      });
    } catch (err) {
      out = String((err && err.stdout) || '') + String((err && err.stderr) || '');
    }
    const match = /PASS=(\d+)\s+FAIL=(\d+)/.exec(out);
    ok(match, `qa-music 未输出结果摘要: ${out.split('\n').slice(-4).join(' | ')}`);
    ok(Number(match[2]) <= 1, `qa-music 出现新增失败: ${match[0]}`);
    if (Number(match[2]) === 1) has(out, '换绑 case 一次性吸附到新槽', '失败项不是已记录的历史项');
  });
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
