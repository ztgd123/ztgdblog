'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const SLASH = String.fromCharCode(47);

let passed = 0;
let failed = 0;

function section(title) {
  console.log('\n=== ' + title + ' ===');
}

async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log('  [PASS] ' + name);
  } catch (err) {
    failed += 1;
    console.error('  [FAIL] ' + name + ' :: ' + (err && err.message ? err.message : err));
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

function noComments(text) {
  const stripped = String(text).replace(/:\/\/[^\s"'<>)]*/g, '');
  const re = new RegExp('(^|[^\\w:' + SLASH + '\\\\])' + SLASH + SLASH
    + '|(^|[^\\w:*])' + SLASH + '\\*', 'g');
  return !re.test(stripped);
}

function loadService(articleRows, bookRows) {
  const dbCalls = [];
  const db = {
    query(sql, params) {
      dbCalls.push({ sql, params });
      if (/INSERT\s+INTO\s+book/i.test(sql)) {
        return Promise.resolve([{ insertId: 77, affectedRows: 1 }, {}]);
      }
      if (/UPDATE\s+book/i.test(sql) || /DELETE\s+FROM\s+book/i.test(sql)) {
        return Promise.resolve([{ affectedRows: 1 }, {}]);
      }
      if (/FROM\s+book/i.test(sql)) {
        return Promise.resolve([bookRows || [], {}]);
      }
      if (/FROM\s+article/i.test(sql)) {
        let rows = articleRows || [];
        if (/status\s*=\s*'published'/i.test(sql)) {
          rows = rows.filter((row) => row.status === 'published');
        }
        return Promise.resolve([rows, {}]);
      }
      return Promise.resolve([[], {}]);
    }
  };
  const errors = {
    badRequest(msg) { return new Error('BAD_REQUEST:' + msg); },
    notFound(msg) { return new Error('NOT_FOUND:' + msg); }
  };
  const slug = {
    publicUrl(urlKey) {
      return '/' + String(urlKey || '').split('/').map(encodeURIComponent).join('/');
    }
  };
  const sandbox = {
    require(name) {
      if (name === '../db') return db;
      if (name === '../errors') return errors;
      if (name === '../slug') return slug;
      throw new Error('未映射的 require: ' + name);
    },
    module: { exports: {} },
    URL, Map, Set, Number, String, Array, JSON, Date, Math, Boolean, Object, isNaN
  };
  sandbox.exports = sandbox.module.exports;
  vm.runInNewContext(read('server/services/bookService.js'), sandbox, { filename: 'bookService.js' });
  return { svc: sandbox.module.exports, dbCalls };
}

function transformEsm(source) {
  let body = String(source);
  body = body.replace(/^import\s*\{([\s\S]*?)\}\s*from\s*['"]([^'"]+)['"];?/gm, (all, names, spec) => {
    const list = names.split(',').map((item) => item.trim()).filter(Boolean);
    return list.map((name) => `const ${name} = __imports[${JSON.stringify(spec)}][${JSON.stringify(name)}];`).join('\n');
  });
  body = body.replace(/^import\s+([A-Za-z_$][\w$]*)\s+from\s+['"]([^'"]+)['"];?/gm, (all, name, spec) => {
    return `const ${name} = __imports[${JSON.stringify(spec)}].default;`;
  });
  let defaultName = '';
  body = body.replace(/^export\s+default\s+async\s+function\s+([A-Za-z_$][\w$]*)/m, (all, name) => {
    defaultName = name;
    return 'async function ' + name;
  });
  ok(defaultName, '未找到 default export');
  body += '\n__exports.default = ' + defaultName + ';';
  return body;
}

class StubElement {
  constructor(tag) {
    this.tagName = String(tag || 'div').toUpperCase();
    this.attributes = {};
    this.listeners = {};
    this.innerHTML = '';
    this.value = '';
    this.textContent = '';
    this.checked = false;
    this.parent = null;
  }

  setAttribute(key, value) {
    this.attributes[key] = String(value);
  }

  getAttribute(key) {
    return Object.prototype.hasOwnProperty.call(this.attributes, key)
      ? this.attributes[key] : null;
  }

  addEventListener(type, fn) {
    if (!this.listeners[type]) this.listeners[type] = [];
    this.listeners[type].push(fn);
  }

  removeEventListener(type, fn) {
    const list = this.listeners[type] || [];
    this.listeners[type] = list.filter((item) => item !== fn);
  }

  dispatch(type, event) {
    (this.listeners[type] || []).slice().forEach((fn) => fn(event));
  }

  listenerCount(type) {
    return (this.listeners[type] || []).length;
  }

  querySelectorAll() {
    return [];
  }

  scrollIntoView() {}
}

function makeReadingBrowser(books, apiError, escapeSpy) {
  const ids = {
    readingYears: new StubElement('nav'),
    readingTableHost: new StubElement('div')
  };
  const getCalls = [];
  const api = {
    get: async (url) => {
      getCalls.push(url);
      if (apiError) throw new Error(apiError);
      return books;
    }
  };
  const motion = {
    observeList() { return () => {}; }
  };
  const dom = {
    escapeHtml(value) {
      const raw = String(value === null || value === undefined ? '' : value);
      if (escapeSpy) escapeSpy.push(raw);
      return raw
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }
  };
  const sandbox = {
    __imports: {
      '../api.js': { default: api },
      '../motion.js': { default: motion },
      '../dom.js': dom
    },
    __exports: {},
    document: {
      getElementById(id) { return ids[id] || null; }
    },
    window: {},
    console, URL, Map, Set, Number, String, Array, JSON, Date, Math, Boolean, Object, RegExp
  };
  const instrumented = transformEsm(read('assets/js/views/readingTopics.js'))
    + '\n__exports.__internals = { yearsOf, countsOf, monthlyCounts, lineSvg, favoriteOf, favoriteHtml, summaryHtml };';
  vm.runInNewContext(instrumented, sandbox, {
    filename: 'readingTopics.js'
  });
  return {
    create: sandbox.__exports.default,
    ids,
    getCalls,
    internals: sandbox.__exports.__internals
  };
}

function makeManageBrowser(data, apiCalls) {
  const selectors = {};
  function element(key) {
    if (!selectors[key]) {
      const node = new StubElement(key.indexOf('#bookArticle') === 0 ? 'input' : 'div');
      node.value = '';
      if (key === '[data-edit-book]') node.setAttribute('data-edit-book', '5');
      if (key === '[data-del-book]') node.setAttribute('data-del-book', '5');
      selectors[key] = node;
    }
    return selectors[key];
  }
  const api = {
    get: async (url, params) => {
      apiCalls.push({ method: 'GET', url, params });
      if (url === '/api/admin/articles') {
        return {
          list: [
            { id: 11, title: '第一篇相关文章' },
            { id: 12, title: '第二篇相关文章' },
            { id: 13, title: '第三篇相关文章' }
          ]
        };
      }
      if (url === '/api/admin/books') return data;
      return {};
    },
    post: async (url, body) => { apiCalls.push({ method: 'POST', url, body }); return {}; },
    put: async (url, body) => { apiCalls.push({ method: 'PUT', url, body }); return {}; },
    del: async (url) => { apiCalls.push({ method: 'DELETE', url }); return {}; }
  };
  const dom = {
    escapeHtml(value) {
      return String(value === null || value === undefined ? '' : value)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    },
    qs(selector) { return element(selector); },
    qsa(selector) {
      if (selector === '[data-edit-book]') return [element('[data-edit-book]')];
      if (selector === '[data-del-book]') return [element('[data-del-book]')];
      return [];
    },
    formatMonthDay() { return ''; },
    beijingInputValue() { return ''; },
    beijingInputToUtcIso() { return ''; }
  };
  const sandbox = {
    __imports: {
      '../../api.js': { default: api },
      '../../gamePlatforms.js': { PLATFORMS: [] },
      '../../dom.js': dom
    },
    __exports: {},
    document: {
      dispatchEvent() {}
    },
    window: {
      confirm() { return true; },
      setTimeout(fn) { fn(); return 1; },
      clearTimeout() {}
    },
    CustomEvent: function CustomEvent() {},
    console, Map, Set, Number, String, Array, JSON, Date, Math, Boolean, Object, RegExp
  };
  vm.runInNewContext(transformEsm(read('assets/js/views/admin/manage.js')), sandbox, {
    filename: 'manage.js'
  });
  return { create: sandbox.__exports.default, element, apiCalls };
}

function loadAdminRouter(options) {
  const opts = options || {};
  const routes = [];
  function routerFactory() {
    const router = {};
    ['use', 'get', 'post', 'put', 'delete'].forEach((verb) => {
      router[verb] = (routePath, ...handlers) => {
        routes.push({ method: verb, path: String(routePath), fn: handlers[0] });
        return router;
      };
    });
    return router;
  }
  function expressStub() { return routerFactory(); }
  expressStub.Router = routerFactory;

  const calls = { tx: [], connQueries: [], dbQueries: [], sent: [] };
  const conn = {
    query: async (sql, params) => {
      calls.connQueries.push({ sql, params: params || [] });
      if (/SELECT\s+id,\s*finish_date\s+FROM\s+book/i.test(sql)) {
        return [opts.row ? [opts.row] : [], {}];
      }
      return [{ affectedRows: 1 }, {}];
    }
  };
  const db = {
    query: async (sql, params) => {
      calls.dbQueries.push({ sql, params: params || [] });
      return [[], {}];
    },
    withTransaction: async (fn) => {
      calls.tx.push({});
      return fn(conn);
    }
  };
  const makeHttpError = (code, message) => {
    const err = new Error(message || 'http-error');
    err.httpStatus = code;
    err.code = code === 400 ? 40001 : 40400;
    return err;
  };
  const errors = {
    badRequest: (msg) => makeHttpError(400, msg),
    notFound: (msg) => makeHttpError(404, msg),
    conflict: (msg) => makeHttpError(409, msg),
    forbidden: (msg) => makeHttpError(403, msg),
    internal: (msg) => makeHttpError(500, msg)
  };
  const response = {
    sendOk(res, data, status) {
      calls.sent.push({ data, status: status || 200 });
      res.status(status || 200).json({ code: 0, data });
    }
  };
  const noop = () => {};
  const modules = {
    '../config': { upload: { dir: '' } },
    '../db': db,
    '../errors': errors,
    '../response': response,
    '../auth': { requireAuth: noop },
    '../markdown': { render: () => ({}) },
    '../slug': {},
    '../upload': { imageUpload: { single: () => noop } },
    '../logger': { info: noop, warn: noop, error: noop },
    '../services/mailConstants': { CONFIG_KEYS: {}, isStateKey: () => false },
    '../services/metaService': {},
    '../services/articleService': {},
    '../services/noteService': {},
    '../services/commentService': {},
    '../services/linkService': {},
    '../services/gameService': {},
    '../services/bookService': {},
    '../services/footprintService': {},
    '../services/mailService': {}
  };
  const sandbox = {
    require(name) {
      if (name === 'express') return expressStub;
      if (name === 'fs' || name === 'path') return require(name);
      if (Object.prototype.hasOwnProperty.call(modules, name)) return modules[name];
      return {};
    },
    module: { exports: {} },
    console, process, Date, Math, Number, String, Array, Object, JSON,
    RegExp, Boolean, Error, Map, Set, Promise, isNaN
  };
  sandbox.exports = sandbox.module.exports;
  vm.runInNewContext(read('server/routes/admin.js'), sandbox, { filename: 'admin.js' });

  const favoriteRoutes = routes.filter((route) => route.method === 'put'
    && route.path === '/books/:id/favorite');
  ok(favoriteRoutes.length === 1, '未找到唯一 PUT /books/:id/favorite 路由');
  return { handler: favoriteRoutes[0].fn, calls, routes };
}

async function invokeFavorite(row, id, body) {
  const router = loadAdminRouter({ row });
  const res = {
    status(code) { this.code = code; return this; },
    json(payload) { this.payload = payload; return this; }
  };
  let nextErr = null;
  await router.handler({ params: { id: String(id) }, body }, res, (err) => { nextErr = err; });
  return { res, nextErr, calls: router.calls };
}

async function extendedChecks() {
  function mk(title, date, extra) {
    return Object.assign({
      title, author: '甲', finishDate: date, doubanUrl: '', articles: []
    }, extra || {});
  }
  function svgOf(html) {
    const matched = /<svg class="reading-chart-svg"[\s\S]*?<\/svg>/.exec(html);
    ok(matched, '未渲染折线图 SVG');
    return matched[0];
  }
  function circleCount(svg) {
    return (svg.match(/<circle class="reading-chart-point"/g) || []).length;
  }
  function titlesOf(svg) {
    return svg.match(/<title>\d+ 月：\d+ 本<\/title>/g) || [];
  }
  function asideOf(html) {
    const matched = /<aside class="reading-favorite"[\s\S]*?<\/aside>/.exec(html);
    ok(matched, '未渲染本年最爱面板');
    return matched[0];
  }
  function serviceRows(rows) {
    const raw = rows.map((row) => ({
      id: row.id,
      title: row.title,
      author: row.author || '甲',
      finish_date: row.finishDate,
      douban_url: '',
      article_ids: '[]',
      sort_order: 0,
      is_favorite: row.isFavorite ? 1 : 0
    }));
    return loadService([], raw);
  }
  const tick = () => new Promise((resolve) => setImmediate(resolve));

  section('F. 月度统计：当前年 / 空月 / 非法日期 / 册次');

  await check('F1 monthlyCounts 只统计当前年且空月为 0', () => {
    const { internals } = makeReadingBrowser([]);
    const rows = [
      mk('26-1', '2026-01-05'), mk('26-1b', '2026-01-19'),
      mk('26-12', '2026-12-31'), mk('25-1', '2025-01-05')
    ];
    eq(JSON.stringify(internals.monthlyCounts(rows, '2026')),
      JSON.stringify([2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]));
    eq(JSON.stringify(internals.monthlyCounts(rows, '2025')),
      JSON.stringify([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
  });

  await check('F2 非法 finishDate 不计入月度统计', () => {
    const { internals } = makeReadingBrowser([]);
    const rows = [
      mk('a', '未知'), mk('b', '2026-2-3'), mk('c', '2026-13-01'),
      mk('d', '2026-00-10'), mk('e', '2026-01-32'), mk('f', ''),
      mk('g', null), mk('h', '2026-01-09')
    ];
    const counts = internals.monthlyCounts(rows, '2026');
    eq(counts.reduce((sum, value) => sum + value, 0), 1);
    eq(counts[0], 1);
    eq(counts.length, 12);
  });

  await check('F3 同一书名多条按册次累加而非合并', async () => {
    const rows = [
      mk('重读之书', '2026-03-01'), mk('重读之书', '2026-03-02'),
      mk('重读之书', '2026-04-01')
    ];
    const html = (await makeReadingBrowser(rows).create()).render();
    const titles = titlesOf(svgOf(html));
    eq(titles.length, 12);
    ok(titles.includes('<title>3 月：2 本</title>'), '3 月应按册次记 2 本');
    ok(titles.includes('<title>4 月：1 本</title>'));
    ok(!titles.some((item) => /：3 本/.test(item)), '不得把同书名合并到单月');
  });

  await check('F4 渲染出的月度 title 与 monthlyCounts 完全一致', async () => {
    const rows = [
      mk('a', '2026-02-01'), mk('b', '2026-02-02'), mk('c', '2026-02-03'),
      mk('d', '2026-09-09'), mk('e', '2025-02-02')
    ];
    const browser = makeReadingBrowser(rows);
    const html = (await browser.create()).render();
    const counts = browser.internals.monthlyCounts(rows, '2026');
    counts.forEach((value, index) => {
      ok(html.includes(`<title>${index + 1} 月：${value} 本</title>`),
        `${index + 1} 月 title 与统计不一致`);
    });
    eq(titlesOf(svgOf(html)).length, 12);
  });

  await check('F5 空年（存在年份但当月全为 0）不出 NaN', async () => {
    const rows = [mk('bad', '2026-00-00'), mk('old', '2025-05-05')];
    const html = (await makeReadingBrowser(rows).create()).render();
    const svg = svgOf(html);
    ok(!/NaN|undefined/.test(svg), '空年 SVG 不得出现 NaN/undefined');
    eq(circleCount(svg), 12);
    eq(titlesOf(svg).filter((item) => item.includes('：0 本')).length, 12);
    ok(/<text class="reading-chart-tick"[^>]*>0<\/text>/.test(svg), '最大值刻度应为 0');
  });

  section('G. 内联 SVG 折线图：点数 / 刻度 / 重绘');

  await check('G1 SVG 含 12 点、12 月份标签、折线与中文 aria-label', async () => {
    const html = (await makeReadingBrowser([
      mk('a', '2026-01-01'), mk('b', '2026-06-01')
    ]).create()).render();
    const svg = svgOf(html);
    eq(circleCount(svg), 12);
    eq((svg.match(/class="reading-chart-month"/g) || []).length, 12);
    ok(svg.includes('1月</text>') && svg.includes('12月</text>'), '月份标签缺失');
    ok(svg.includes('role="img"'));
    ok(svg.includes('aria-label="2026 年 1 至 12 月阅读完成数量折线图"'));
    const poly = /<polyline class="reading-chart-line" points="([^"]+)"/.exec(svg);
    ok(poly, '缺折线 polyline');
    eq(poly[1].trim().split(/\s+/).length, 12);
  });

  await check('G2 最大值与 0 刻度正确，点坐标按最大值归一', async () => {
    const rows = [
      mk('a', '2026-01-01'), mk('b', '2026-01-02'),
      mk('c', '2026-01-03'), mk('d', '2026-01-04'),
      mk('e', '2026-06-01'), mk('f', '2026-06-02')
    ];
    const svg = svgOf((await makeReadingBrowser(rows).create()).render());
    ok(/<text class="reading-chart-tick"[^>]*>4<\/text>/.test(svg), '最大刻度应为 4');
    ok(/<text class="reading-chart-tick"[^>]*>0<\/text>/.test(svg), '基线刻度应为 0');
    const circles = svg.match(/<circle class="reading-chart-point" cx="[\d.]+" cy="[\d.]+"/g) || [];
    eq(circles.length, 12);
    eq(/cy="([\d.]+)"/.exec(circles[0])[1], '30.0', '最大值点应在顶部');
    eq(/cy="([\d.]+)"/.exec(circles[5])[1], '90.0', '半值点应在中线');
    eq(/cy="([\d.]+)"/.exec(circles[11])[1], '150.0', '0 值点应在基线');
  });

  await check('G3 切年重绘点数与数据一致，且不额外请求接口', async () => {
    const rows = [mk('a', '2026-01-01'), mk('b', '2026-01-02'), mk('c', '2025-03-01')];
    const browser = makeReadingBrowser(rows);
    const view = await browser.create();
    view.mount();
    eq(browser.getCalls.length, 1);
    browser.ids.readingYears.dispatch('click', {
      target: { closest: () => ({ getAttribute: () => '2025' }) }
    });
    eq(browser.getCalls.length, 1, '切年不得重新请求接口');
    const html = browser.ids.readingTableHost.innerHTML;
    const svg = svgOf(html);
    eq(circleCount(svg), 12);
    eq((html.match(/class="reading-chart-svg"/g) || []).length, 1, '图表与表格应共用一次重绘');
    ok(html.includes('<title>3 月：1 本</title>'), '切年后数据点内容应更新');
    ok(!html.includes('<title>1 月：2 本</title>'), '切年后不应残留旧数据');
    ok(html.includes('class="reading-favorite"') && html.includes('class="reading-table"'));
    ok(!/NaN|undefined/.test(html));
    view.destroy();
  });

  await check('G4 季度分布与空数据年不报错', async () => {
    const rows = [
      mk('q1', '2026-01-01'), mk('q2', '2026-04-01'),
      mk('q3', '2026-07-01'), mk('q4', '2026-10-01')
    ];
    const html = (await makeReadingBrowser(rows).create()).render();
    const svg = svgOf(html);
    eq(circleCount(svg), 12);
    eq(titlesOf(svg).filter((item) => item.includes('：1 本')).length, 4);
    eq(titlesOf(svg).filter((item) => item.includes('：0 本')).length, 8);
    ok(!/NaN|undefined/.test(html));
  });

  section('H. 本年最爱默认值：单本默认 / 手动优先 / 不写库');

  await check('H1 某年仅 1 条且无标记 → isFavorite=true 且不写库', async () => {
    const { svc, dbCalls } = serviceRows([
      { id: 1, title: '唯一一本', finishDate: '2026-05-01' }
    ]);
    const list = await svc.list();
    eq(list.length, 1);
    eq(list[0].isFavorite, true);
    eq(dbCalls.length, 1, '默认最爱只能来自查询，不得写库');
    ok(!dbCalls.some((call) => /UPDATE|INSERT|DELETE/i.test(call.sql)));
  });

  await check('H2 某年 2 条无标记 → 两条均为 false', async () => {
    const { svc } = serviceRows([
      { id: 1, title: '甲', finishDate: '2026-01-01' },
      { id: 2, title: '乙', finishDate: '2026-07-07' }
    ]);
    const list = await svc.list();
    eq(list.length, 2);
    ok(list.every((item) => item.isFavorite === false));
  });

  await check('H3 手动标记优先且一年最多一个', async () => {
    const { svc } = serviceRows([
      { id: 1, title: '甲', finishDate: '2026-01-01' },
      { id: 2, title: '乙', finishDate: '2026-02-02', isFavorite: true },
      { id: 3, title: '丙', finishDate: '2026-03-03' }
    ]);
    const list = await svc.list();
    eq(list.filter((item) => item.isFavorite).length, 1);
    eq(list.filter((item) => item.isFavorite)[0].title, '乙');
  });

  await check('H4 多年份最默认值彼此独立', async () => {
    const { svc } = serviceRows([
      { id: 1, title: '25唯一', finishDate: '2025-01-01' },
      { id: 2, title: '26甲', finishDate: '2026-01-01' },
      { id: 3, title: '26乙', finishDate: '2026-02-01', isFavorite: true },
      { id: 4, title: '24甲', finishDate: '2024-01-01' },
      { id: 5, title: '24乙', finishDate: '2024-02-01' }
    ]);
    const list = await svc.list();
    const byTitle = {};
    list.forEach((item) => { byTitle[item.title] = item.isFavorite; });
    eq(byTitle['25唯一'], true);
    eq(byTitle['26甲'], false);
    eq(byTitle['26乙'], true);
    eq(byTitle['24甲'], false);
    eq(byTitle['24乙'], false);
  });

  await check('H5 yearOfDate 对非法日期返回空串', () => {
    const { svc } = loadService([], []);
    eq(svc.yearOfDate('2026-01-01'), '2026');
    ['未知', '2026-2-3', '', null, undefined, '2026-1-01', '2026-01-1']
      .forEach((value) => eq(svc.yearOfDate(value), '', String(value)));
  });

  await check('H6 toDto 的 isFavorite 是严格布尔值', () => {
    const { svc } = loadService([], []);
    const map = new Map();
    const dto = (value) => svc.toDto({
      id: 1, title: 'a', finish_date: '2026-01-01', is_favorite: value
    }, map, false);
    eq(dto(1).isFavorite, true);
    eq(dto(0).isFavorite, false);
    eq(dto('1').isFavorite, true);
    eq(dto(undefined).isFavorite, false);
  });

  await check('H7 adminList 返回原始标记，不套用单本默认', async () => {
    const { svc } = serviceRows([
      { id: 1, title: '唯一一本', finishDate: '2026-05-01' }
    ]);
    const admin = await svc.adminList();
    eq(admin.list[0].isFavorite, false, '后台必须保留原始标记');
  });

  await check('H8 跨年修改最爱记录时清除新年份其它最爱', async () => {
    const { svc, dbCalls } = loadService([], [{
      id: 9, title: '甲', author: '甲', finish_date: '2025-01-01',
      douban_url: '', article_ids: '[]', sort_order: 0, is_favorite: 1
    }]);
    await svc.update(9, {
      title: '甲', author: '甲', finishDate: '2026-02-02', doubanUrl: '', articleIds: []
    });
    const clears = dbCalls.filter((call) => /SET is_favorite = 0 WHERE YEAR\(finish_date\)/.test(call.sql));
    eq(clears.length, 1, '跨年后应清除新年份其它最爱');
    eq(clears[0].params[0], 2026);
    eq(clears[0].params[1], 9);
  });

  section('I. 本年最爱面板：字段 / 文案 / 转义');

  await check('I1 面板只显示书名与作者', async () => {
    const html = (await makeReadingBrowser([
      mk('甲书', '2026-01-01', { isFavorite: true, author: '甲作者' })
    ]).create()).render();
    const aside = asideOf(html);
    ok(aside.includes('<p class="reading-favorite__book">甲书</p>'));
    ok(aside.includes('<p class="reading-favorite__author">甲作者</p>'));
    ok(html.includes('aria-label="2026 本年最爱"'));
    ok(aside.includes('<h3 class="reading-favorite__title">本年最爱</h3>'));
  });

  await check('I2 未设置时显示「未设置」且不渲染作者', async () => {
    const aside = asideOf((await makeReadingBrowser([
      mk('甲书', '2026-01-01')
    ]).create()).render());
    ok(aside.includes('<p class="reading-favorite__book is-empty">未设置</p>'));
    ok(!aside.includes('reading-favorite__author'));
  });

  await check('I3 书名作者动态文本经 escapeHtml', async () => {
    const escaped = [];
    const html = (await makeReadingBrowser([
      mk('<img src=x onerror=alert(1)>', '2026-01-01', {
        isFavorite: true, author: '<script>alert(2)</script>'
      })
    ], null, escaped).create()).render();
    const aside = asideOf(html);
    ok(escaped.includes('<img src=x onerror=alert(1)>'), '书名应经 escapeHtml');
    ok(escaped.includes('<script>alert(2)</script>'), '作者应经 escapeHtml');
    ok(aside.includes('&lt;img src=x onerror=alert(1)&gt;'));
    ok(aside.includes('&lt;script&gt;alert(2)&lt;/script&gt;'));
    ok(!aside.includes('<img src=x') && !aside.includes('<script>alert(2)'));
  });

  await check('I4 面板不含封面或豆瓣链接，表格豆瓣链接仍保留', async () => {
    const html = (await makeReadingBrowser([
      mk('甲书', '2026-01-01', {
        isFavorite: true, doubanUrl: 'https://book.douban.com/subject/9/'
      })
    ]).create()).render();
    const aside = asideOf(html);
    ok(!/img|cover|douban|href=|src=/i.test(aside), '最爱面板不应出现封面或豆瓣链接');
    ok(html.includes('class="reading-douban" href="https://book.douban.com/subject/9/"'),
      '原表格中的豆瓣链接应保留');
  });

  await check('I5 favoriteOf 优先取首个手动标记，跨年返回 null', () => {
    const { internals } = makeReadingBrowser([]);
    const rows = [
      mk('甲', '2026-01-01', { isFavorite: true }),
      mk('乙', '2026-02-01', { isFavorite: true })
    ];
    eq(internals.favoriteOf(rows, '2026').title, '甲');
    eq(internals.favoriteOf(rows, '2025'), null);
  });

  section('J. 后台最爱接线（stub api，不发真实请求）');

  await check('J1 后台表格含最爱列、按钮与对应文案', async () => {
    const data = { list: [
      { id: 5, title: '甲', author: 'A', finishDate: '2026-01-01', doubanUrl: '',
        sortOrder: 0, articleIds: [], articles: [], isFavorite: true },
      { id: 6, title: '乙', author: 'B', finishDate: '2026-02-01', doubanUrl: '',
        sortOrder: 0, articleIds: [], articles: [], isFavorite: false }
    ] };
    const browser = makeManageBrowser(data, []);
    const html = (await browser.create({ path: '/admin/books', query: {} })).render();
    ok(html.includes('<th>最爱</th>'), '缺最爱列');
    ok(html.includes('data-fav-book="5"') && html.includes('data-fav-book="6"'));
    ok(html.includes('data-favorite="1">取消最爱</button>'));
    ok(html.includes('data-favorite="0">设为最爱</button>'));
    ok(html.includes('<span class="tag tag--ok">本年最爱</span>'));
  });

  await check('J2 点击按钮调用 PUT favorite，路径与 payload 正确且刷新', async () => {
    const data = { list: [
      { id: 5, title: '甲', author: 'A', finishDate: '2026-01-01', doubanUrl: '',
        sortOrder: 0, articleIds: [], articles: [], isFavorite: true },
      { id: 6, title: '乙', author: 'B', finishDate: '2026-02-01', doubanUrl: '',
        sortOrder: 0, articleIds: [], articles: [], isFavorite: false }
    ] };
    const apiCalls = [];
    const browser = makeManageBrowser(data, apiCalls);
    const view = await browser.create({ path: '/admin/books', query: {} });
    view.mount();
    const button = (id, fav) => ({
      getAttribute(key) {
        if (key === 'data-fav-book') return id;
        if (key === 'data-favorite') return fav;
        return null;
      }
    });
    const host = browser.element('#booksTableWrap');
    host.dispatch('click', { target: { closest: () => button('6', '0') } });
    await tick();
    host.dispatch('click', { target: { closest: () => button('5', '1') } });
    await tick();
    const puts = apiCalls.filter((call) => call.method === 'PUT');
    eq(puts.length, 2);
    eq(puts[0].url, '/api/admin/books/6/favorite');
    eq(JSON.stringify(puts[0].body), '{"favorite":true}');
    eq(puts[1].url, '/api/admin/books/5/favorite');
    eq(JSON.stringify(puts[1].body), '{"favorite":false}');
    ok(!apiCalls.some((call) => /fetch|XMLHttpRequest/i.test(JSON.stringify(call))));
  });

  await check('J3 favorite 处理函数静态接线无 fetch 直连', () => {
    const source = read('assets/js/views/admin/manage.js');
    const region = /async function toggleFavorite\([\s\S]*?\n    \}/.exec(source);
    ok(region, '未找到 toggleFavorite');
    ok(region[0].includes('api.put(`/api/admin/books/${id}/favorite`, { favorite })'));
    ok(region[0].includes("target.closest('[data-fav-book]')"));
    ok(!/fetch\(|XMLHttpRequest/.test(region[0]));
  });

  section('K. 后端 PUT /books/:id/favorite 行为');

  await check('K1 id 非正整数被拒且不进入事务', async () => {
    for (const id of ['abc', '0', '-1', '1.5', '']) {
      const { nextErr, calls } = await invokeFavorite(
        { id: 3, finish_date: '2026-01-01' }, id, { favorite: true });
      ok(nextErr && nextErr.httpStatus === 400, 'id=' + id + ' 应被拒绝');
      eq(calls.tx.length, 0);
    }
  });

  await check('K2 favorite 非严格布尔值被拒', async () => {
    for (const favorite of ['true', 1, 0, null, undefined]) {
      const { nextErr, calls } = await invokeFavorite(
        { id: 3, finish_date: '2026-01-01' }, 3, { favorite });
      ok(nextErr && nextErr.httpStatus === 400, 'favorite=' + String(favorite) + ' 应被拒绝');
      eq(calls.tx.length, 0);
    }
  });

  await check('K3 不存在的 id 返回 404', async () => {
    const { nextErr, calls } = await invokeFavorite(null, 3, { favorite: true });
    ok(nextErr && nextErr.httpStatus === 404, '应返回 404');
    eq(calls.tx.length, 1);
    eq(calls.connQueries.length, 1);
  });

  await check('K4 置最爱事务顺序：先清该年再置目标', async () => {
    const { res, nextErr, calls } = await invokeFavorite(
      { id: 3, finish_date: '2026-05-01' }, 3, { favorite: true });
    eq(nextErr, null);
    eq(res.code, 200);
    eq(JSON.stringify(calls.sent[0].data), '{"id":3,"favorite":true,"year":2026}');
    eq(calls.tx.length, 1);
    eq(calls.connQueries.length, 3);
    ok(/SELECT id, finish_date FROM book WHERE id = \?/.test(calls.connQueries[0].sql));
    eq(calls.connQueries[0].params[0], 3);
    const clear = calls.connQueries[1];
    ok(/UPDATE book SET is_favorite = 0 WHERE YEAR\(finish_date\) = \?/.test(clear.sql));
    eq(clear.params[0], 2026);
    const set = calls.connQueries[2];
    ok(/UPDATE book SET is_favorite = 1 WHERE id = \?/.test(set.sql));
    eq(set.params[0], 3);
  });

  await check('K5 取消最爱只清目标，不清整年', async () => {
    const { nextErr, calls } = await invokeFavorite(
      { id: 3, finish_date: '2026-05-01' }, 3, { favorite: false });
    eq(nextErr, null);
    eq(calls.connQueries.length, 2);
    ok(!calls.connQueries.some((call) => /YEAR\(finish_date\)/.test(call.sql)));
    ok(/UPDATE book SET is_favorite = 0 WHERE id = \?/.test(calls.connQueries[1].sql));
    eq(calls.connQueries[1].params[0], 3);
  });

  await check('K6 库内 finish_date 非法返回 400', async () => {
    const { nextErr, calls } = await invokeFavorite(
      { id: 3, finish_date: '未知' }, 3, { favorite: true });
    ok(nextErr && nextErr.httpStatus === 400);
    eq(calls.connQueries.length, 1);
  });

  section('L. 静态声明与迁移 SQL');

  await check('L1 阅读页含静态声明文案', async () => {
    const html = (await makeReadingBrowser([]).create()).render();
    ok(html.includes('<p class="reading-note">过往阅读记录尚未录入完成</p>'));
    ok(html.includes('还没有阅读记录'));
    ok(read('assets/js/views/readingTopics.js').includes('过往阅读记录尚未录入完成'));
  });

  await check('L2 迁移文件幂等且只给 book 加 is_favorite', () => {
    const rel = 'sql/migrations/2026-12-03-book-favorite.sql';
    ok(fs.existsSync(path.join(ROOT, rel)), '迁移文件不存在');
    const sql = read(rel);
    ok(/information_schema\.COLUMNS/i.test(sql), '缺 information_schema 幂等判断');
    ok(/COLUMN_NAME = 'is_favorite'/.test(sql));
    ok(/PREPARE\s+atblog_stmt/i.test(sql) && /EXECUTE\s+atblog_stmt/i.test(sql)
      && /DEALLOCATE\s+PREPARE\s+atblog_stmt/i.test(sql), '缺 PREPARE 幂等执行');
    ok(/ALTER\s+TABLE\s+`book`\s+ADD\s+COLUMN\s+`is_favorite`\s+TINYINT\(1\)\s+NOT\s+NULL\s+DEFAULT\s+0/i.test(sql));
    eq((sql.match(/ALTER\s+TABLE/gi) || []).length, 1, '只能有一次 ALTER');
    ok(!/CREATE\s+TABLE|DROP\s+TABLE|ALTER\s+TABLE\s+`(?!book)/i.test(sql));
  });

  await check('L3 schema.sql 的 book 表同步包含 is_favorite', () => {
    const schema = read('sql/schema.sql');
    const block = /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+book\s*\(([\s\S]*?)\n\)/.exec(schema);
    ok(block, '未找到 book 建表语句');
    ok(/is_favorite\s+TINYINT\(1\)\s+NOT\s+NULL\s+DEFAULT\s+0/.test(block[1]),
      'book 表缺 is_favorite 列定义');
  });
}

async function main() {
  section('A. 文件与迁移结构');

  const FILES = [
    'assets/js/views/readingTopics.js',
    'server/services/bookService.js',
    'server/routes/books.js',
    'sql/migrations/2026-12-03-reading-books.sql'
  ];

  await check('A1 四个新增文件都存在', () => {
    FILES.forEach((rel) => ok(fs.existsSync(path.join(ROOT, rel)), rel + ' 不存在'));
  });

  await check('A2 迁移建表字段齐全且幂等', () => {
    const sql = read('sql/migrations/2026-12-03-reading-books.sql');
    ok(/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+book/i.test(sql));
    ['title', 'author', 'finish_date', 'douban_url', 'article_ids', 'sort_order',
      'created_at', 'updated_at', 'PRIMARY KEY', 'idx_finish_date'].forEach((part) => {
      ok(sql.includes(part), '缺 ' + part);
    });
  });

  await check('A3 迁移 specialLinks 追加阅读且不覆盖已有配置', () => {
    const sql = read('sql/migrations/2026-12-03-reading-books.sql');
    ok(/INSERT\s+IGNORE\s+INTO\s+config/i.test(sql), '缺 INSERT IGNORE');
    ok(/UPDATE\s+config/i.test(sql), '缺 UPDATE');
    ok(sql.includes("cfg_key = 'specialLinks'"));
    ok(sql.includes("JSON_SEARCH(value, 'one', '/topics/reading') IS NOT NULL"), '缺幂等判定');
    ok(sql.includes("'/topics/reading'"));
    ok(sql.includes("'阅读'"));
    ok(!/WHERE\s+value\s+IN\s*\('\[\]'/i.test(sql), '不得无条件覆盖已有 specialLinks');
  });

  await check('A4 schema.sql 与迁移同表结构', () => {
    const schema = read('sql/schema.sql');
    ok(/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+book/i.test(schema));
    ['title', 'author', 'finish_date', 'douban_url', 'article_ids', 'idx_finish_date']
      .forEach((part) => ok(schema.includes(part), 'schema 缺 ' + part));
  });

  await check('A5 自有 JS 零注释', () => {
    FILES.filter((rel) => /\.js$/.test(rel)).concat([
      'assets/js/main.js', 'assets/js/admin.js', 'assets/js/views/admin/manage.js'
    ]).forEach((rel) => {
      ok(noComments(read(rel)), rel + ' 含注释');
    });
  });

  section('B. 服务端校验与 DTO（真实 bookService + stub db）');

  await check('B1 日期校验精确到日且拒绝非法日期', () => {
    const { svc } = loadService([], []);
    ok(svc.validDate('2024-05-03'));
    ok(!svc.validDate('2024-05'));
    ok(!svc.validDate('2024-13-01'));
    ok(!svc.validDate('2024-02-30'));
    assert.throws(() => svc.finishDate('2024-5-3'), /结束阅读时间/);
  });

  await check('B2 书名作者必填，豆瓣链接仅 http(s)', () => {
    const { svc } = loadService([], []);
    assert.throws(() => svc.normalize({ title: '', author: '甲', finishDate: '2024-01-01' }), /书名/);
    assert.throws(() => svc.normalize({ title: '书', author: '', finishDate: '2024-01-01' }), /作者/);
    eq(svc.normalizeDouban(''), '');
    eq(svc.normalizeDouban(' https://book.douban.com/subject/1/ '), 'https://book.douban.com/subject/1/');
    assert.throws(() => svc.normalizeDouban('javascript:alert(1)'), /http/);
  });

  await check('B3 关联文章 id 去重、拒绝非法值、上限 20', () => {
    const { svc } = loadService([], []);
    eq(JSON.stringify(svc.normalizeArticleIds([3, '3', 5])), '[3,5]');
    assert.throws(() => svc.normalizeArticleIds([0]), /关联文章/);
    assert.throws(() => svc.normalizeArticleIds([-1]), /关联文章/);
    assert.throws(() => svc.normalizeArticleIds(Array.from({ length: 21 }, (_, i) => i + 1)), /最多/);
  });

  await check('B4 normalize 输出五个录入字段', () => {
    const { svc } = loadService([], []);
    const value = svc.normalize({
      title: '书', author: '甲', finishDate: '2024-01-02',
      doubanUrl: 'https://book.douban.com/subject/9/', articleIds: [4, 5]
    });
    eq(JSON.stringify(Object.keys(value).sort()),
      JSON.stringify(['articleIds', 'author', 'doubanUrl', 'finishDate', 'title']));
  });

  const bookRows = [
    {
      id: 1, title: '甲书', author: '甲作者', finish_date: '2024-05-03',
      douban_url: 'https://book.douban.com/subject/1/', article_ids: '[11,12]', sort_order: 0
    },
    {
      id: 2, title: '乙书', author: '乙作者', finish_date: '2023-11-02',
      douban_url: '', article_ids: '[]', sort_order: 0
    }
  ];
  const articleRows = [
    { id: 11, title: '已发布文章', url_key: '2024/01/01/a', status: 'published' },
    { id: 12, title: '草稿文章', url_key: '2024/02/02/b', status: 'draft' }
  ];

  await check('B5 public 列表只返回已发布文章链接，无文章则空数组', async () => {
    const { svc, dbCalls } = loadService(articleRows, bookRows);
    const list = await svc.list();
    eq(list.length, 2);
    eq(list[0].title, '甲书');
    eq(list[0].articles.length, 1);
    eq(list[0].articles[0].title, '已发布文章');
    eq(list[0].articles[0].url, '/2024/01/01/a');
    eq(list[0].articleIds, undefined, 'public 不暴露内部 id');
    eq(list[1].articles.length, 0, '无关联文章应为空数组');
    ok(dbCalls.some((call) => /status\s*=\s*'published'/.test(call.sql)), '查询必须过滤草稿');
  });

  await check('B6 后台列表返回 articleIds 与草稿标题供编辑回填', async () => {
    const { svc } = loadService(articleRows, bookRows);
    const data = await svc.adminList();
    eq(data.list[0].articleIds.length, 2);
    eq(data.list[0].articles.length, 2);
    eq(data.list[0].articles[1].title, '草稿文章');
    eq(data.list[0].sortOrder, 0);
  });

  await check('B7 CRUD 写入 article_ids 为 JSON 且更新删除校验 id', async () => {
    const { svc, dbCalls } = loadService(articleRows, bookRows);
    const created = await svc.create({
      title: '丙书', author: '丙', finishDate: '2025-01-01', articleIds: [11]
    });
    eq(created.id, 77);
    const insert = dbCalls.filter((call) => /INSERT\s+INTO\s+book/.test(call.sql))[0];
    eq(insert.params[4], '[11]');
    await svc.update(3, {
      title: '丁书', author: '丁', finishDate: '2025-02-02', articleIds: []
    });
    await svc.remove(3);
    await assert.rejects(() => svc.update(0, {}), /id/);
    await assert.rejects(() => svc.remove(0), /id/);
  });

  section('C. 前台专题页（真实 readingTopics.js + stub api/DOM）');

  const sampleBooks = [
    {
      id: 1, title: '甲书', author: '甲作者', finishDate: '2024-05-03',
      doubanUrl: 'https://book.douban.com/subject/1/',
      articles: [{ id: 11, title: '读甲书', url: '/2024/01/01/a' }]
    },
    {
      id: 2, title: '乙书', author: '乙作者', finishDate: '2023-11-02',
      doubanUrl: '', articles: []
    }
  ];
  let readingBrowser = makeReadingBrowser(sampleBooks);
  let readingView = await readingBrowser.create();
  let readingHtml = readingView.render();

  await check('C1 年份从 finish_date 提取，最新年份默认激活', () => {
    ok(readingHtml.includes('class="reading-years"'));
    ok(readingHtml.includes('data-year="2024"') && readingHtml.includes('data-year="2023"'));
    ok(readingHtml.includes('class="reading-year is-active"'));
    eq((readingHtml.match(/aria-pressed="true"/g) || []).length, 1);
    ok(readingHtml.indexOf('aria-pressed="true"') < readingHtml.indexOf('aria-pressed="false"'));
    ok(readingHtml.indexOf('data-year="2024"') < readingHtml.indexOf('data-year="2023"'));
    ok(!readingHtml.includes('data-year="2025"'));
  });

  await check('C2 当年表格列齐全且显示当年书籍', () => {
    ok(readingHtml.includes('<th>书名</th><th>作者</th><th>结束阅读时间</th><th>豆瓣链接</th><th>相关文章</th>'));
    ok(readingHtml.includes('甲书') && readingHtml.includes('甲作者') && readingHtml.includes('2024-05-03'));
    ok(!readingHtml.includes('乙书'), '默认只显示最新年份');
    ok(readingHtml.includes('href="/topics" data-link'));
  });

  await check('C3 豆瓣与文章外链带 target 和 noopener noreferrer', () => {
    ok(readingHtml.includes('class="reading-douban" href="https://book.douban.com/subject/1/"'));
    ok(readingHtml.includes('class="reading-article" href="/2024/01/01/a"'));
    ok(readingHtml.includes('target="_blank" rel="noopener noreferrer"'));
  });

  await check('C4 无关联文章的书籍相关文章列留空', () => {
    readingView.mount();
    readingBrowser.ids.readingYears.dispatch('click', {
      target: { closest: () => ({ getAttribute: () => '2023' }) }
    });
    const html = readingBrowser.ids.readingTableHost.innerHTML;
    ok(html.includes('乙书'));
    ok(html.includes('<td class="reading-cell-articles"></td>'), '空列不得有占位符');
    ok(!html.includes('甲书'));
  });

  await check('C5 destroy 解绑年份点击', () => {
    const before = readingBrowser.ids.readingYears.listenerCount('click');
    readingView.destroy();
    eq(readingBrowser.ids.readingYears.listenerCount('click'), before - 1);
  });

  await check('C6 空库显示中文空态且无年份切换器', async () => {
    const browser = makeReadingBrowser([]);
    const view = await browser.create();
    const html = view.render();
    ok(html.includes('还没有阅读记录'));
    ok(!html.includes('class="reading-years"'));
  });

  await check('C7 标题经 HTML 转义，不生成真实标签', async () => {
    const browser = makeReadingBrowser([{
      id: 9, title: '<img src=x onerror=alert(1)>', author: '甲', finishDate: '2024-01-01',
      doubanUrl: '', articles: []
    }]);
    const html = (await browser.create()).render();
    ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
    ok(!html.includes('<img src=x'));
  });

  function countTexts(html) {
    const spans = html.match(/<span class="reading-year-count">\d+本<\/span>/g) || [];
    return spans.map((span) => /\d+/.exec(span)[0]).join(',');
  }

  function tabCount(html, year) {
    const matched = new RegExp('data-year="' + year + '"[^>]*>.*?'
      + '<span class="reading-year-count">(\\d+)本</span>').exec(html);
    return matched ? Number(matched[1]) : null;
  }

  function bodyRows(html) {
    const matched = /<tbody>([\s\S]*?)<\/tbody>/.exec(html);
    return matched ? (matched[1].match(/<tr>/g) || []).length : 0;
  }

  await check('C8 数量为 2 的年份渲染 2本 与对应 aria-label', async () => {
    const books = [
      { id: 1, title: '甲书', author: '甲', finishDate: '2026-01-05', doubanUrl: '', articles: [] },
      { id: 2, title: '乙书', author: '乙', finishDate: '2026-09-09', doubanUrl: '', articles: [] },
      { id: 3, title: '丙书', author: '丙', finishDate: '2025-03-03', doubanUrl: '', articles: [] }
    ];
    const html = (await makeReadingBrowser(books).create()).render();
    ok(html.includes('2026<span class="reading-year-count">2本</span>'), '缺 2026 的 2本 数量');
    ok(html.includes('aria-label="2026 年，共 2 本"'), '缺 2026 的 aria-label');
    ok(html.includes('2025<span class="reading-year-count">1本</span>'), '缺 2025 的 1本 数量');
    ok(html.includes('aria-label="2025 年，共 1 本"'), '缺 2025 的 aria-label');
  });

  await check('C9 多年份 tab 数字与对应年份表格行数一致', async () => {
    const books = [
      { id: 1, title: '26-甲', author: '甲', finishDate: '2026-01-01', doubanUrl: '', articles: [] },
      { id: 2, title: '26-乙', author: '乙', finishDate: '2026-07-07', doubanUrl: '', articles: [] },
      { id: 3, title: '25-甲', author: '丙', finishDate: '2025-02-02', doubanUrl: '', articles: [] },
      { id: 4, title: '24-甲', author: '丁', finishDate: '2024-03-03', doubanUrl: '', articles: [] },
      { id: 5, title: '24-乙', author: '戊', finishDate: '2024-12-12', doubanUrl: '', articles: [] }
    ];
    const browser = makeReadingBrowser(books);
    const view = await browser.create();
    view.mount();
    browser.ids.readingYears.dispatch('click', {
      target: { closest: () => ({ getAttribute: () => '2024' }) }
    });
    ['2026', '2025', '2024'].forEach((year) => {
      browser.ids.readingYears.dispatch('click', {
        target: { closest: () => ({ getAttribute: () => year }) }
      });
      const count = tabCount(browser.ids.readingYears.innerHTML, year);
      const rows = bodyRows(browser.ids.readingTableHost.innerHTML);
      ok(count !== null, year + ' 未渲染数量');
      eq(count, rows, year + ' tab 数量与表格行数不一致');
    });
    view.destroy();
  });

  await check('C10 同书名跨年份按册次分别计数不合并', async () => {
    const books = [
      { id: 1, title: '重读之书', author: '甲', finishDate: '2026-01-01', doubanUrl: '', articles: [] },
      { id: 2, title: '重读之书', author: '甲', finishDate: '2025-01-01', doubanUrl: '', articles: [] }
    ];
    const html = (await makeReadingBrowser(books).create()).render();
    eq(tabCount(html, '2026'), 1, '2026 应计 1 本');
    eq(tabCount(html, '2025'), 1, '2025 应计 1 本');
    ok(!html.includes('>2本</span>'), '同名两册不得合并为 2 本');
  });

  await check('C11 切换年份后各 tab 数量保持不变', async () => {
    const books = [
      { id: 1, title: '26-甲', author: '甲', finishDate: '2026-01-01', doubanUrl: '', articles: [] },
      { id: 2, title: '26-乙', author: '乙', finishDate: '2026-02-02', doubanUrl: '', articles: [] },
      { id: 3, title: '25-甲', author: '丙', finishDate: '2025-03-03', doubanUrl: '', articles: [] }
    ];
    const browser = makeReadingBrowser(books);
    const view = await browser.create();
    view.mount();
    browser.ids.readingYears.dispatch('click', {
      target: { closest: () => ({ getAttribute: () => '2025' }) }
    });
    const before = countTexts(browser.ids.readingYears.innerHTML);
    browser.ids.readingYears.dispatch('click', {
      target: { closest: () => ({ getAttribute: () => '2026' }) }
    });
    const after = countTexts(browser.ids.readingYears.innerHTML);
    eq(after, before, '切换年份不应改变 tab 数量');
    view.destroy();
  });

  await check('C12 无书籍或无合法年份时不渲染 tab 且不报错', async () => {
    const empty = await makeReadingBrowser([]).create();
    const emptyHtml = empty.render();
    ok(!emptyHtml.includes('class="reading-years"'), '空库不应渲染年份 tab');
    ok(emptyHtml.includes('还没有阅读记录'));
    const invalid = makeReadingBrowser([{
      id: 1, title: '无日期书', author: '甲', finishDate: '未知', doubanUrl: '', articles: []
    }]);
    const invalidView = await invalid.create();
    const invalidHtml = invalidView.render();
    ok(!invalidHtml.includes('class="reading-years"'), '无合法年份不应渲染 tab');
    invalidView.mount();
    eq(invalid.ids.readingYears.innerHTML, '', '无年份时不应写入 tab');
    invalidView.destroy();
  });

  await check('C13 year/label/count 文本均经 escapeHtml 处理', async () => {
    const calls = [];
    const books = [
      { id: 1, title: '<img src=x onerror=alert(1)>', author: '甲', finishDate: '2026-01-01', doubanUrl: '', articles: [] },
      { id: 2, title: '乙书', author: '乙', finishDate: '2026-02-02', doubanUrl: '', articles: [] }
    ];
    const html = (await makeReadingBrowser(books, null, calls).create()).render();
    ok(calls.includes('2026'), 'year 文本应经 escapeHtml');
    ok(calls.includes('2026 年，共 2 本'), 'aria-label 应经 escapeHtml');
    ok(calls.includes('2'), 'count 文本应经 escapeHtml');
    ok(html.includes('aria-label="2026 年，共 2 本"'));
    ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'), '恶意标题仍需转义');
    ok(!html.includes('<img src=x'));
  });

  section('D. 后台书本管理与文章搜索绑定');

  const manageData = {
    list: [{
      id: 5, title: '已存书', author: '甲', finishDate: '2022-03-04',
      doubanUrl: '', sortOrder: 0,
      articleIds: [11],
      articles: [{ id: 11, title: '第一篇相关文章', url: '/2024/01/01/a' }]
    }]
  };
  const apiCalls = [];
  const manageBrowser = makeManageBrowser(manageData, apiCalls);
  const manageView = await manageBrowser.create({ path: '/admin/books', query: {} });
  const manageHtml = manageView.render();

  await check('D1 后台表单字段与表格列齐全', () => {
    ['bookTitle', 'bookAuthor', 'bookFinishDate', 'bookDoubanUrl', 'bookArticleIds',
      'bookArticleQuery', 'bookArticleSearch', 'bookArticleResults', 'bookArticleSelected']
      .forEach((id) => ok(manageHtml.includes('id="' + id + '"'), '缺 ' + id));
    ok(manageHtml.includes('<th>书名</th><th>作者</th><th>结束阅读时间</th><th>豆瓣链接</th>'));
    ok(manageHtml.includes('data-edit-book="5"') && manageHtml.includes('data-del-book="5"'));
    ok(manageHtml.includes('target="_blank" rel="noopener noreferrer"'));
  });

  manageView.mount();

  await check('D2 输入关键词调用现成文章搜索接口', async () => {
    manageBrowser.element('#bookArticleQuery').value = '相关';
    manageBrowser.element('#bookArticleSearch').dispatch('click');
    await new Promise((resolve) => setImmediate(resolve));
    const call = apiCalls.filter((item) => item.url === '/api/admin/articles')[0];
    ok(call, '未调用搜索接口');
    eq(call.params.keyword, '相关');
    ok(manageBrowser.element('#bookArticleResults').innerHTML.includes('第一篇相关文章'));
  });

  await check('D3 点选多篇文章加入绑定列表并可移除', () => {
    manageBrowser.element('#bookArticleResults').dispatch('click', {
      target: { closest: () => ({ getAttribute: () => '11' }) }
    });
    manageBrowser.element('#bookArticleResults').dispatch('click', {
      target: { closest: () => ({ getAttribute: () => '12' }) }
    });
    eq(manageBrowser.element('#bookArticleIds').value, '[11,12]');
    ok(manageBrowser.element('#bookArticleSelected').innerHTML.includes('第一篇相关文章'));
    manageBrowser.element('#bookArticleSelected').dispatch('click', {
      target: { closest: () => ({ getAttribute: () => '11' }) }
    });
    eq(manageBrowser.element('#bookArticleIds').value, '[12]');
  });

  await check('D4 保存书本提交五个字段并走 POST/PUT', async () => {
    manageBrowser.element('#bookTitle').value = '新书';
    manageBrowser.element('#bookAuthor').value = '乙';
    manageBrowser.element('#bookFinishDate').value = '2025-06-07';
    manageBrowser.element('#bookDoubanUrl').value = 'https://book.douban.com/subject/2/';
    manageBrowser.element('#bookId').value = '';
    manageBrowser.element('#bookForm').dispatch('submit', { preventDefault() {} });
    await new Promise((resolve) => setImmediate(resolve));
    const call = apiCalls.filter((item) => item.method === 'POST' && item.url === '/api/admin/books')[0];
    ok(call, '未调用 POST');
    eq(call.body.title, '新书');
    eq(call.body.finishDate, '2025-06-07');
    eq(JSON.stringify(call.body.articleIds), '[12]');
    manageBrowser.element('#bookId').value = '5';
    manageBrowser.element('#bookForm').dispatch('submit', { preventDefault() {} });
    await new Promise((resolve) => setImmediate(resolve));
    ok(apiCalls.some((item) => item.method === 'PUT' && item.url === '/api/admin/books/5'));
  });

  await check('D5 编辑回填已绑定文章标题', () => {
    manageBrowser.element('[data-edit-book]').dispatch('click');
    eq(manageBrowser.element('#bookTitle').value, '已存书');
    ok(manageBrowser.element('#bookArticleSelected').innerHTML.includes('第一篇相关文章'));
    eq(manageBrowser.element('#bookArticleIds').value, '[11]');
  });

  await check('D6 删除走确认后 DELETE 接口', () => {
    manageBrowser.element('[data-del-book]').dispatch('click');
    ok(apiCalls.some((item) => item.method === 'DELETE' && item.url === '/api/admin/books/5'));
  });

  section('E. 路由 / 入口 / 样式接线');

  await check('E1 前台路由与专题卡片已注册', () => {
    const mainSource = read('assets/js/main.js');
    ok(mainSource.includes("import createReadingTopics from './views/readingTopics.js';"));
    ok(mainSource.includes("router.register('/topics/reading', createReadingTopics, 'site');"));
    const topicsSource = read('assets/js/views/topics.js');
    ok(topicsSource.includes('href="/topics/reading" data-link'));
    ok(topicsSource.includes('>阅读</b>'));
  });

  await check('E2 后台菜单与路由已注册', () => {
    const adminSource = read('assets/js/admin.js');
    ok(adminSource.includes("key: 'books'"));
    ok(adminSource.includes("href: '/admin/books'"));
    ok(adminSource.includes("register('/admin/books', guarded(createManage, 'books'), 'admin')"));
  });

  await check('E3 manage.js 六处接线齐全', () => {
    const source = read('assets/js/views/admin/manage.js');
    ok(source.includes("path.indexOf('/admin/books') === 0"));
    ok(source.includes("section === 'books') data = await loadBooks()"));
    ok(source.includes("books: '书籍管理'"));
    ok(source.includes("section === 'books') return booksHtml(data)"));
    ok(source.includes("section === 'books') bindBooks()"));
    ok(source.includes("api.get('/api/admin/books')"));
    ok(source.includes("api.get('/api/admin/articles', { keyword, page: 1, pageSize: 20 })"));
  });

  await check('E4 服务端公开路由挂载与 CRUD 五端点', () => {
    const indexSource = read('server/routes/index.js');
    ok(indexSource.includes("const books = require('./books');"));
    ok(indexSource.includes("router.use('/books', books);"));
    const booksRoute = read('server/routes/books.js');
    ok(booksRoute.includes("router.get('/'"));
    ok(booksRoute.includes("bookService.list()"));
    ok(!booksRoute.includes('auth'), '公开路由不应鉴权');
    const adminRoutes = read('server/routes/admin.js');
    ["router.get('/books'", "router.get('/books/:id'", "router.post('/books'",
      "router.put('/books/:id'", "router.delete('/books/:id'"]
      .forEach((part) => ok(adminRoutes.includes(part), '缺 ' + part));
  });

  await check('E5 前台表格样式存在且未复用后台类', () => {
    const css = read('assets/css/components.css');
    ['.reading-years', '.reading-year', '.reading-table', '.reading-table th',
      '.reading-table td', '.reading-article', '.reading-douban', '.reading-empty',
      'overflow-x: auto', 'max-width: 767px'].forEach((part) => {
      ok(css.includes(part), '缺样式 ' + part);
    });
  });

  await check('E6 菜单仍由 specialLinks 驱动、legacy 白名单未改', () => {
    const menuSource = read('assets/js/components/menu.js');
    ok(menuSource.includes('specialLinks'));
    const legacySource = read('server/middleware/legacy.js');
    ok(legacySource.includes("'/topics'"));
    ok(!legacySource.includes("'/topics/reading'"), '子路由由 /topics 前缀覆盖，无需改白名单');
  });

  await extendedChecks();

  console.log('\n=== 汇总 ===');
  console.log(`  PASS=${passed}  FAIL=${failed}`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exitCode = 1;
});
