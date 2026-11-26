'use strict';

/**
 * Node 16.9 交付验收门。
 *
 *  1) 静态扫描服务端代码里的 Node 18+ API
 *  2) 全量语法检查（双模式：服务端 CJS 用 --check，前端 ESM 用 --input-type=module --check）
 *  3) 依赖树 engines.node 检查：按 16.9.0 做完整版本比较，任何下限高于它的依赖一律 FAIL
 *     —— 生产基线就是 16.9.0，不留例外；历史 lru-cache@8 的 WARN 口子已随 mysql2 3.11.5 关闭
 *  4) 打印 process.version 并（在 --full/--strict-node 下）断言 16.9.x
 *  5) 用真实账号连 MySQL 8.4.4，验证 caching_sha2_password 认证
 *  6) 冒烟请求 /api/health
 *  7) 检查分阶段交付的静态资源清单
 *  8) 后台鉴权探针（未登录必须 401）
 *
 * 默认模式在本机 Node 22 / 无 DB 环境下只对"能静态验证的部分"判定成败，
 * 环境相关项标 [SKIP] 而不失败；CI 或交付机上用 `node scripts/verify-node16.js --full`
 * 让全部项变成硬断言。这样开发期随时能跑，交付期不会放水。
 *
 * 第 2 项为什么要双模式：前端 assets/js 是 ESM，用 `node --check` 校验会因为
 * import/export 直接报 SyntaxError（假阴性），只能靠 --input-type=module 走模块解析。
 * 这个盲区曾漏掉 editor.js 里一个未闭合的字符串字面量，务必保留。
 *
 * 注意：本文件是 CJS，绝不能使用顶层 await —— 所有异步逻辑包在 async IIFE 里。
 */

const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const FULL = process.argv.indexOf('--full') >= 0;
const STRICT_NODE = FULL || process.argv.indexOf('--strict-node') >= 0;
const SKIP_DB = process.argv.indexOf('--skip-db') >= 0 || process.env.SKIP_DB_CHECK === '1';
const SKIP_HEALTH = process.argv.indexOf('--skip-health') >= 0 || process.env.SKIP_HEALTH_CHECK === '1';

/** 交付目标版本。依赖的 engines.node 必须真的允许它，而不是"主版本不是 18 就行" */
const TARGET = [16, 9, 0];
const TARGET_TEXT = '16.9.0';

let passed = 0;
let warned = 0;
let failed = 0;

function ok(message) { passed += 1; console.log(`  [PASS] ${message}`); }
function skip(message) { warned += 1; console.log(`  [SKIP] ${message}`); }
function bad(message) { failed += 1; console.error(`  [FAIL] ${message}`); }
function info(message) { console.log(`  [INFO] ${message}`); }
function section(title) { console.log(`\n=== ${title} ===`); }

/** 禁用 API 表。用字符串拼正则，避免本文件的模式定义被自己的扫描命中 */
const BANNED_PATTERNS = [
  { name: '全局 fetch 调用', build: () => new RegExp('(^|[^\\w.$])fetch\\s*\\(', 'g'), hint: '服务端改用 https.get' },
  { name: '全局 FormData', build: () => new RegExp('(^|[^\\w.$])new\\s+FormData\\s*\\(', 'g'), hint: '只读本地上传文件' },
  { name: '全局 Headers', build: () => new RegExp('(^|[^\\w.$])new\\s+Headers\\s*\\(', 'g'), hint: '不需要出站 HTTP' },
  { name: 'structuredClone', build: () => new RegExp('\\bstructuredClone\\s*\\(', 'g'), hint: '用 JSON 序列化深拷贝' },
  { name: 'AbortSignal.timeout', build: () => new RegExp('\\bAbortSignal\\s*\\.\\s*timeout\\s*\\(', 'g'), hint: 'AbortController + setTimeout' },
  { name: 'crypto.randomUUID', build: () => new RegExp('\\brandomUUID\\s*\\(', 'g'), hint: 'randomBytes(16).toString("hex")' },
  { name: 'Array.prototype.at', build: () => new RegExp('\\.at\\s*\\(\\s*-?\\d+\\s*\\)', 'g'), hint: 'arr[arr.length - 1]' },
  { name: 'Object.hasOwn', build: () => new RegExp('\\bObject\\s*\\.\\s*hasOwn\\s*\\(', 'g'), hint: 'Object.prototype.hasOwnProperty.call' },
  // 这里刻意拆成两段拼接：否则规则名与正则字面量会被自己的扫描规则命中
  { name: 'node test 模块', build: () => new RegExp('node' + ':' + 'test', 'g'), hint: 'QA 用 assert + 自建脚本' },
  { name: 'Array.prototype.findLast', build: () => new RegExp('\\.(?:findLast|findLastIndex)\\s*\\(', 'g'), hint: 'reverse().find() 或手写循环' }
];

