'use strict';

/**
 * scripts/check-observelist.js · observeList 尾部永久隐藏专项验收（零依赖 / Node 16.9 兼容）
 *
 * 用法：node scripts/check-observelist.js
 *   PASS=全部通过 / FAIL=存在硬错误；退出码非 0 表示失败。
 *
 * 背景：原 observeList 的 IntersectionObserver 回调把 intersecting 的 entries
 *   截断到 batchSize 项才放行，第 9 个及以后的元素虽已进入视口却永远拿不到
 *   is-shown（.motion-fade 的 opacity:0 让它们隐藏但仍占位）。根因是 IO 只在
 *   「相交状态变化」时回调，被截掉的项状态没变，回调不会再触发。
 *
 * 校验两层：
 *   1) 源码级：observeList 实现里不再有 slice(0, ...) 之类截断；错峰/降级语义仍在。
 *   2) 逻辑级：用 vm 加载真实 motion.js（ESM 的 export 被就地改写，逻辑一字未动），
 *      注入假 IntersectionObserver + 假 DOM 节点，模拟 12 项同时进入视口、
 *      分批进入、reduced-motion 降级等场景，断言项项都能拿到 is-shown 且延迟错峰。
 *
 * 关键原则：测真实现，不抄一份逻辑到测试里自己玩。
 * 输出格式沿用 verify-node16.js / check-notes.js：PASS/FAIL 计数 + 退出码。
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const MOTION_FILE = path.join(ROOT, 'assets', 'js', 'motion.js');

// observeList 的 9 个调用点：确认这轮改动没碰坏调用契约
const VIEW_FILES = [
  'assets/js/views/links.js',
  'assets/js/views/articles.js',
  'assets/js/views/home.js',
  'assets/js/views/notes.js',
  'assets/js/views/categories.js',
  'assets/js/views/recent.js',
  'assets/js/views/search.js',
  'assets/js/views/notice.js',
  'assets/js/views/topics.js'
];

let passed = 0;
let failed = 0;

function ok(message) {
  passed += 1;
  console.log('  [PASS] ' + message);
}

function bad(message) {
  failed += 1;
  console.error('  [FAIL] ' + message);
}

function section(title) {
  console.log('\n=== ' + title + ' ===');
}

function read(file) {
  return fs.readFileSync(file, 'utf8');
}

/** 去掉注释：避免中文注释里解释旧缺陷时提到 slice，被源码级断言误判 */
function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

/** 取 observeList 的实现切片（不含函数前的 JSDoc），下一个 export function 作结束标记 */
function extractObserveList(src) {
  const startMark = 'export function observeList(';
  const endMark = 'export function fadeIn(';
  const a = src.indexOf(startMark);
  const b = src.indexOf(endMark, a + startMark.length);
  if (a === -1 || b === -1) {
    bad('无法定位 observeList / fadeIn 边界');
    return '';
  }
  return src.slice(a, b);
}

