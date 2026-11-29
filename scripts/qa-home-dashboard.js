'use strict';

/*
 * Independent QA verification for:
 *   A) home.js rewritten as a dashboard view
 *   B) project-wide comment removal with machine markers preserved
 *
 * Self-contained: no new dependencies, own lexical comment stripper, own stubs.
 * Usage: node scripts/qa-home-dashboard.js
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const cp = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let PASS = 0;
let FAIL = 0;
const failures = [];

function section(title) {
  console.log(`\n=== ${title} ===`);
}
function check(name, fn) {
  try {
    fn();
    PASS += 1;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    FAIL += 1;
    const msg = String(err && err.message || err);
    failures.push({ name, msg });
    console.log(`  [FAIL] ${name}`);
    console.log(`        ${msg.split('\n').join('\n        ')}`);
  }
}
function eq(actual, expected, msg) {
  assert.strictEqual(actual, expected,
    msg || `expected=${JSON.stringify(expected)} actual=${JSON.stringify(actual)}`);
}
function ok(value, msg) {
  assert.ok(value, msg || 'expected truthy');
}

/* =====================================================================
 * 1. Independent lexical comment stripper (JS + CSS)
 * ===================================================================== */

function stripJsComments(src) {
  const out = [];
  let i = 0;
  const len = src.length;
  const stack = [{ k: 'code', braces: 0, interp: false }];
  let prevSig = '';
  let wordBuf = '';
  const top = () => stack[stack.length - 1];

  function canStartRegex() {
    if (!prevSig) return true;
    if (/^[A-Za-z_$]/.test(prevSig)) {
      return ['return', 'throw', 'case', 'typeof', 'instanceof', 'in', 'of', 'new',
        'delete', 'void', 'yield', 'await', 'else', 'do', 'if', 'while', 'for']
        .indexOf(prevSig) !== -1;
    }
    return '([{,;=:!&|?+-*%~^<>'.indexOf(prevSig) !== -1;
  }
  function setValue() { prevSig = 'S'; wordBuf = ''; }

  while (i < len) {
    const f = top();
    const c = src[i];
    const c2 = src.substr(i, 2);

    if (f.k === 'lc') {
      if (c === '\n' || c === '\r') { stack.pop(); out.push(c); i += 1; }
      else i += 1;
      continue;
    }
    if (f.k === 'bc') {
      if (c2 === '*/') { stack.pop(); out.push(' '); i += 2; }
      else { if (c === '\n') out.push('\n'); i += 1; }
      continue;
    }
    if (f.k === 'str') {
      out.push(c);
      if (c === '\\') { if (i + 1 < len) out.push(src[i + 1]); i += 2; continue; }
      if (c === f.q) { stack.pop(); setValue(); }
      i += 1;
      continue;
    }
    if (f.k === 're') {
      out.push(c);
      if (c === '\\') { if (i + 1 < len) out.push(src[i + 1]); i += 2; continue; }
      if (c === '[') f.inClass = true;
      else if (c === ']') f.inClass = false;
      else if (c === '/' && !f.inClass) {
        stack.pop();
        i += 1;
        while (i < len && /[A-Za-z]/.test(src[i])) { out.push(src[i]); i += 1; }
        setValue();
        continue;
      }
      i += 1;
      continue;
    }
    if (f.k === 'tmpl') {
      if (c === '\\') { out.push(c); if (i + 1 < len) out.push(src[i + 1]); i += 2; continue; }
      if (c === '`') { stack.pop(); out.push(c); setValue(); i += 1; continue; }
      if (c2 === '${') {
        out.push(c2);
        stack.push({ k: 'code', braces: 0, interp: true });
        prevSig = ''; wordBuf = '';
        i += 2;
        continue;
      }
      out.push(c);
      i += 1;
      continue;
    }

    /* code mode */
    if (c2 === '//') { stack.push({ k: 'lc' }); out.push(' '); i += 2; continue; }
    if (c2 === '/*') { stack.push({ k: 'bc' }); out.push(' '); i += 2; continue; }
    if (c === "'" || c === '"') {
      stack.push({ k: 'str', q: c }); out.push(c); i += 1; continue;
    }
    if (c === '`') { stack.push({ k: 'tmpl' }); out.push(c); i += 1; continue; }
    if (c === '/') {
      if (canStartRegex()) {
        stack.push({ k: 're', inClass: false }); out.push(c); i += 1; continue;
      }
      out.push(c); prevSig = '/'; wordBuf = ''; i += 1; continue;
    }
    if (c === '{') {
      f.braces += 1; out.push(c); prevSig = '{'; wordBuf = ''; i += 1; continue;
    }
    if (c === '}') {
      out.push(c);
      if (f.interp && f.braces === 0) { stack.pop(); setValue(); }
      else { if (f.braces > 0) f.braces -= 1; prevSig = '}'; wordBuf = ''; }
      i += 1;
      continue;
    }
    out.push(c);
    if (!/\s/.test(c)) {
      if (/[A-Za-z0-9_$]/.test(c)) { wordBuf += c; prevSig = wordBuf; }
      else { wordBuf = ''; prevSig = c; }
    }
    i += 1;
  }
  return out.join('');
}