/** 只扫描服务端代码；前端 assets/js 运行在浏览器里，与 Node 版本无关 */
function collectServerFiles(dir, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    return out;
  }
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectServerFiles(full, out);
    } else if (entry.isFile() && /\.js$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function scanSource() {
  section('1) Node 18+ API 静态扫描');
  const targets = [path.join(ROOT, 'server.js')];
  collectServerFiles(path.join(ROOT, 'server'), targets);
  collectServerFiles(path.join(ROOT, 'scripts'), targets);

  let issues = 0;
  let scanned = 0;
  for (const file of targets) {
    let text;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch (err) {
      continue;
    }
    scanned += 1;
    const lines = text.split(/\r?\n/);
    for (const rule of BANNED_PATTERNS) {
      for (let i = 0; i < lines.length; i += 1) {
        // 跳过纯注释行：中文说明里出现这些词是正常的，不能误报
        const trimmed = lines[i].trim();
        if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) continue;
        rule.build().lastIndex = 0;
        if (rule.build().test(lines[i])) {
          bad(`${path.relative(ROOT, file)}:${i + 1} 使用了 ${rule.name}（${rule.hint}）`);
          issues += 1;
        }
      }
    }
    // CJS 顶层 await：行首直接 await（缩进的 await 在 async 函数里是合法的）
    for (let i = 0; i < lines.length; i += 1) {
      if (/^await\s/.test(lines[i])) {
        bad(`${path.relative(ROOT, file)}:${i + 1} 出现 CJS 顶层 await`);
        issues += 1;
      }
    }
  }
  if (issues === 0) ok(`扫描 ${scanned} 个服务端 JS 文件，未发现禁用 API`);
  return issues === 0;
}

/** 收集 node_modules 下所有包（含作用域包的子目录） */
function collectPackages(dir, out, depth) {
  if (depth > 4) return out;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    return out;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === '.bin') continue;
    const full = path.join(dir, entry.name);
    if (entry.name.charAt(0) === '@') {
      collectPackages(full, out, depth + 1);
      continue;
    }
    const pkgFile = path.join(full, 'package.json');
    if (fs.existsSync(pkgFile)) {
      try {
        const json = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
        out.push({
          name: json.name || entry.name,
          version: json.version || '?',
          engine: json.engines && json.engines.node
        });
      } catch (err) {
        // 坏掉的 package.json 不算 18+ 依赖，跳过
      }
      collectPackages(path.join(full, 'node_modules'), out, depth + 1);
    }
  }
  return out;
}

/* ---------------------- engines.node 区间解析与比较 ---------------------- */