/* ---------------------- 1) 源码级 ---------------------- */
function checkSource() {
  section('1) 源码级：observeList 不再截断 intersecting 项');
  const src = read(MOTION_FILE);
  const code = stripComments(extractObserveList(src));
  if (!code) return;

  // Array.prototype.slice.call(nodes || []) 是数组转换，不是截断；
  // 这里只钉死 slice(0, ...) / slice(0) 这类"只放行前 N 个"的写法。
  if (/\bslice\s*\(\s*0\s*[,)]/.test(code)) {
    bad('observeList 仍有 slice(0, ...) 截断，尾部元素会永久隐藏');
  } else {
    ok('observeList 已无 slice(0, ...) 截断');
  }

  if (code.indexOf('isIntersecting') >= 0) {
    ok('回调仍逐项判断 isIntersecting（未退化成无条件全显示）');
  } else {
    bad('回调不再判断 isIntersecting');
  }

  if (/Math\.min\(\s*index\s*,\s*batchSize\s*-\s*1\s*\)/.test(code)
      && code.indexOf('step') >= 0) {
    ok('batchSize/step 语义保留：错峰延迟封顶在 batchSize 档');
  } else {
    bad('batchSize/step 语义丢失或未用于错峰延迟');
  }

  if (code.indexOf("--stagger-delay") >= 0) {
    ok('仍按 step 写入 --stagger-delay');
  } else {
    bad('未设置 --stagger-delay');
  }

  if (code.indexOf("classList.add('is-shown')") >= 0) {
    ok('仍用 is-shown 触发淡入');
  } else {
    bad('未给入场元素加 is-shown');
  }

  if (code.indexOf("classList.add('motion-fade')") >= 0) {
    ok('入场前仍加 motion-fade（CSS 约定未变）');
  } else {
    bad('未加 motion-fade');
  }

  if (code.indexOf('observer.unobserve(node)') >= 0) {
    ok('显示后 unobserve 保留');
  } else {
    bad('显示后未 unobserve');
  }

  if (code.indexOf("reduced || typeof IntersectionObserver === 'undefined' || items.length === 0") >= 0) {
    ok('降级分支仍只在 reduced / 无 IO / 空列表时全量显示');
  } else {
    bad('降级分支条件被改动，可能无条件全量显示');
  }

  let callOk = true;
  const missing = [];
  VIEW_FILES.forEach(function each(rel) {
    const full = path.join(ROOT, rel);
    if (!fs.existsSync(full) || read(full).indexOf('observeList(') === -1) {
      callOk = false;
      missing.push(rel);
    }
  });
  if (callOk) ok('9 个视图的 observeList 调用点完好');
  else bad('调用点缺失: ' + missing.join(', '));
}

/* ---------------------- 假 DOM / 假 IntersectionObserver ---------------------- */

/** 造一个只记录 classList / style 的假节点，足够跑 observeList 真实现 */
function makeNode(id) {
  const classes = Object.create(null);
  const styles = Object.create(null);
  return {
    id: id,
    offsetWidth: 120,
    classList: {
      add: function add() {
        for (let i = 0; i < arguments.length; i += 1) classes[arguments[i]] = true;
      },
      remove: function remove() {
        for (let i = 0; i < arguments.length; i += 1) delete classes[arguments[i]];
      },
      contains: function contains(name) {
        return Object.prototype.hasOwnProperty.call(classes, name);
      }
    },
    style: {
      setProperty: function setProperty(name, value) { styles[name] = value; },
      removeProperty: function removeProperty(name) { delete styles[name]; }
    },
    _classes: classes,
    _styles: styles
  };
}

/** 假 IO：记录 observe/unobserve/disconnect，并暴露 emit() 手动投递 entries */
function makeFakeObserverClass() {
  const instances = [];
  function FakeIO(callback, options) {
    this.callback = callback;
    this.options = options;
    this.observed = [];
    this.unobserved = [];
    this.disconnected = false;
    instances.push(this);
  }
  FakeIO.prototype.observe = function observe(node) { this.observed.push(node); };
  FakeIO.prototype.unobserve = function unobserve(node) { this.unobserved.push(node); };
  FakeIO.prototype.disconnect = function disconnect() { this.disconnected = true; };
  FakeIO.instances = instances;
  return FakeIO;
}

/**
 * 用 vm 加载真实 motion.js。ESM 的 export 必须就地改写才能在 CJS 上下文里跑，
 * 但函数体一字未动——测的还是线上那份 observeList。
 */