function stripCssComments(src) {
  const out = [];
  let i = 0;
  let quote = null;
  const len = src.length;
  while (i < len) {
    const c = src[i];
    const c2 = src.substr(i, 2);
    if (quote) {
      out.push(c);
      if (c === '\\' && i + 1 < len) { out.push(src[i + 1]); i += 2; continue; }
      if (c === quote) quote = null;
      i += 1;
      continue;
    }
    if (c === "'" || c === '"') { quote = c; out.push(c); i += 1; continue; }
    if (c2 === '/*') {
      out.push(' ');
      i += 2;
      while (i < len && src.substr(i, 2) !== '*/') {
        if (src[i] === '\n') out.push('\n');
        i += 1;
      }
      if (i < len) { out.push(' '); i += 2; }
      continue;
    }
    out.push(c);
    i += 1;
  }
  return out.join('');
}

const norm = (s) => String(s).replace(/\s+/g, ' ').trim();

/* ---------- 1a. Negative self-tests of the stripper ---------- */
section('1) 独立词法剥离器负向自测（http://、字符串//、正则//、模板${}、字符类[/]）');

const SAMPLE = [
  "const url = 'http://example.com/a//b';",
  'const re = /\\/\\/.*/;',
  'const cl = /[/]/;',
  'const t = `text http://x ${/*inner*/ 1 + 2} end`;',
  'const d = 8 / 2; // trailing comment',
  '/* block http:// comment */',
  'const s2 = "https://a.b//c";',
  'const r2 = /a\\/\\/b/g;',
  'globalThis.__cap = { url, re: String(re), cl: String(cl), t, d, s2, r2: String(r2) };'
].join('\n');

check('剥离器自测：能正确剥离/保留各类 // 与 /* */ 且执行结果不变', () => {
  const stripped = stripJsComments(SAMPLE);
  ok(stripped.indexOf('http://example.com/a//b') !== -1, '字符串内 http:// 被破坏');
  ok(stripped.indexOf('/\\/\\/.*/') !== -1, '正则内 // 被破坏');
  ok(stripped.indexOf('/[/]/') !== -1, '字符类 [/] 被破坏');
  ok(/`text http:\/\/x \$\{\s*1 \+ 2\} end`/.test(stripped), '模板字符串/插值异常');
  ok(stripped.indexOf('8 / 2') !== -1, '除法 / 被误判');
  ok(stripped.indexOf('trailing comment') === -1, '行注释残留');
  ok(stripped.indexOf('block http:// comment') === -1, '块注释残留');
  const ctx = { globalThis: null };
  ctx.globalThis = ctx;
  vm.runInNewContext(stripped, ctx);
  eq(ctx.__cap.url, 'http://example.com/a//b');
  eq(ctx.__cap.re, '/\\/\\/.*/');
  eq(ctx.__cap.cl, '/[/]/');
  eq(ctx.__cap.t, 'text http://x 3 end');
  eq(ctx.__cap.d, 4);
  eq(ctx.__cap.s2, 'https://a.b//c');
  eq(ctx.__cap.r2, '/a\\/\\/b/g');
});

check('CSS 剥离器自测：content 字符串内 /* */ 保留、真注释移除', () => {
  const css = ".a::after{content:'/* not */';} /* real comment */ .b{color:red}";
  const s = stripCssComments(css);
  ok(s.indexOf("'/* not */'") !== -1, '字符串内 /* */ 被破坏');
  ok(s.indexOf('real comment') === -1, 'CSS 注释残留');
  ok(s.indexOf('.b{color:red}') !== -1, 'CSS 规则被破坏');
});