/**
 * 把 engines.node 表达式压成一个"最低可接受版本" {major, minor, patch}。
 *
 * 为什么不能只看主版本：'>=16.14' 只取主版本会得到 16，于是">=18 才算不合格"这条判断
 * 永远不会命中 —— 这正是"脚本 PASS 但真实 npm ci FAIL"的根因（lru-cache@8 要求 >=16.14）。
 *
 * 语义：
 *  - 只取下限；'<17' / '<=16' 这类纯上界 token 跳过（上界不构成最低要求）
 *  - 同一分支内多个下限取**最大值**（`>=16.14 >=16.20` 的真实门槛是 16.20）
 *  - '||' 多分支取**最小值**（满足任意一支即可安装，最宽松那支才代表真实门槛）
 *  - 解析不出任何下限（'*'、'lts/*'）返回 null，视为不构成限制
 */
function minVersion(engine) {
  if (!engine || typeof engine !== 'string') return null;

  const toTriple = (match) => {
    const num = (part) => (part === undefined || /[xX*]/.test(part) ? 0 : Number.parseInt(part, 10));
    return { major: Number.parseInt(match[1], 10), minor: num(match[2]), patch: num(match[3]) };
  };

  let lowest = null;
  for (const group of engine.split('||')) {
    // '>= 16.14' 操作符与版本之间有空格，先归一化再按空白切分
    const tokens = group.trim().replace(/(>=|<=|>|<|=|\^|~)\s+/g, '$1').split(/\s+/).filter(Boolean);
    let groupMin = null;
    for (const token of tokens) {
      if (token.charAt(0) === '<') continue;
      const match = token.match(/(\d+)(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?/);
      if (!match) continue;
      const candidate = toTriple(match);
      if (!groupMin || cmpVersion(candidate, groupMin) > 0) groupMin = candidate;
    }
    if (groupMin && (!lowest || cmpVersion(groupMin, lowest) < 0)) lowest = groupMin;
  }
  return lowest;
}

/** 逐级比较 major -> minor -> patch；a<b 返回 -1，相等 0，a>b 返回 1 */
function cmpVersion(a, b) {
  const keys = ['major', 'minor', 'patch'];
  for (const key of keys) {
    const av = (a && a[key]) || 0;
    const bv = (b && b[key]) || 0;
    if (av < bv) return -1;
    if (av > bv) return 1;
  }
  return 0;
}

const TARGET_VERSION = { major: TARGET[0], minor: TARGET[1], patch: TARGET[2] };

function scanDependencies() {
  section(`3) 依赖树 engines.node 检查（基准 Node ${TARGET_TEXT}）`);
  const rootModules = path.join(ROOT, 'node_modules');
  if (!fs.existsSync(rootModules)) {
    skip('node_modules 不存在，请先执行 npm ci');
    return true;
  }

  const packages = collectPackages(rootModules, [], 0);
  const blocked = [];

  for (const pkg of packages) {
    const min = minVersion(pkg.engine);
    if (!min) continue;
    // 生产基线就是 16.9.0：任何依赖声明的最低版本高于它，一律 FAIL，不留例外。
    // 曾经对 16.10–17.x 放行过 WARN，那是为 lru-cache@8 留的口子；
    // 该包已随 mysql2 3.11.5 移出依赖树，口子随之关闭。
    if (cmpVersion(min, TARGET_VERSION) > 0) blocked.push({ pkg, min });
  }

  if (blocked.length) {
    bad(`发现 ${blocked.length} 个依赖要求高于 Node ${TARGET_TEXT}，无法在该版本运行:`);
    blocked.slice(0, 15).forEach((item) => {
      console.error(`      - ${item.pkg.name}@${item.pkg.version}: engines.node = ${JSON.stringify(item.pkg.engine)}`
        + ` (最低 ${item.min.major}.${item.min.minor}.${item.min.patch})`);
    });
    console.error('      处置：升级/替换该依赖，或改选不要求更高 Node 的版本；不要靠删检查过关');
    return false;
  }

  ok(`检查 ${packages.length} 个已安装包：全部接受 Node ${TARGET_TEXT}，无例外`);
  return true;
}

/* ---------------------- 全量语法检查（双模式） ---------------------- */

/** 收集前端 ESM 产物；这些文件在浏览器里跑，必须按 module 解析 */
function collectFrontendFiles(dir, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectFrontendFiles(full, out);
    } else if (entry.isFile() && /\.js$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/**
 * 服务端 CJS 用 `node --check <file>`；
 * 前端 ESM 必须用 `node --input-type=module --check` 从 stdin 读入。
 * 用 --check 而不是真的执行：只做语法解析，不触发副作用（前端文件引用 document，执行会崩）。
 */
function checkSyntax() {
  section('2) 全量语法检查（服务端 CJS + 前端 ESM 双模式）');

  const serverFiles = [path.join(ROOT, 'server.js')];
  collectServerFiles(path.join(ROOT, 'server'), serverFiles);
  collectServerFiles(path.join(ROOT, 'scripts'), serverFiles);

  const frontFiles = collectFrontendFiles(path.join(ROOT, 'assets', 'js'), []);

  const failures = [];

  for (const file of serverFiles) {
    const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    if (result.status !== 0) {
      failures.push({ file, mode: 'cjs', output: String(result.stderr || '').split('\n').map((line) => line.replace(/\s+$/, '')).filter(Boolean).slice(0, 3).join('\n') });
    }
  }

  for (const file of frontFiles) {
    let source;
    try {
      source = fs.readFileSync(file, 'utf8');
    } catch (err) {
      failures.push({ file, mode: 'esm', output: `读取失败: ${err.message}` });
      continue;
    }
    const result = spawnSync(process.execPath, ['--input-type=module', '--check'], {
      input: source,
      encoding: 'utf8'
    });
    if (result.status !== 0) {
      failures.push({ file, mode: 'esm', output: String(result.stderr || '').split('\n').map((line) => line.replace(/\s+$/, '')).filter(Boolean).slice(0, 3).join('\n') });
    }
  }

  if (failures.length) {
    bad(`${failures.length} 个文件语法错误:`);
    failures.forEach((item) => {
      console.error(`      - ${path.relative(ROOT, item.file)} [${item.mode}]`);
      console.error(item.output.split('\n').map((line) => `        ${line}`).join('\n'));
    });
    return false;
  }

  ok(`服务端 CJS ${serverFiles.length} 个 + 前端 ESM ${frontFiles.length} 个，语法全部通过`);
  return true;
}

function checkVersion() {
  section('4) Node 版本');
  const version = process.version;
  console.log(`  当前: ${version}`);
  const match = version.match(/^v(\d+)\.(\d+)\./);
  const is169 = Boolean(match && match[1] === '16' && match[2] === '9');
  if (is169) {
    ok('Node 16.9.x');
    return true;
  }
  if (STRICT_NODE) {
    bad(`交付要求 Node 16.9.x，当前 ${version}`);
    return false;
  }
  skip(`当前不是 16.9.x；交付机执行 npm run verify:full 做硬断言`);
  return true;
}

async function checkDatabase() {
  section('5) MySQL 8.4.4 / caching_sha2_password');
  if (SKIP_DB) {
    skip('显式跳过数据库检查');
    return true;
  }
  try {
    // 复用项目配置，保证验收门与线上用同一份连接参数
    const config = require('../server/config');
    const mysql = require('mysql2/promise');
    const conn = await mysql.createConnection({
      host: config.db.host,
      port: config.db.port,
      user: config.db.user,
      password: config.db.password,
      database: config.db.name,
      connectTimeout: 5000
    });
    const [rows] = await conn.query('SELECT 1 AS one, VERSION() AS ver');
    // CURRENT_USER 在 MySQL 8.x 是保留关键字，不能直接用作出名别名（ERROR 1064）
    const [authRows] = await conn.query('SELECT CURRENT_USER() AS db_user');
    await conn.end();
    ok(`连库成功 (${rows[0].ver})，认证账号 ${authRows[0].db_user}`);
    return true;
  } catch (err) {
    if (FULL) {
      bad(`数据库认证失败: ${err.message}`);
      return false;
    }
    skip(`数据库未就绪: ${String(err.message).split('\n')[0]}；交付机加 --full 做硬断言`);
    return true;
  }
}

function probeHealth(port) {
  return new Promise((resolve) => {
    const req = http.get({ hostname: '127.0.0.1', port, path: '/api/health', timeout: 2500 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, json: JSON.parse(body) });
        } catch (err) {
          resolve({ status: res.statusCode, json: null, raw: body.slice(0, 100) });
        }
      });
    });
    req.on('timeout', () => { req.destroy(); resolve({ error: '请求超时' }); });
    req.on('error', (err) => resolve({ error: err.message }));
  });
}