function loadMotionKit(observerClass, reduced) {
  let source = read(MOTION_FILE);
  source = source.replace(/^export\s+default\s+MotionKit\s*;\s*$/m, 'globalThis.__MotionKit = MotionKit;');
  source = source.replace(/^export\s+(function|const|let|class)\s/gm, '$1 ');
  if (/\bexport\s+(default|function|const|let|class)\b/.test(source)) {
    throw new Error('ESM export 改写不完整');
  }

  const sandbox = {
    console: console,
    window: {
      matchMedia: function matchMedia() {
        return {
          matches: Boolean(reduced),
          addEventListener: function addEventListener() {},
          addListener: function addListener() {}
        };
      },
      scrollY: 0,
      scrollTo: function scrollTo() {},
      requestAnimationFrame: function requestAnimationFrame() {}
    },
    document: {},
    performance: { now: function now() { return 0; } }
  };
  if (observerClass !== undefined) sandbox.IntersectionObserver = observerClass;

  const context = vm.createContext(sandbox);
  vm.runInContext(source, context, { filename: MOTION_FILE });
  const kit = sandbox.__MotionKit;
  if (!kit || typeof kit.observeList !== 'function') {
    throw new Error('vm 未取到 MotionKit.observeList');
  }
  return { kit: kit, sandbox: sandbox };
}

function makeEntries(nodes, intersecting) {
  return nodes.map(function each(node) {
    return { target: node, isIntersecting: intersecting === undefined ? true : intersecting };
  });
}

/* ---------------------- 2) 12 项同时进入视口 ---------------------- */
function checkSimultaneous() {
  section('2) 逻辑级：12 项同时进入视口，12 项全部显示');
  const FakeIO = makeFakeObserverClass();
  const loaded = loadMotionKit(FakeIO, false);
  const nodes = [];
  for (let i = 0; i < 12; i += 1) nodes.push(makeNode('link-' + i));

  const cleanup = loaded.kit.observeList(nodes, { batch: 8, step: 70 });
  if (FakeIO.instances.length !== 1) {
    bad('创建的 IntersectionObserver 数量=' + FakeIO.instances.length + '，期望 1');
    return;
  }
  const io = FakeIO.instances[0];
  if (io.observed.length === 12) ok('12 个节点全部被 observe');
  else bad('observe 节点数=' + io.observed.length + '，期望 12');

  // 一次回调送来全部 12 项且都 intersecting：这正是原实现漏掉尾部的场景
  io.callback(makeEntries(nodes, true));

  const shown = nodes.filter(function pick(node) { return node.classList.contains('is-shown'); });
  if (shown.length === 12) ok('12 个节点全部拿到 is-shown（无尾部永久隐藏）');
  else bad('只有 ' + shown.length + '/12 个节点拿到 is-shown');

  const faded = nodes.filter(function pick(node) { return node.classList.contains('motion-fade'); });
  if (faded.length === 12) ok('12 个节点均带 motion-fade（CSS 约定未变）');
  else bad('motion-fade 节点数=' + faded.length + '，期望 12');

  const delays = nodes.map(function pick(node) { return node._styles['--stagger-delay']; });
  if (delays.filter(function pick(d) { return !d; }).length === 0) {
    ok('12 个节点均设置 --stagger-delay');
  } else {
    bad('有节点未设置 --stagger-delay: ' + JSON.stringify(delays));
  }

  const expectedFirst = ['0ms', '70ms', '140ms', '210ms', '280ms', '350ms', '420ms', '490ms'];
  let firstOk = true;
  for (let i = 0; i < expectedFirst.length; i += 1) {
    if (delays[i] !== expectedFirst[i]) { firstOk = false; break; }
  }
  if (firstOk) ok('前 8 项错峰延迟仍为 0/70/.../490ms');
  else bad('前 8 项错峰延迟异常: ' + delays.slice(0, 8).join(','));

  // 超出 batchSize 的项沿用最后一档：既错峰又不让长列表越等越久
  const tailOk = delays[8] === '490ms' && delays[9] === '490ms'
    && delays[10] === '490ms' && delays[11] === '490ms';
  if (tailOk) ok('第 9~12 项沿用最后一档 490ms（不再永久隐藏）');
  else bad('第 9~12 项延迟异常: ' + delays.slice(8).join(','));

  if (io.unobserved.length === 12) ok('12 个节点显示后均已 unobserve');
  else bad('unobserve 节点数=' + io.unobserved.length + '，期望 12');

  if (typeof cleanup === 'function') {
    cleanup();
    if (io.disconnected) ok('cleanup() 仍能 disconnect');
    else bad('cleanup() 未 disconnect');
  } else {
    bad('observeList 未返回 cleanup 函数');
  }
}