/* =====================================================================
 * 2. Machine markers preserved
 * ===================================================================== */
section('2) 机器标记保留（PURE-START/END ×4 视图、manage.js 分区标记）');

const PURE_FILES = ['categories.js', 'notice.js', 'recent.js', 'topics.js'];
PURE_FILES.forEach((name) => {
  check(`${name} 的 PURE-START / PURE-END 各 1 行原样`, () => {
    const src = read(`assets/js/views/${name}`);
    const lines = src.split(/\r?\n/).filter((l) => l.indexOf('PURE-') !== -1);
    eq(lines.length, 2, 'PURE 标记行数不是 2');
    ok(/^\/\* ===== PURE-START ===== \*\/$/.test(lines[0].trim()), `START 标记异常: ${lines[0]}`);
    ok(/^\/\* ===== PURE-END ===== \*\/$/.test(lines[1].trim()), `END 标记异常: ${lines[1]}`);
  });
});

check('manage.js 的「说说 / 评论」分区标记原样', () => {
  const src = read('assets/js/views/admin/manage.js');
  [
    '/* ------------------------------ 说说 ------------------------------ */',
    '/* ------------------------------ 评论 ------------------------------ */'
  ].forEach((m) => ok(src.indexOf(m) !== -1, `缺少分区标记: ${m}`));
});

/* =====================================================================
 * 3. Comment residue scan across in-scope source files
 * ===================================================================== */
section('3) 注释残留扫描（自有 JS/CSS，剥离器 + 分类白名单）');

function listSourceFiles() {
  const out = [];
  function walk(dir) {
    fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).forEach((e) => {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(rel);
      else if (/\.(js|css)$/.test(e.name)) out.push(rel);
    });
  }
  ['assets/js', 'assets/css', 'server', 'scripts'].forEach(walk);
  ['server.js', 'ecosystem.config.js'].forEach((f) => {
    if (fs.existsSync(path.join(ROOT, f))) out.push(f);
  });
  // cursors.css 已纳入普通 CSS 检查：要求注释清空且剥离后逻辑零改动
  return out.filter((f) => f !== 'scripts/qa-home-dashboard.js'); // QA 自身脚本不属于工程师交付范围
}

const MACHINE_MARKERS = [
  '/* ===== PURE-START ===== */', '/* ===== PURE-END ===== */',
  '/* ------------------------------ 说说 ------------------------------ */',
  '/* ------------------------------ 评论 ------------------------------ */'
];

check('在范围内的 JS/CSS 无解释性块注释残留（机器标记除外）', () => {
  const bad = [];
  listSourceFiles().forEach((rel) => {
    const src = read(rel);
    const stripped = /\.css$/.test(rel) ? stripCssComments(src) : stripJsComments(src);
    // 若剥离出的块注释内容不是机器标记，即视为残留
    const re = /\/\*([\s\S]*?)\*\//g;
    let m;
    while ((m = re.exec(src)) !== null) {
      const token = `/*${m[1]}*/`;
      if (MACHINE_MARKERS.indexOf(token.trim()) !== -1) continue;
      // 检查它是否位于字符串内（剥离器保留下来的就是字符串内容）
      if (stripped.indexOf(token) !== -1) continue;
      bad.push(`${rel}: ${JSON.stringify(m[1].slice(0, 60))}`);
    }
  });
  eq(bad.length, 0, `发现解释性块注释残留:\n${bad.join('\n')}`);
});

check('在范围内的 JS 无解释性行注释残留（URL/正则/字符串除外）', () => {
  const bad = [];
  listSourceFiles().filter((f) => /\.js$/.test(f)).forEach((rel) => {
    const src = read(rel);
    src.split(/\r?\n/).forEach((line, idx) => {
      const p = line.indexOf('//');
      if (p === -1) return;
      const trimmed = line.trim();
      if (trimmed.indexOf('//') === 0) bad.push(`${rel}:${idx + 1}: ${trimmed}`);
    });
  });
  eq(bad.length, 0, `发现疑似整行行注释残留:\n${bad.join('\n')}`);
});