async function checkHealth() {
  section('6) /api/health 冒烟');
  if (SKIP_HEALTH) {
    skip('显式跳过健康检查');
    return true;
  }
  const port = Number.parseInt(process.env.PORT || '3000', 10);
  const result = await probeHealth(port);

  // 必须校验我方 payload 特征，否则同端口上别的 {code:0} 服务会造成假阳性
  const data = result.json && result.json.data;
  const isOurs = Boolean(result.status === 200 && result.json && result.json.code === 0
    && data && data.ok === true && data.version && data.node);
  if (isOurs) {
    ok(`HTTP ${result.status}, code=0, node=${data.node}`);
    return true;
  }

  // 连不上、或连上了但不是本站：交付期硬失败，开发期标 SKIP
  const why = result.error || `端口 ${port} 上的服务不是本站（health payload 不匹配）`;
  if (FULL) {
    bad(`健康检查失败: ${why}`);
    return false;
  }
  skip(`${why}；请先 npm start，交付机加 --full 做硬断言`);
  return true;
}

/**
 * 静态资源清单（终版）：前台 + 后台全部产物。
 * admin.css 由 admin.js 在后台路由按需注入，index.html 不引用——但文件必须存在。
 */
const EXPECTED_ASSETS = [
  'assets/css/tokens.css',
  'assets/css/base.css',
  'assets/css/layout.css',
  'assets/css/components.css',
  'assets/css/motion.css',
  'assets/css/admin.css',
  'assets/js/main.js',
  'assets/js/admin.js',
  'assets/js/router.js',
  'assets/js/motion.js',
  'assets/js/api.js',
  'assets/js/dom.js',
  'assets/js/beian-days.js', // 页脚备案区 UMD：天数/白名单/渲染，index.html 先于 module 加载
  'assets/js/timezone.js', // 北京时间换算 UMD：展示层与后台录入共用，前后端唯一实现
  'assets/js/store.js',
  'assets/js/scroll.js',
  'assets/js/icons.js',
  'assets/js/components/topbar.js',
  'assets/js/components/siteIdentity.js',
  'assets/js/components/rails.js',
  'assets/js/components/menu.js',
  'assets/js/components/searchPanel.js',
  'assets/js/components/footer.js',
  'assets/js/components/toc.js',
  'assets/js/components/comments.js',
  'assets/js/components/floating.js',
  'assets/js/views/home.js',
  'assets/js/views/articles.js',
  'assets/js/views/articleDetail.js',
  'assets/js/views/archive.js',
  'assets/js/views/notes.js',
  'assets/js/views/about.js',
  'assets/js/views/links.js',
  'assets/js/views/search.js',
  'assets/js/views/notFound.js',
  'assets/js/views/admin/login.js',
  'assets/js/views/admin/dashboard.js',
  'assets/js/views/admin/editor.js',
  'assets/js/views/admin/manage.js',
  'server/routes/auth.js',
  'server/routes/admin.js',
  'server/routes/links.js',
  'server/services/linkService.js',
  'sql/schema.sql',
  'sql/migrations/2026-11-26-link-apply.sql',
  'sql/seed.sql'
];