/* ---------------------- 3) 分批进入 / 视口外不提前显示 ---------------------- */
function checkBatchedEntry() {
  section('3) 逻辑级：视口外不提前显示，后续进入照样淡入');
  const FakeIO = makeFakeObserverClass();
  const loaded = loadMotionKit(FakeIO, false);
  const nodes = [makeNode('a'), makeNode('b'), makeNode('c'), makeNode('d')];

  loaded.kit.observeList(nodes, { batch: 2, step: 50 });
  const io = FakeIO.instances[0];

  io.callback([
    { target: nodes[0], isIntersecting: true },
    { target: nodes[1], isIntersecting: false },
    { target: nodes[2], isIntersecting: true },
    { target: nodes[3], isIntersecting: false }
  ]);

  const firstWave = nodes.filter(function pick(node) { return node.classList.contains('is-shown'); });
  if (firstWave.length === 2 && firstWave[0] === nodes[0] && firstWave[1] === nodes[2]) {
    ok('视口外 2 项未提前显示（懒入场动画保留）');
  } else {
    bad('第一波 is-shown 节点数=' + firstWave.length + '，期望仅 a/c');
  }

  // 第二批滚动进入：此前 intersecting=false 的项这时才变 true
  io.callback([
    { target: nodes[1], isIntersecting: true },
    { target: nodes[3], isIntersecting: true }
  ]);
  const allShown = nodes.every(function every(node) { return node.classList.contains('is-shown'); });
  if (allShown) ok('后续进入的 2 项也拿到 is-shown（分批语义保留）');
  else bad('第二批进入后仍有节点未显示');

  const secondDelays = [nodes[1]._styles['--stagger-delay'], nodes[3]._styles['--stagger-delay']];
  if (secondDelays[0] === '0ms' && secondDelays[1] === '50ms') {
    ok('第二批重新错峰 0/50ms（batch=2 生效）');
  } else {
    bad('第二批延迟异常: ' + secondDelays.join(','));
  }
}

/* ---------------------- 4) 降级路径 ---------------------- */
function checkFallbacks() {
  section('4) 逻辑级：reduced-motion / 无 IO 仍全量显示');

  const reducedKit = loadMotionKit(makeFakeObserverClass(), true).kit;
  const reducedNodes = [makeNode('r1'), makeNode('r2'), makeNode('r3')];
  reducedKit.observeList(reducedNodes, {});
  if (reducedNodes.every(function every(node) { return node.classList.contains('is-shown'); })) {
    ok('reduced-motion 下全部立即显示');
  } else {
    bad('reduced-motion 下有节点未显示');
  }

  const noIoKit = loadMotionKit(undefined, false).kit;
  const noIoNodes = [makeNode('n1'), makeNode('n2')];
  noIoKit.observeList(noIoNodes, {});
  if (noIoNodes.every(function every(node) { return node.classList.contains('is-shown'); })) {
    ok('无 IntersectionObserver 时全部立即显示');
  } else {
    bad('无 IntersectionObserver 时有节点未显示');
  }
}

(function main() {
  console.log('========================================');
  console.log(' ZTGD 的小窝 · observeList 尾部隐藏专项验收');
  console.log('========================================');

  try {
    checkSource();
    checkSimultaneous();
    checkBatchedEntry();
    checkFallbacks();
  } catch (err) {
    bad('验收脚本自身异常: ' + (err && err.stack ? err.stack : err));
  }

  console.log('\n=== 结果 ===');
  console.log('  PASS=' + passed + '  FAIL=' + failed);
  if (failed > 0) {
    console.error('observeList 专项验收未通过');
    process.exitCode = 1;
  } else {
    console.log('observeList 专项验收通过');
  }
}());