check('http(s):// 字面量完整（逐条断言已知 URL 未被误删）', () => {
  const EXPECT = {
    'assets/js/components/siteIdentity.js': ['https://github.com/'],
    'assets/js/views/admin/manage.js': ['https://github.com/', 'https://beian.mps.gov.cn/', 'https://beian.miit.gov.cn/'],
    'assets/js/views/links.js': ['https://ztgdblog.icu', 'https://ztgdblog.icu/medias/logo.png', 'https://ztgdblog.icu/feed/'],
    'server/routes/site.js': ['https://github.com/', 'https://beian.mps.gov.cn/', 'https://beian.miit.gov.cn/', 'http://localhost:3000'],
    'server/config.js': ['http://localhost:3000'],
    'server.js': ['http://0.0.0.0:'],
    'assets/js/views/admin/login.js': ["indexOf('//')"]
  };
  Object.keys(EXPECT).forEach((rel) => {
    const src = read(rel);
    EXPECT[rel].forEach((needle) => ok(src.indexOf(needle) !== -1, `${rel} 中 ${needle} 缺失/断裂`));
  });
});

/* =====================================================================
 * 4. Dashboard functional tests (load real home.js in vm with stubs)
 * ===================================================================== */
section('4) 仪表盘功能正确性（真实 home.js 源码 + vm + stub）');

function loadHome(stubs) {
  let src = read('assets/js/views/home.js');
  src = src.replace(/^import .*;$/gm, '');
  src = src.replace('export default function createHome', 'function createHome');
  const escapeHtml = (v) => String(v === null || v === undefined ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const formatDotDate = (iso) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    return m ? `${m[1]}.${m[2]}.${m[3]}` : '';
  };
  const ctx = {
    api: stubs.api,
    store: stubs.store,
    escapeHtml,
    formatDotDate,
    MotionKit: stubs.MotionKit || { observeList: () => () => {} },
    document: stubs.document || { getElementById: () => null },
    console,
    Promise, Number, Object, Array, String, Math, JSON, Map, Set
  };
  ctx.__createHome = null;
  vm.createContext(ctx);
  vm.runInContext(`${src}\n;__createHome = createHome;`, ctx, { filename: 'home.js' });
  return ctx.__createHome;
}

function makeApi(overrides) {
  const calls = [];
  const def = {
    '/api/site/config': { site: { introZh: '测试简介' }, categories: [{ id: 1 }, { id: 2 }, { id: 3 }], tags: [{ id: 1 }, { id: 2 }] },
    '/api/articles': { total: 42, list: Array.from({ length: 6 }, (_, i) => ({
      id: i + 1, title: `文章${i + 1}`, publishedAt: `2026-0${i % 9 + 1}-01`,
      viewCount: i + 3, commentCount: i, url: `/articles/${i + 1}`
    })) },
    '/api/notes/stats': [{ count: 10 }, { count: 7 }],
    '/api/archive/years': [{ year: 2026, count: 12 }, { year: 2025, count: 8 }]
  };
  const data = Object.assign({}, def, overrides || {});
  return {
    calls,
    get(url, query) {
      calls.push({ url, query });
      if (Object.prototype.hasOwnProperty.call(data, url)) {
        const v = data[url];
        return v && typeof v.then === 'function' ? v : Promise.resolve(v);
      }
      return Promise.reject(new Error(`unexpected ${url}`));
    }
  };
}
const emptyStore = { getState: () => null };

async function renderWith(stubs) {
  const createHome = loadHome(stubs);
  return createHome().render();
}