function checkAssets() {
  section('7) 交付静态资源清单');
  const missing = EXPECTED_ASSETS.filter((rel) => !fs.existsSync(path.join(ROOT, rel)));
  if (!missing.length) {
    ok(`${EXPECTED_ASSETS.length} 个前台/后台产物齐全`);
    return true;
  }
  if (FULL) {
    bad(`缺少 ${missing.length} 个交付文件: ${missing.join(', ')}`);
    return false;
  }
  info(`缺少 ${missing.length} 个文件（未完成阶段属正常）: ${missing.join(', ')}`);
  return true;
}

/* ------------------------------ 后台鉴权探针 ------------------------------ */

/** 发一个 GET 并解析 JSON；用于验证「未登录必须 401」这条硬约束 */
function probeJson(port, requestPath, cookie) {
  return new Promise((resolve) => {
    const headers = { Accept: 'application/json' };
    if (cookie) headers.Cookie = cookie;
    const req = http.get({ hostname: '127.0.0.1', port, path: requestPath, headers, timeout: 2500 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, json: JSON.parse(body) });
        } catch (err) {
          resolve({ status: res.statusCode, json: null, raw: body.slice(0, 120) });
        }
      });
    });
    req.on('timeout', () => { req.destroy(); resolve({ error: '请求超时' }); });
    req.on('error', (err) => resolve({ error: err.message }));
  });
}

async function checkAdminGuards() {
  section('8) 后台鉴权探针');
  if (SKIP_HEALTH) {
    skip('显式跳过（与健康检查同一开关）');
    return true;
  }
  const port = Number.parseInt(process.env.PORT || '3000', 10);

  const health = await probeJson(port, '/api/health');
  const ours = Boolean(health.status === 200 && health.json && health.json.code === 0
    && health.json.data && health.json.data.ok === true);
  if (!ours) {
    const why = health.error || `端口 ${port} 上的服务不是本站`;
    if (FULL) {
      bad(`无法验证后台鉴权: ${why}`);
      return false;
    }
    skip(`${why}；请先 npm start，交付机加 --full 做硬断言`);
    return true;
  }

  // 未带 Cookie 访问后台接口必须 401 + 40100；返回 200 说明 requireAuth 漏挂
  const guarded = await probeJson(port, '/api/admin/stats');
  const blocked = Boolean(guarded.status === 401 && guarded.json && guarded.json.code === 40100);
  if (!blocked) {
    bad(`/api/admin/stats 未鉴权也返回 ${guarded.status}（期望 401/40100）`);
    return false;
  }
  ok('未登录访问 /api/admin/stats 被 401 拦截');

  // /api/auth/me 未登录是正常状态：必须 200 + user:null，而不是 401
  const me = await probeJson(port, '/api/auth/me');
  const meOk = Boolean(me.status === 200 && me.json && me.json.code === 0
    && me.json.data && me.json.data.user === null);
  if (!meOk) {
    bad(`/api/auth/me 未登录应返回 200 + user:null，实际 ${me.status}`);
    return false;
  }
  ok('/api/auth/me 未登录返回 user:null');

  return true;
}

(async function main() {
  console.log('========================================');
  console.log(' ZTGD 的小窝 · Node 16.9 交付验收门');
  console.log('========================================');

  scanSource();
  checkSyntax();
  scanDependencies();
  checkVersion();
  await checkDatabase();
  await checkHealth();
  checkAssets();
  await checkAdminGuards();

  section('结果');
  console.log(`  PASS=${passed}  SKIP=${warned}  FAIL=${failed}`);
  if (failed > 0) {
    console.error('验收未通过');
    process.exitCode = 1;
  } else {
    console.log('验收通过');
  }
})().catch((err) => {
  bad(`验收脚本自身异常: ${err && err.stack ? err.stack : err}`);
  process.exitCode = 1;
});