(async () => {
  await checkAsync('仪表盘 happy path：4 卡 / 5 条最近文章 / 归档年份 / 4 快捷入口 / 数值正确', async () => {
    const api = makeApi();
    const html = await renderWith({ api, store: emptyStore });
    ok(html.indexOf('home-view dash-view') !== -1, '根容器类名不对');
    eq((html.match(/class="dash-stat"/g) || []).length, 4, '数据卡数量不对');
    ok(html.indexOf('>42<') !== -1, '文章总数不是 42');
    ok(html.indexOf('>17<') !== -1, '说说数不是 17（10+7）');
    ok(html.indexOf('>3<') !== -1, '分类数不是 3');
    ok(html.indexOf('>2<') !== -1, '标签数不是 2');
    eq((html.match(/class="dash-recent__item"/g) || []).length, 5, '最近文章不是 5 条（应截断到 5）');
    ok(html.indexOf('文章1') !== -1 && html.indexOf('文章5') !== -1, '最近文章标题缺失');
    ok(html.indexOf('文章6') === -1, '第 6 篇文章不应渲染');
    eq((html.match(/class="dash-archive__year"/g) || []).length, 2, '归档年份数量不对');
    ok(html.indexOf('>2026<') !== -1 && html.indexOf('>2025<') !== -1, '年份缺失');
    eq((html.match(/class="dash-shortcut"/g) || []).length, 4, '快捷入口不是 4 个');
    ['/articles', '/notes', '/archive', '/about'].forEach((h) => {
      ok(html.indexOf(`href="${h}" data-link`) !== -1, `快捷入口缺少 ${h} data-link`);
    });
    ok(html.indexOf('测试简介') !== -1, '站点简介（introZh）未渲染');
    const articlesCall = api.calls.find((c) => c.url === '/api/articles');
    eq(articlesCall.query.page, 1);
    eq(articlesCall.query.pageSize, 5);
  });

  await checkAsync('单接口 reject：对应区块降级为「—」/空态，其余区块正常', async () => {
    const api = makeApi({ '/api/articles': Promise.reject(new Error('boom')) });
    const html = await renderWith({ api, store: emptyStore });
    ok(html.indexOf('home-view dash-view') !== -1, '整页崩溃');
    eq((html.match(/class="dash-stat"/g) || []).length, 4, '数据卡数量不对');
    eq((html.match(/>—<\/strong>/g) || []).length, 1, '应有 1 个「—」（文章数；最近文章为空态文案）');
    ok(html.indexOf('暂时没有最近文章') !== -1, '最近文章空态缺失');
    ok(html.indexOf('>17<') !== -1, '说说数应不受影响');
    eq((html.match(/class="dash-archive__year"/g) || []).length, 2, '归档应不受影响');
  });

  await checkAsync('全部接口 reject：整页仍渲染，4 卡为「—」，双空态', async () => {
    const api = makeApi({
      '/api/site/config': Promise.reject(new Error('x')),
      '/api/articles': Promise.reject(new Error('x')),
      '/api/notes/stats': Promise.reject(new Error('x')),
      '/api/archive/years': Promise.reject(new Error('x'))
    });
    const html = await renderWith({ api, store: emptyStore });
    ok(html.indexOf('home-view dash-view') !== -1, '整页崩溃');
    eq((html.match(/>—<\/strong>/g) || []).length, 4, '4 卡应全部为「—」');
    ok(html.indexOf('暂时没有最近文章') !== -1, '最近文章空态缺失');
    ok(html.indexOf('暂无归档') !== -1, '归档空态缺失');
    eq((html.match(/class="dash-shortcut"/g) || []).length, 4, '快捷入口应始终渲染');
  });

  await checkAsync('config 优先复用 store.getState()，未命中才请求 /api/site/config', async () => {
    const api = makeApi();
    const cached = {
      site: { introZh: '缓存简介' },
      categories: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }],
      tags: [{ id: 1 }]
    };
    const html = await renderWith({ api, store: { getState: () => cached } });
    ok(html.indexOf('缓存简介') !== -1, '未使用 store 缓存的简介');
    ok(html.indexOf('>4<') !== -1 && html.indexOf('>1<') !== -1, '分类/标签数未取 store');
    eq(api.calls.filter((c) => c.url === '/api/site/config').length, 0, '不应重复请求 config');
  });

  await checkAsync('XSS 转义：文章标题中的 <script> 被转义', async () => {
    const api = makeApi({
      '/api/articles': {
        total: 1,
        list: [{ title: '<script>alert(1)</script>', publishedAt: '2026-01-01', url: '/articles/1' }]
      }
    });
    const html = await renderWith({ api, store: emptyStore });
    ok(html.indexOf('<script>') === -1, '存在未转义的 <script>');
    ok(html.indexOf('&lt;script&gt;') !== -1, '未见转义后的标题');
  });

  await checkAsync('说说 stats 求和：非法/负值 count 被安全处理', async () => {
    const api = makeApi({ '/api/notes/stats': [{ count: '9' }, { count: -1 }, { count: 'abc' }, { count: 3 }] });
    const html = await renderWith({ api, store: emptyStore });
    ok(html.indexOf('>12<') !== -1, '说说数应为 9+3=12（忽略负值/非法值）');
  });

  await checkAsync('mount/destroy：observeList 调用与清理函数执行', async () => {
    let observed = null; let stopped = false;
    let host = null;
    const ctx = { document: { getElementById: (id) => (id === 'dashRecent' ? host : null) } };
    host = { querySelectorAll: () => ([{},{},{},{},{}]) };
    const createHome = loadHome({
      api: makeApi(), store: emptyStore,
      MotionKit: { observeList: (nodes, opt) => { observed = { nodes, opt }; return () => { stopped = true; }; } },
      document: ctx.document
    });
    const view = createHome();
    await view.render();
    view.mount();
    ok(observed && observed.nodes.length === 5, 'observeList 未收到 5 个节点');
    eq(observed.opt.batch, 5); eq(observed.opt.step, 70);
    view.destroy();
    ok(stopped, 'destroy 未执行清理函数');
    view.mount();
    eq(stopped, true, 'destroy 后 mount 应直接返回');
  });

  check('data-link 目标与 main.js 注册的路由一致', () => {
    const main = read('assets/js/main.js');
    ['/articles', '/notes', '/archive', '/about'].forEach((r) => {
      ok(main.indexOf(`router.register('${r}',`) !== -1, `main.js 未注册路由 ${r}`);
    });
    const home = read('assets/js/views/home.js');
    ['/articles', '/notes', '/archive', '/about'].forEach((r) => {
      ok(home.indexOf(`shortcutHtml('${r}',`) !== -1, `home.js 缺少快捷入口定义 ${r}`);
    });
  });

  check('articles.js / main.js 路由注册逻辑相对 HEAD 零改动（仅注释空白）', () => {
    ['assets/js/views/articles.js', 'assets/js/main.js'].forEach((rel) => {
      const head = cp.execFileSync('git', ['show', `HEAD:${rel}`], { cwd: ROOT, encoding: 'utf8' });
      const cur = read(rel);
      eq(norm(stripJsComments(head)), norm(stripJsComments(cur)), `${rel} 逻辑发生变化`);
    });
  });

  /* =====================================================================
   * 5. Normalized git comparison: which files changed only comments?
   * ===================================================================== */
  section('5) 归一化对比 HEAD：仅注释变化 vs 功能性变化');

  const tracked = cp.execFileSync('git', ['diff', '--name-only', 'HEAD'], { cwd: ROOT, encoding: 'utf8' })
    .split(/\r?\n/).filter((f) => /\.(js|css)$/.test(f));
  const pure = [];
  const changed = [];
  tracked.forEach((rel) => {
    let head;
    try { head = cp.execFileSync('git', ['show', `HEAD:${rel}`], { cwd: ROOT, encoding: 'utf8' }); }
    catch (e) { return; }
    const cur = read(rel);
    const strip = /\.css$/.test(rel) ? stripCssComments : stripJsComments;
    if (norm(strip(head)) === norm(strip(cur))) pure.push(rel);
    else changed.push(rel);
  });
  console.log(`  仅注释/空白变化文件数 = ${pure.length}`);
  console.log(`  含功能性变化文件数 = ${changed.length}`);
  console.log(`  功能性变化文件: ${changed.join(', ')}`);

  check('所有相对 HEAD 的 JS/CSS 变化都可归类（无剥离器异常/无未解释差异）', () => {
    // 本轮之前的既有功能改动（上一轮邮件功能/布局/本轮仪表盘）白名单
    const known = [
      'assets/js/components/comments.js', 'assets/js/views/admin/manage.js',
      'assets/js/views/admin/editor.js', 'assets/js/views/home.js',
      'assets/css/tokens.css', 'assets/css/base.css', 'assets/css/components.css', 'assets/css/layout.css',
      'server.js',
      'server/routes/admin.js', 'server/routes/site.js', 'server/routes/comments.js',
      'server/services/commentService.js'
    ];
    const unknown = changed.filter((f) => known.indexOf(f) === -1);
    eq(unknown.length, 0, `存在未解释的功能性变化文件: ${unknown.join(', ')}`);
  });

  check('剥离后的 HEAD 版本全部语法有效（证明剥离器不破坏真实注释代码）', () => {
    const bad = [];
    pure.concat(changed).forEach((rel) => {
      if (!/\.js$/.test(rel)) return;
      let head;
      try { head = cp.execFileSync('git', ['show', `HEAD:${rel}`], { cwd: ROOT, encoding: 'utf8' }); }
      catch (e) { return; }
      const stripped = stripJsComments(head);
      try {
        cp.execFileSync(process.execPath, ['--input-type=module', '--check'],
          { input: stripped, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
      } catch (e) { bad.push(`${rel}: ${String(e.stderr || e.message).slice(0, 200)}`); }
    });
    eq(bad.length, 0, `剥离后语法损坏:\n${bad.join('\n')}`);
  });

  check('CSS 花括号配平（全部 CSS 文件）', () => {
    const bad = [];
    listSourceFiles().filter((f) => /\.css$/.test(f)).forEach((rel) => {
      const src = read(rel);
      const stripped = stripCssComments(src);
      let depth = 0;
      for (const ch of stripped) {
        if (ch === '{') depth += 1;
        else if (ch === '}') depth -= 1;
        if (depth < 0) break;
      }
      if (depth !== 0) bad.push(`${rel}: depth=${depth}`);
    });
    eq(bad.length, 0, `花括号不配平:\n${bad.join('\n')}`);
  });

  check('cursors.css：注释清空 + 剥离后逻辑零改动（对比 HEAD 基线）', () => {
    const cur = read('assets/css/cursors.css');
    ok(cur.indexOf('/*') === -1 && cur.indexOf('*/') === -1 && cur.indexOf('//') === -1,
      'cursors.css 仍有注释残留');
    const head = cp.execFileSync('git', ['show', 'HEAD:assets/css/cursors.css'],
      { cwd: ROOT, encoding: 'utf8' });
    eq(norm(stripCssComments(head)), norm(stripCssComments(cur)),
      'cursors.css 剥离注释后逻辑发生变化');
    // 14 条 cursor 规则（热点坐标 + 兜底关键字）逐条仍在
    const RULES = [
      ['sophie2_default.png', '0 0', 'auto'],
      ['sophie2_link.png', '0 0', 'pointer'],
      ['sophie2_forbid.png', '15 16', 'not-allowed'],
      ['sophie2_text.png', '5 16', 'text'],
      ['sophie2_wait.png', '15 15', 'wait'],
      ['sophie2_move.png', '15 16', 'move'],
      ['sophie2_x.png', '15 22', 'ew-resize'],
      ['sophie2_y.png', '15 22', 'ns-resize'],
      ['sophie2_plus.png', '15 22', 'ew-resize'],
      ['sophie2_minus.png', '15 22', 'nwse-resize'],
      ['sophie2_cross.png', '15 16', 'crosshair'],
      ['sophie2_help.png', '0 0', 'help'],
      ['sophie2_background.png', '0 0', 'progress']
    ];
    eq((cur.match(/cursor:\s*url\(/g) || []).length, 14, 'cursor 规则数不是 14');
    RULES.forEach(([png, hot, fallback]) => {
      ok(cur.indexOf(png) !== -1, `缺少光标图片 ${png}`);
      ok(cur.indexOf(`${hot}, ${fallback}`) !== -1, `${png} 热点/兜底不符: ${hot}, ${fallback}`);
    });
  });

  check('受保护范围（sql / assets/cursors 资源 / .env.example）零改动', () => {
    const out = cp.execFileSync('git', ['status', '--short', '--',
      'sql', 'assets/cursors', '.env.example'], { cwd: ROOT, encoding: 'utf8' });
    eq(out.trim(), '', `受保护文件发生变化:\n${out}`);
  });

  console.log(`\n================ SUMMARY ================`);
  console.log(`PASS=${PASS} FAIL=${FAIL}`);
  if (failures.length) {
    console.log('\nFailures:');
    failures.forEach((f) => console.log(` - ${f.name}: ${f.msg}`));
  }
  process.exitCode = FAIL ? 1 : 0;
})();

async function checkAsync(name, fn) {
  try { await fn(); PASS += 1; console.log(`  [PASS] ${name}`); }
  catch (err) {
    FAIL += 1;
    const msg = String(err && err.message || err);
    failures.push({ name, msg });
    console.log(`  [FAIL] ${name}`);
    console.log(`        ${msg.split('\n').join('\n        ')}`);
  }
}
