'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const results = [];
let failures = 0;

function section(title) {
  console.log('\n=== ' + title + ' ===');
}

async function check(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail: detail || '' });
    console.log('  [PASS] ' + name + (detail ? ' :: ' + detail : ''));
  } catch (err) {
    failures += 1;
    results.push({ name, ok: false, detail: err && err.message ? err.message : String(err) });
    console.log('  [FAIL] ' + name + ' :: ' + (err && err.message ? err.message : String(err)));
  }
}

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function git(args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' });
}

function gitDiffEmpty(rel) {
  try {
    git(['diff', '--exit-code', '--', rel]);
    return true;
  } catch (err) {
    return false;
  }
}

const VOID_TAGS = new Set(['img', 'input', 'br', 'hr', 'meta', 'link', 'source', 'area']);

function decodeEntities(raw) {
  return String(raw)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function matchSimple(node, simple) {
  const expr = String(simple || '').trim();
  if (!expr || !node || !node.tagName) return false;
  const head = /^([A-Za-z][\w-]*)?((?:\.[\w-]+|\[[^\]]+\]|:[\w-]+)*)$/.exec(expr);
  if (!head) return false;
  if (head[1] && node.tagName !== head[1].toUpperCase()) return false;
  const tokens = head[2] || '';
  const tokenRe = /\.[\w-]+|\[[^\]]+\]|:[\w-]+/g;
  let token;
  while ((token = tokenRe.exec(tokens))) {
    const value = token[0];
    if (value.charAt(0) === '.') {
      if (!node.classList.contains(value.slice(1))) return false;
    } else if (value.charAt(0) === '[') {
      const inner = value.slice(1, -1);
      const pair = /^([\w:-]+)\s*=\s*["']?([^"']*)["']?$/.exec(inner);
      if (pair) {
        if (node.getAttribute(pair[1]) !== decodeEntities(pair[2])) return false;
      } else if (node.getAttribute(inner) === null) return false;
    } else if (value === ':checked') {
      if (!node.checked) return false;
    } else if (value === ':disabled') {
      if (!node.hasAttribute('disabled')) return false;
    } else {
      return false;
    }
  }
  return true;
}

function matchesSelector(node, selector) {
  return String(selector || '').split(',').some((part) => matchSimple(node, part));
}

class FakeElement {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName || '').toUpperCase();
    this.ownerDocument = ownerDocument || null;
    this.children = [];
    this.childNodes = [];
    this.parentNode = null;
    this.attributes = Object.create(null);
    this._className = '';
    this._text = '';
    this.style = {
      removeProperty(name) { delete this[name]; },
      setProperty(name, value) { this[name] = value; }
    };
    this.hidden = false;
    this.listeners = Object.create(null);
    this.naturalWidth = 0;
    this.naturalHeight = 0;
    this.complete = false;
    this.checked = false;
    this.clientWidth = 0;
    this.offsetHeight = 0;
    this.offsetWidth = 0;
    this.value = '';
    this.isFragment = false;
  }

  get className() { return this._className; }
  set className(value) { this._className = String(value || ''); }

  get classList() {
    const node = this;
    const values = () => node._className.split(/\s+/).filter(Boolean);
    return {
      add() {
        const list = values();
        Array.prototype.forEach.call(arguments, (name) => {
          if (list.indexOf(name) === -1) list.push(name);
        });
        node._className = list.join(' ');
      },
      remove() {
        const remove = Array.prototype.slice.call(arguments);
        node._className = values().filter((name) => remove.indexOf(name) === -1).join(' ');
      },
      contains(name) { return values().indexOf(name) !== -1; },
      toggle(name, force) {
        const on = force === undefined ? !values().includes(name) : Boolean(force);
        if (on) this.add(name); else this.remove(name);
        return on;
      }
    };
  }

  setAttribute(name, value) {
    const key = String(name);
    const raw = String(value);
    this.attributes[key] = raw;
    if (key === 'class') this._className = raw;
    if (key === 'hidden') this.hidden = true;
    if (key === 'value') this.value = raw;
  }

  getAttribute(name) {
    const key = String(name);
    if (key === 'class') return this._className || null;
    if (key === 'hidden') return this.hidden ? '' : null;
    if (key === 'value') return this.value;
    return Object.prototype.hasOwnProperty.call(this.attributes, key) ? this.attributes[key] : null;
  }

  hasAttribute(name) { return this.getAttribute(name) !== null; }

  removeAttribute(name) {
    delete this.attributes[String(name)];
    if (String(name) === 'hidden') this.hidden = false;
  }

  appendChild(node) {
    if (node.isFragment) {
      node.children.slice().forEach((child) => this.appendChild(child));
      node.children = [];
      node.childNodes = [];
      return node;
    }
    if (node.parentNode) node.parentNode.removeChild(node);
    node.parentNode = this;
    this.children.push(node);
    this.childNodes.push(node);
    return node;
  }

  removeChild(node) {
    const index = this.childNodes.indexOf(node);
    if (index !== -1) this.childNodes.splice(index, 1);
    const elementIndex = this.children.indexOf(node);
    if (elementIndex !== -1) this.children.splice(elementIndex, 1);
    node.parentNode = null;
    return node;
  }

  get firstElementChild() { return this.children[0] || null; }

  get innerHTML() {
    return this.children.map((node) => node.outerHtml()).join('');
  }

  set innerHTML(html) {
    this.children.slice().forEach((child) => { child.parentNode = null; });
    this.children = [];
    this.childNodes = [];
    this._text = '';
    if (html) parseHtml(String(html), this);
  }

  outerHtml() {
    const attrs = Object.keys(this.attributes)
      .map((key) => ' ' + key + '="' + this.attributes[key] + '"')
      .join('');
    return '<' + this.tagName.toLowerCase() + attrs + '>' + this.innerHTML + '</' + this.tagName.toLowerCase() + '>';
  }

  get textContent() {
    return this._text + this.children.map((child) => child.textContent).join('');
  }

  set textContent(value) {
    this.children.slice().forEach((child) => { child.parentNode = null; });
    this.children = [];
    this.childNodes = [];
    this._text = String(value || '');
  }

  matches(selector) { return matchesSelector(this, selector); }

  closest(selector) {
    let node = this;
    while (node) {
      if (typeof node.matches === 'function' && node.matches(selector)) return node;
      node = node.parentNode;
    }
    return null;
  }

  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }

  querySelectorAll(selector) {
    const output = [];
    const walk = (node) => {
      node.children.forEach((child) => {
        if (matchesSelector(child, selector)) output.push(child);
        walk(child);
      });
    };
    walk(this);
    return output;
  }

  addEventListener(type, handler) {
    if (!this.listeners[type]) this.listeners[type] = [];
    this.listeners[type].push(handler);
  }

  removeEventListener(type, handler) {
    const list = this.listeners[type] || [];
    const index = list.indexOf(handler);
    if (index !== -1) list.splice(index, 1);
  }

  dispatchEvent(type, overrides) {
    const event = Object.assign({ target: this }, overrides || {});
    let node = this;
    while (node) {
      (node.listeners[type] || []).slice().forEach((handler) => handler.call(node, event));
      node = node.parentNode;
    }
    return event;
  }

  listenerCount(type) { return (this.listeners[type] || []).length; }
}

function parseHtml(html, parent) {
  const stack = [parent];
  const tokenRe = /<(\/?)([A-Za-z][\w-]*)([^>]*)>|([^<]+)/g;
  let match;
  while ((match = tokenRe.exec(html))) {
    if (match[4] !== undefined) {
      stack[stack.length - 1]._text += decodeEntities(match[4]);
      continue;
    }
    const closing = match[1] === '/';
    const tag = match[2].toLowerCase();
    const rawAttrs = match[3] || '';
    if (closing) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const element = new FakeElement(tag);
    const attrRe = /([\w:-]+)\s*=\s*"([^"]*)"/g;
    let attrMatch;
    while ((attrMatch = attrRe.exec(rawAttrs))) {
      element.setAttribute(attrMatch[1], decodeEntities(attrMatch[2]));
    }
    const rest = rawAttrs.replace(/[\w:-]+\s*=\s*"[^"]*"/g, ' ');
    rest.split(/\s+/).filter(Boolean).forEach((key) => element.setAttribute(key, ''));
    stack[stack.length - 1].appendChild(element);
    if (!VOID_TAGS.has(tag) && !/\/\s*$/.test(rawAttrs)) stack.push(element);
  }
}

function createBrowserEnv() {
  const documentStub = new FakeElement('#document');
  documentStub.createElement = (tag) => new FakeElement(tag);
  documentStub.createTextNode = (text) => {
    const node = new FakeElement('#text');
    node._text = String(text || '');
    return node;
  };
  documentStub.createDocumentFragment = () => {
    const fragment = new FakeElement('#fragment');
    fragment.isFragment = true;
    return fragment;
  };
  documentStub.getElementById = (id) => documentStub.querySelector('[id="' + id + '"]');
  const clock = {
    now: 0,
    sequence: 0,
    timers: new Map(),
    setTimeout(fn, delay) {
      const id = ++clock.sequence;
      clock.timers.set(id, { at: clock.now + (Number(delay) || 0), fn });
      return id;
    },
    clearTimeout(id) { clock.timers.delete(id); },
    tick(ms) {
      clock.now += ms;
      const due = Array.from(clock.timers.entries())
        .filter((entry) => entry[1].at <= clock.now)
        .sort((a, b) => a[1].at - b[1].at);
      due.forEach((entry) => {
        if (!clock.timers.has(entry[0])) return;
        clock.timers.delete(entry[0]);
        entry[1].fn();
      });
    },
    pending() { return clock.timers.size; }
  };
  const observers = [];
  class FakeResizeObserver {
    constructor(callback) {
      this.callback = callback;
      this.targets = [];
      this.disconnectCount = 0;
      observers.push(this);
    }
    observe(target) { this.targets.push(target); }
    unobserve(target) {
      const index = this.targets.indexOf(target);
      if (index !== -1) this.targets.splice(index, 1);
    }
    disconnect() { this.disconnectCount += 1; this.targets = []; }
    trigger(width) {
      this.callback([{ contentRect: { width } }], this);
    }
  }
  const motionCalls = { stagger: 0, observeList: 0 };
  const motionStub = {
    stagger(nodes) { motionCalls.stagger += 1; return nodes; },
    observeList() { motionCalls.observeList += 1; return () => {}; },
    isReduced() { return true; },
    onReducedChange() { return () => {}; }
  };
  const windowStub = {
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    addEventListener() {},
    removeEventListener() {},
    matchMedia() { return null; }
  };
  return {
    documentStub,
    clock,
    observers,
    motionCalls,
    motionStub,
    context: {
      document: documentStub,
      window: windowStub,
      ResizeObserver: FakeResizeObserver,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      URL,
      console,
      Math,
      Number,
      String,
      Array,
      Object,
      JSON,
      Set,
      Map,
      Date,
      Error,
      Boolean,
      RegExp,
      Promise
    }
  };
}

const moduleCache = new Map();
const moduleOverrides = new Map();

function resolveModule(fromRel, spec) {
  const base = path.posix.dirname(fromRel);
  const joined = path.posix.normalize(path.posix.join(base, spec));
  return joined.endsWith('.js') ? joined : joined + '.js';
}

function loadEsm(relPath) {
  if (moduleOverrides.has(relPath)) return moduleOverrides.get(relPath);
  if (moduleCache.has(relPath)) return moduleCache.get(relPath);
  const file = path.join(ROOT, relPath);
  let code = fs.readFileSync(file, 'utf8');
  const exported = [];
  let defaultName = 'undefined';
  code = code.split('\n').map((line) => {
    let match = /^import\s+(.+?)\s+from\s+['"]([^'"]+)['"]\s*;?\s*$/.exec(line);
    if (match) {
      const clause = match[1].trim();
      const key = JSON.stringify(resolveModule(relPath, match[2]));
      if (clause.indexOf('* as ') === 0) return 'const ' + clause.slice(5).trim() + ' = __require(' + key + ');';
      if (clause.charAt(0) === '{') {
        const inner = clause.slice(1, clause.lastIndexOf('}')).trim();
        const mapped = inner.split(',').map((part) => {
          const pieces = part.trim().split(/\s+as\s+/);
          return pieces.length === 2 ? pieces[0] + ': ' + pieces[1] : pieces[0];
        }).filter(Boolean).join(', ');
        return 'const { ' + mapped + ' } = __require(' + key + ');';
      }
      return 'const ' + clause + ' = __require(' + key + ').default;';
    }
    match = /^export\s+default\s+(.*)$/.exec(line);
    if (match) {
      const rest = match[1].trim();
      const named = /^(?:async\s+function|function|class)\s+([A-Za-z_$][\w$]*)/.exec(rest);
      if (named) {
        defaultName = named[1];
        return rest;
      }
      defaultName = '__defaultExpr';
      return 'const __defaultExpr = ' + rest + ';';
    }
    match = /^export\s+(?:const|let|var|function|async function|class)\s+([A-Za-z_$][\w$]*)/.exec(line);
    if (match) {
      exported.push(match[1]);
      return line.replace(/^export\s+/, '');
    }
    return line;
  }).join('\n');
  code += '\n' + exported.map((name) => '__exports.' + name + ' = ' + name + ';').join('\n');
  code += '\n__exports.default = ' + defaultName + ';\n';
  const sandbox = Object.assign({}, browser.context);
  sandbox.__exports = {};
  sandbox.__require = (spec) => loadEsm(spec);
  sandbox.__defaultExpr = undefined;
  vm.runInNewContext(code, sandbox, { filename: file });
  moduleCache.set(relPath, sandbox.__exports);
  return sandbox.__exports;
}

function loadCjs(relPath, requireMap) {
  const file = path.join(ROOT, relPath);
  const code = fs.readFileSync(file, 'utf8');
  const moduleRecord = { exports: {} };
  const sandbox = Object.assign({}, browser.context, {
    module: moduleRecord,
    exports: moduleRecord.exports,
    require(spec) {
      if (Object.prototype.hasOwnProperty.call(requireMap, spec)) return requireMap[spec];
      throw new Error('未映射的 require: ' + spec + ' @ ' + relPath);
    },
    __dirname: path.dirname(file),
    __filename: file,
    process
  });
  vm.runInNewContext(code, sandbox, { filename: file });
  return moduleRecord.exports;
}

function captureErrorMessage(fn) {
  try {
    fn();
  } catch (err) {
    return err && err.message ? err.message : String(err);
  }
  return '';
}

async function captureReject(fn) {
  try {
    await fn();
  } catch (err) {
    return err && err.message ? err.message : String(err);
  }
  return '';
}

// 独立参考实现：常量直接写死，不引用源码函数，避免“用被测代码验证被测代码”
function refDisplayWidth(ratio, width) {
  return width;
}

function refDisplayHeight(ratio, width) {
  const value = ratio > 0 ? ratio : 4 / 3;
  return refDisplayWidth(value, width) * value;
}

function refColumnsFor(width) {
  return 6;
}

function refFrameSize(item, laneWidth) {
  const naturalWidth = Number(item.coverWidth) || 0;
  const naturalHeight = Number(item.coverHeight) || 0;
  const ratio = naturalWidth > 0 && naturalHeight > 0 ? naturalHeight / naturalWidth : 4 / 3;
  const width = Math.max(0, Math.round(refDisplayWidth(ratio, laneWidth)));
  if (width <= 0) return { width: 0, height: 0 };
  return {
    width,
    height: Math.max(1, Math.round(refDisplayHeight(ratio, laneWidth)))
  };
}

function referencePacking(items, count, width) {
  const laneWidth = Math.max(0, Math.floor((width - (count - 1) * 10) / count));
  const cursor = new Array(count).fill(0);
  const lanes = Array.from({ length: count }, (unused, index) => ({
    left: index * (laneWidth + 10), width: laneWidth, height: 0
  }));
  const placements = [];
  items.forEach((item) => {
    let shortest = 0;
    for (let index = 1; index < count; index += 1) {
      if (cursor[index] < cursor[shortest]) shortest = index;
    }
    const size = refFrameSize(item, laneWidth);
    placements.push({
      id: Number(item.id),
      lane: shortest,
      left: lanes[shortest].left,
      top: cursor[shortest],
      width: size.width,
      height: size.height
    });
    cursor[shortest] += size.height + 10;
  });
  lanes.forEach((lane, index) => { lane.height = Math.max(0, cursor[index] - 10); });
  const contentHeight = cursor.reduce((max, value) => Math.max(max, Math.max(0, value - 10)), 0);
  return { laneWidth, lanes, placements, contentHeight };
}

const browser = createBrowserEnv();

// 直接加载真实 masonry.js 的纯函数（去掉 import/export 后在 vm 中执行）
function loadMasonryPure() {
  const file = path.join(ROOT, 'assets/js/components/masonry.js');
  let code = fs.readFileSync(file, 'utf8');
  code = code.replace(/^import[^\n]*\n/gm, '');
  code = code.replace(/^export\s+default[^\n]*\n/gm, '');
  code = code.replace(/^export\s+/gm, '');
  code += '\n__exports = { displayHeight, displayWidth, posterRatio, DEFAULT_RATIO, '
    + 'POSTER_MAX_WIDTH, POSTER_MAX_HEIGHT, POPUP_WIDTH, POPUP_MAX_HEIGHT, GAP };\n';
  const sandbox = Object.assign({}, browser.context, {
    MotionKit: { stagger() {}, observeList() { return () => {}; } },
    __exports: null
  });
  vm.runInNewContext(code, sandbox, { filename: file });
  return sandbox.__exports;
}

const pure = loadMasonryPure();

// 与本轮真实 gameTopics.cardHtml 同构的渲染器：卡片只有海报按钮
function modernCardRenderer(item) {
  const id = Number(item.id) || 0;
  return '<article class="game-card" data-id="' + id + '">'
    + '<button class="game-poster" type="button" data-poster aria-expanded="false" aria-label="游戏">'
    + '<span class="game-poster__frame">'
    + '<img src="' + item.coverUrl + '" alt="" data-cover></span></button></article>';
}

function buildModernEngine(width, items) {
  const loaded = loadInstrumentedMasonry();
  const host = browser.documentStub.createElement('div');
  host.className = 'game-masonry';
  host.clientWidth = width;
  browser.documentStub.appendChild(host);
  const engine = loaded.mod.createMasonry(host);
  engine.setItems(items || makeItems(), modernCardRenderer);
  return { host, engine, counters: loaded.counters, source: loaded.source, observer: browser.observers[browser.observers.length - 1] };
}

function functionBody(source, name) {
  const start = source.indexOf('function ' + name);
  assert.ok(start !== -1, '未找到函数 ' + name);
  const next = source.indexOf('\n  function ', start + 1);
  return source.slice(start, next === -1 ? source.length : next);
}

function makeItems(size) {
  const heights = [150, 100, 200, 120, 180, 90, 160, 110, 140, 130, 170, 105];
  return Array.from({ length: size || 12 }, (unused, index) => ({
    id: index + 1,
    name: '游戏' + (index + 1),
    platforms: ['PC'],
    coverUrl: '/uploads/games/cover' + (index + 1) + '.jpg',
    coverWidth: 100,
    coverHeight: heights[index % heights.length],
    review: '短评' + (index + 1),
    linkUrl: ''
  }));
}

function cardRenderer(item) {
  return modernCardRenderer(item);
}

function instrumentMasonry(code) {
  return code
    .replace('function relayout() {', 'function relayout() { __counters.relayout += 1;')
    .replace('function openDetail(id) {', 'function openDetail(id) { __counters.openDetail += 1;')
    .replace('function closeDetail() {', 'function closeDetail() { __counters.closeDetail += 1;')
    .replace('function ensureColumns(count) {', 'function ensureColumns(count) { __counters.ensureColumns += 1;')
    .replace('function positionPopup() {', 'function positionPopup() { __counters.positionPopup += 1;');
}

function loadInstrumentedMasonry() {
  const file = path.join(ROOT, 'assets/js/components/masonry.js');
  let code = fs.readFileSync(file, 'utf8');
  code = code.replace(/^import[^\n]*\n/gm, '');
  code = code.replace(/^export\s+default[^\n]*\n/gm, '');
  code = code.replace(/^export\s+/gm, '');
  code = instrumentMasonry(code);
  code += '\n__exports = { createMasonry, default: createMasonry };\n';
  const sandbox = Object.assign({}, browser.context, {
    MotionKit: { stagger() {}, observeList() { return () => {}; } },
    __counters: { relayout: 0, openDetail: 0, closeDetail: 0, ensureColumns: 0, positionPopup: 0 },
    __exports: null
  });
  vm.runInNewContext(code, sandbox, { filename: file });
  return { mod: sandbox.__exports, counters: sandbox.__counters, source: fs.readFileSync(file, 'utf8') };
}

function buildEngine(width, items) {
  const loaded = loadInstrumentedMasonry();
  const host = browser.documentStub.createElement('div');
  host.className = 'game-masonry';
  host.clientWidth = width;
  browser.documentStub.appendChild(host);
  const engine = loaded.mod.createMasonry(host);
  engine.setItems(items || makeItems(), cardRenderer);
  return { host, engine, counters: loaded.counters, source: loaded.source, observer: browser.observers[browser.observers.length - 1] };
}

function columnNodes(host) {
  return host.children.filter((node) => node.classList.contains('game-col'));
}

function cardNodes(host) {
  return host.querySelectorAll('.game-card');
}

function cardIds(host) {
  return cardNodes(host).map((card) => Number(card.getAttribute('data-id')));
}

function cardPlacements(host) {
  return cardNodes(host).map((card) => ({
    id: Number(card.getAttribute('data-id')),
    left: parseInt(card.style.left, 10),
    top: parseInt(card.style.top, 10),
    width: parseInt(card.style.width, 10),
    height: parseInt(card.style.height, 10)
  }));
}

function framePlacements(host) {
  return cardNodes(host).map((card) => {
    const frame = card.querySelector('.game-poster__frame');
    return {
      id: Number(card.getAttribute('data-id')),
      width: parseInt(frame.style.width, 10),
      height: parseInt(frame.style.height, 10),
      aspectRatio: frame.style.aspectRatio
    };
  });
}

async function main() {
  section('R3/R5/R6/R7/R8/G1-G3 瀑布流 + 覆盖弹窗（真实 masonry.js + DOM stub）');

  const widths = [400, 600, 900, 1200];
  for (const width of widths) {
    await check('容器宽 ' + width + 'px → 固定 6 列且按最短列紧密装箱（列内等宽，原比例）', () => {
      const items = makeItems();
      const built = buildEngine(width, items);
      try {
        assert.strictEqual(columnNodes(built.host).length, 0, '不得存在等宽列容器');
        const expected = referencePacking(items, 6, width);
        const expectedMap = expected.placements.map((placement) => ({
          id: placement.id, left: placement.left, top: placement.top,
          width: placement.width, height: placement.height
        }));
        assert.deepStrictEqual(cardPlacements(built.host), expectedMap);
        assert.strictEqual(parseInt(built.host.style.height, 10), Math.round(expected.contentHeight));
        return '列数=6，laneWidth=' + expected.laneWidth.toFixed(2);
      } finally {
        built.engine.destroy();
      }
    });
  }

  await check('G2：openDetail 不触发 relayout，弹窗函数体内无 relayout', () => {
    const built = buildEngine(900);
    const before = built.counters.relayout;
    built.engine.openDetail(3);
    assert.strictEqual(built.counters.relayout, before, '弹窗不应触发 relayout');
    assert.strictEqual(built.counters.openDetail, 1);
    const body = built.source.slice(
      built.source.indexOf('function openDetail'),
      built.source.indexOf('function closeDetail')
    );
    assert.ok(!/relayout\s*\(/.test(body), 'openDetail 函数体不得调用 relayout');
    built.engine.destroy();
    return 'relayout=' + before + ' → ' + built.counters.relayout;
  });

  await check('G1：卡片只有海报，弹窗挂在 host 上，打开不改变任何卡片几何', () => {
    const built = buildEngine(900);
    const idsBefore = cardIds(built.host);
    const geometryBefore = cardPlacements(built.host);
    const refsBefore = cardNodes(built.host);
    const target = built.host.querySelector('.game-card[data-id="3"]');
    const popup = built.host.querySelector('[data-game-popup]');
    assert.strictEqual(target.children.length, 1, '卡片只能有海报按钮');
    assert.ok(popup && popup.parentNode === built.host, '弹窗必须是 host 子节点');
    built.engine.openDetail(3);
    assert.deepStrictEqual(cardIds(built.host), idsBefore);
    assert.deepStrictEqual(cardPlacements(built.host), geometryBefore);
    cardNodes(built.host).forEach((card, index) => assert.strictEqual(card, refsBefore[index], '卡片节点不得重建'));
    assert.strictEqual(popup.hidden, false);
    assert.strictEqual(target.querySelector('[data-poster]').getAttribute('aria-expanded'), 'true');
    assert.ok(target.classList.contains('is-selected'));
    built.engine.destroy();
    return '卡片几何 0 变化，弹窗 hidden=false';
  });

  await check('R6：同一时刻只显示一个弹窗，切换后旧海报 aria/类名复位', () => {
    const built = buildEngine(900);
    const cardA = built.host.querySelector('.game-card[data-id="2"]');
    const cardB = built.host.querySelector('.game-card[data-id="7"]');
    const popup = built.host.querySelector('[data-game-popup]');
    built.engine.openDetail(2);
    assert.strictEqual(popup.hidden, false);
    built.engine.openDetail(7);
    assert.strictEqual(popup.hidden, false);
    assert.strictEqual(cardA.querySelector('[data-poster]').getAttribute('aria-expanded'), 'false');
    assert.ok(!cardA.classList.contains('is-selected'));
    assert.strictEqual(cardB.querySelector('[data-poster]').getAttribute('aria-expanded'), 'true');
    assert.ok(cardB.classList.contains('is-selected'));
    assert.strictEqual(built.host.querySelectorAll('.game-card.is-selected').length, 1);
    built.engine.destroy();
  });

  await check('R7：再次点海报/关闭按钮/Esc/点空白均关闭，卡片顺序与几何不变', () => {
    const built = buildEngine(900);
    const before = cardPlacements(built.host);
    const card = built.host.querySelector('.game-card[data-id="5"]');
    const poster = card.querySelector('[data-poster]');
    const popup = built.host.querySelector('[data-game-popup]');
    const close = popup.querySelector('[data-popup-close]');
    built.engine.openDetail(5);
    poster.dispatchEvent('click', { target: poster });
    assert.strictEqual(popup.hidden, true);
    assert.strictEqual(poster.getAttribute('aria-expanded'), 'false');
    built.engine.openDetail(5);
    close.dispatchEvent('click', { target: close });
    assert.strictEqual(popup.hidden, true);
    built.engine.openDetail(5);
    browser.documentStub.dispatchEvent('keydown', { key: 'Escape' });
    assert.strictEqual(popup.hidden, true);
    built.engine.openDetail(5);
    browser.documentStub.dispatchEvent('click', { target: browser.documentStub });
    assert.strictEqual(popup.hidden, true);
    assert.deepStrictEqual(cardPlacements(built.host), before, '关闭后卡片顺序与几何不变');
    built.engine.destroy();
  });

  await check('R8：跨断点重排会关闭弹窗且卡片节点不重建', () => {
    const built = buildEngine(900);
    const items = makeItems();
    const card = built.host.querySelector('.game-card[data-id="4"]');
    const popup = built.host.querySelector('[data-game-popup]');
    const refsBefore = cardNodes(built.host);
    built.engine.openDetail(4);
    const relayoutBefore = built.counters.relayout;
    built.observer.trigger(600);
    assert.strictEqual(built.counters.relayout, relayoutBefore + 1);
    assert.strictEqual(parseInt(built.host.style.height, 10), Math.round(referencePacking(items, 6, 600).contentHeight));
    assert.strictEqual(popup.hidden, true, '重排应关闭弹窗避免锚点错位');
    built.observer.trigger(1200);
    assert.strictEqual(parseInt(built.host.style.height, 10), Math.round(referencePacking(items, 6, 1200).contentHeight));
    assert.strictEqual(built.host.querySelector('.game-card[data-id="4"]'), card);
    cardNodes(built.host).forEach((node, index) => assert.strictEqual(node, refsBefore[index], '断点变化不得重建卡片'));
    assert.strictEqual(popup.hidden, true);
    assert.strictEqual(built.counters.openDetail, 1, '重排不得改变打开计数');
    built.engine.destroy();
    return '固定 6 列，900→600→1200 节点引用保持，弹窗关闭';
  });

  await check('R9：缺尺寸图偏差 >2% 才触发一次 relayout，Set 防重复 + 120ms 节流', () => {
    const items = makeItems(2).map((item) => Object.assign({}, item, { coverWidth: 0, coverHeight: 0 }));
    const built = buildEngine(900, items);
    const baseline = built.counters.relayout;
    const images = built.host.querySelectorAll('img[data-cover]');
    images[0].naturalWidth = 200;
    images[0].naturalHeight = 400;
    images[0].dispatchEvent('load', { target: images[0] });
    browser.clock.tick(119);
    assert.strictEqual(built.counters.relayout, baseline, '120ms 前不得重排');
    browser.clock.tick(1);
    assert.strictEqual(built.counters.relayout, baseline + 1, '超 2% 偏差应触发一次重排');
    images[0].dispatchEvent('load', { target: images[0] });
    browser.clock.tick(300);
    assert.strictEqual(built.counters.relayout, baseline + 1, '同一 id 不得重复重排');
    images[1].naturalWidth = 100;
    images[1].naturalHeight = 134;
    images[1].dispatchEvent('load', { target: images[1] });
    browser.clock.tick(300);
    assert.strictEqual(built.counters.relayout, baseline + 1, '≤2% 偏差不应重排');
    built.engine.destroy();
  });

  await check('R9：两张偏差图同时 onload 合并为一次重排', () => {
    const items = makeItems(2).map((item) => Object.assign({}, item, { coverWidth: 0, coverHeight: 0 }));
    const built = buildEngine(900, items);
    const baseline = built.counters.relayout;
    const images = built.host.querySelectorAll('img[data-cover]');
    images.forEach((img, index) => {
      img.naturalWidth = 100;
      img.naturalHeight = 200 + index * 20;
      img.dispatchEvent('load', { target: img });
    });
    browser.clock.tick(120);
    assert.strictEqual(built.counters.relayout, baseline + 1);
    built.engine.destroy();
  });

  await check('destroy：ResizeObserver 断开、事件解绑、定时器清空、无残留重排', () => {
    const keyBaseline = browser.documentStub.listenerCount('keydown');
    const built = buildEngine(900);
    try {
      const docClickBefore = browser.documentStub.listenerCount('click');
      const keyBefore = browser.documentStub.listenerCount('keydown');
      assert.strictEqual(built.host.listenerCount('click'), 0, '宿主不再单独监听点击');
      assert.ok(docClickBefore > 0 && keyBefore === keyBaseline + 1);
      const img = built.host.querySelector('img[data-cover]');
      img.naturalWidth = 200;
      img.naturalHeight = 400;
      img.dispatchEvent('load', { target: img });
      assert.ok(browser.clock.pending() > 0);
      const relayoutBefore = built.counters.relayout;
      built.engine.destroy();
      assert.strictEqual(built.observer.disconnectCount, 1);
      assert.strictEqual(browser.documentStub.listenerCount('click'), docClickBefore - 1);
      assert.strictEqual(built.host.listenerCount('click'), 0);
      // 断言"回到本用例开始前的基线"，不依赖其它用例是否已清理监听
      assert.strictEqual(browser.documentStub.listenerCount('keydown'), keyBaseline);
      assert.strictEqual(browser.clock.pending(), 0);
      browser.clock.tick(500);
      assert.strictEqual(built.counters.relayout, relayoutBefore, 'destroy 后残留定时器不得重排');
      return 'keydown ' + keyBaseline + ' → ' + browser.documentStub.listenerCount('keydown');
    } finally {
      built.engine.destroy();
    }
  });

  section('新行为：原比例小海报 / 覆盖弹窗 / 引申线（真实源码 + DOM stub）');

  await check('P1：displayWidth 严格等于列宽且 displayHeight 按原图比例', () => {
    let cases = 0;
    [0.25, 3, 4 / 3].forEach((ratio) => {
      [200, 300, 500].forEach((colWidth) => {
        const height = pure.displayHeight(ratio, colWidth);
        const width = pure.displayWidth(ratio, colWidth);
        assert.strictEqual(width, colWidth, '固定列宽不得被任何上限压缩');
        assert.ok(Math.abs(height / width - ratio) < 1e-6, '宽高比被破坏：' + width + '/' + height);
        cases += 1;
      });
    });
    assert.strictEqual(pure.displayHeight(pure.DEFAULT_RATIO, 300), 400);
    assert.strictEqual(pure.displayWidth(0.5, 1000), 1000);
    assert.strictEqual(pure.displayHeight(0.5, 1000), 500);
    return cases + ' 组组合宽度严格等于列宽且宽高比一致';
  });

  await check('P2：限幅常量与 CSS / token / 动效标记一致', () => {
    assert.strictEqual(pure.POSTER_MAX_WIDTH, 0);
    assert.strictEqual(pure.POSTER_MAX_HEIGHT, 0);
    assert.strictEqual(pure.POPUP_WIDTH, 288);
    assert.strictEqual(pure.POPUP_MAX_HEIGHT, 260);
    assert.strictEqual(pure.GAP, 10);
    const css = read('assets/css/components.css');
    assert.ok(css.includes('max-width: 100%'));
    assert.ok(css.includes('object-fit: contain'));
    assert.ok(css.includes('--game-popup-width, 288px'));
    assert.ok(css.includes('.game-popup__card'));
    assert.ok(css.includes('.game-popup__leader-path'));
    assert.ok(read('assets/css/tokens.css').includes('--game-gap: 14px'));
    assert.ok(read('assets/css/motion.css').includes('gamePopupIn'));
    assert.ok(read('assets/css/motion.css').includes('gameLineIn'));
    return 'JS 0/0/288/260/10 + 固定 6 列与 CSS、动效一致';
  });

  await check('P3：装箱估算与帧尺寸同源，frame 固定列宽且保持原比例', () => {
    const source = loadInstrumentedMasonry().source;
    const size = functionBody(source, 'frameSize').split('\n}')[0];
    const frames = functionBody(source, 'applyFrameHeights');
    const flow = functionBody(source, 'relayout');
    assert.ok(/displayWidth\s*\(/.test(size) && /displayHeight\s*\(/.test(size)
      && !/POSTER_MAX_HEIGHT|rawHeight/.test(size), 'frameSize 必须按列宽计算且不限高压缩');
    assert.ok(/applyStyles\s*\(/.test(frames) && /syncGeometry\s*\(/.test(frames));
    assert.ok(/packItems\s*\(/.test(flow) && /applyStyles\s*\(/.test(flow));
    assert.strictEqual((source.match(/function displayHeight\s*\(/g) || []).length, 1);
    assert.ok(!/is-expanded|POSTER_EXPANDED|expandedWidth|toggleExpand/.test(source), '不得残留原地放大逻辑');

    const items = [
      { id: 1, name: 'wide', platforms: ['PC'], coverUrl: '/a.jpg', coverWidth: 400, coverHeight: 100, review: 'r', linkUrl: '' },
      { id: 2, name: 'tall', platforms: ['PC'], coverUrl: '/b.jpg', coverWidth: 100, coverHeight: 300, review: 'r', linkUrl: '' }
    ];
    const built = buildModernEngine(900, items);
    try {
      const expected = referencePacking(items, 6, 900);
      assert.deepStrictEqual(framePlacements(built.host), expected.placements.map((placement) => ({
        id: placement.id, width: placement.width, height: placement.height, aspectRatio: undefined
      })));
      assert.strictEqual(expected.placements[1].width, expected.placements[0].width, '竖图与横图应等宽');
      assert.ok(expected.placements[1].height > expected.placements[0].height, '竖图高度应按比例更高');
      return '横图/竖图宽高均与独立参考实现一致';
    } finally {
      built.engine.destroy();
    }
  });

  await check('P4：onload 尺寸校正立即更新 frame 宽高，2% / Set / 120ms 语义保持', () => {
    browser.clock.tick(1000);
    const built = buildModernEngine(900, makeItems(3));
    try {
      const card = built.host.querySelector('.game-card[data-id="3"]');
      const frame = card.querySelector('.game-poster__frame');
      assert.strictEqual(frame.style.height, '282px', '校正前按固定列宽等比缩放');
      const img = card.querySelector('img[data-cover]');
      const before = built.counters.relayout;
      img.naturalWidth = 200;
      img.naturalHeight = 100;
      img.dispatchEvent('load', { target: img });
      assert.strictEqual(frame.style.height, '71px', '尺寸修正后高度应立即更新');
      assert.strictEqual(frame.style.width, '141px', '尺寸修正后宽度仍为固定列宽');
      assert.strictEqual(built.counters.relayout, before, '节流期内不得重排');
      browser.clock.tick(120);
      assert.strictEqual(built.counters.relayout, before + 1);
      img.dispatchEvent('load', { target: img });
      browser.clock.tick(300);
      assert.strictEqual(built.counters.relayout, before + 1, 'Set 去重仍有效');
      return '282px → 71px，节流/去重未破坏';
    } finally {
      built.engine.destroy();
    }
  });

  await check('P5：弹窗只有名称/平台/短评/外链，无图片，内容转义且外链安全', () => {
    const item = Object.assign(makeItems(1)[0], {
      name: '<img src=x onerror=alert(1)>',
      platforms: ['PC', '<b>手机</b>'],
      review: '<script>alert(2)</script>短评',
      linkUrl: 'https://example.com/game?q=<script>'
    });
    const built = buildModernEngine(900, [item]);
    try {
      const popup = built.host.querySelector('[data-game-popup]');
      const card = popup.querySelector('[data-popup-card]');
      assert.strictEqual(popup.querySelectorAll('img').length, 0, '弹窗不得含图片');
      built.engine.openDetail(1);
      const name = card.querySelector('[data-popup-name]');
      const platforms = card.querySelector('[data-popup-platforms]');
      const review = card.querySelector('[data-popup-review]');
      const link = card.querySelector('[data-popup-link]');
      assert.strictEqual(name.textContent, item.name, '名称应作为纯文本写入');
      assert.strictEqual(review.textContent, item.review, '短评应作为纯文本写入');
      assert.ok(platforms.textContent.includes('PC') && platforms.textContent.includes('<b>手机</b>'));
      assert.strictEqual(link.getAttribute('href'), item.linkUrl);
      assert.strictEqual(link.getAttribute('target'), '_blank');
      assert.strictEqual(link.getAttribute('rel'), 'noopener noreferrer');
      const source = built.source;
      assert.ok(source.includes("replace(/'/g, '&#39;')"), '平台标签必须转义');
      const noLink = buildModernEngine(900, [Object.assign({}, item, { linkUrl: '' })]);
      try {
        noLink.engine.openDetail(1);
        const emptyLink = noLink.host.querySelector('[data-popup-link]');
        assert.strictEqual(emptyLink.hidden, true);
        assert.strictEqual(emptyLink.getAttribute('href'), null);
      } finally {
        noLink.engine.destroy();
      }
      return '零图片 / 纯文本 / 外链白名单属性';
    } finally {
      built.engine.destroy();
    }
  });

  await check('P6：弹窗右侧覆盖且引申线连到海报，不溢出容器', () => {
    const built = buildModernEngine(900, makeItems(1));
    try {
      const host = built.host;
      host.offsetWidth = 900;
      host.offsetHeight = 600;
      const card = host.querySelector('.game-card[data-id="1"]');
      const frame = card.querySelector('.game-poster__frame');
      frame.offsetLeft = 0;
      frame.offsetTop = 20;
      frame.offsetWidth = 170;
      frame.offsetHeight = 240;
      const popup = host.querySelector('[data-game-popup]');
      const popupCard = popup.querySelector('[data-popup-card]');
      popupCard.offsetWidth = 288;
      popupCard.offsetHeight = 180;
      built.engine.openDetail(1);
      assert.strictEqual(popup.getAttribute('data-side'), 'right');
      assert.strictEqual(popupCard.style.left, '194px');
      assert.strictEqual(popupCard.style.top, '50px');
      const line = popup.querySelector('[data-popup-path]');
      const dot = popup.querySelector('[data-popup-dot]');
      assert.ok(line.getAttribute('d').startsWith('M 170 140 '));
      assert.ok(line.getAttribute('d').endsWith(' 194 140'));
      assert.strictEqual(dot.getAttribute('cx'), '170');
      assert.strictEqual(dot.getAttribute('cy'), '140');
      assert.strictEqual(popup.querySelector('[data-popup-leader]').getAttribute('viewBox'), '0 0 900 600');
      assert.strictEqual(built.counters.positionPopup, 1);
      return 'left=194 top=50，折线 170,140 → 194,140';
    } finally {
      built.engine.destroy();
    }
  });

  await check('P7：右侧空间不足时改为左侧/下方放置并更新引申线方向', () => {
    const built = buildModernEngine(900, makeItems(1));
    try {
      const host = built.host;
      host.offsetWidth = 900;
      host.offsetHeight = 600;
      const frame = host.querySelector('.game-poster__frame');
      frame.offsetLeft = 700;
      frame.offsetTop = 20;
      frame.offsetWidth = 170;
      frame.offsetHeight = 240;
      const popup = host.querySelector('[data-game-popup]');
      const popupCard = popup.querySelector('[data-popup-card]');
      popupCard.offsetWidth = 288;
      popupCard.offsetHeight = 180;
      built.engine.openDetail(1);
      assert.strictEqual(popup.getAttribute('data-side'), 'left');
      assert.strictEqual(popupCard.style.left, '388px');
      assert.ok(popup.querySelector('[data-popup-path]').getAttribute('d').startsWith('M 700 140 '));

      built.engine.closeDetail();
      const narrow = buildModernEngine(400, makeItems(1));
      try {
        narrow.host.offsetWidth = 400;
        narrow.host.offsetHeight = 800;
        const narrowFrame = narrow.host.querySelector('.game-poster__frame');
        narrowFrame.offsetLeft = 20;
        narrowFrame.offsetTop = 20;
        narrowFrame.offsetWidth = 360;
        narrowFrame.offsetHeight = 230;
        const narrowPopup = narrow.host.querySelector('[data-game-popup]');
        const narrowCard = narrowPopup.querySelector('[data-popup-card]');
        narrowCard.offsetWidth = 288;
        narrowCard.offsetHeight = 180;
        narrow.engine.openDetail(1);
        assert.strictEqual(narrowPopup.getAttribute('data-side'), 'bottom');
        assert.strictEqual(narrowCard.style.top, '274px');
        assert.strictEqual(narrowCard.style.left, '56px');
        assert.ok(narrowPopup.querySelector('[data-popup-path]').getAttribute('d').startsWith('M 200 250 '));
      } finally {
        narrow.engine.destroy();
      }
      return '右侧不足→left，窄屏→bottom';
    } finally {
      built.engine.destroy();
    }
  });

  await check('P8：打开弹窗不改变卡片几何，不插入遮罩，不发生跳转', () => {
    const built = buildModernEngine(900, makeItems());
    try {
      const card = built.host.querySelector('.game-card[data-id="1"]');
      const poster = card.querySelector('[data-poster]');
      const beforeCards = built.host.querySelectorAll('.game-card').length;
      built.engine.openDetail(1);
      assert.strictEqual(card.children.length, 1, '卡片仍只有一个海报按钮');
      assert.ok(parseInt(card.style.width, 10) > 0, '卡片宽度由紧密装箱直接给出');
      assert.strictEqual(card.style['margin-left'], undefined);
      assert.ok(!card.classList.contains('is-expanded'));
      assert.strictEqual(built.host.querySelectorAll('.game-card').length, beforeCards);
      assert.strictEqual(built.host.querySelectorAll('[data-game-popup]').length, 1);
      assert.ok(!card.querySelector('[data-detail]') && !card.querySelector('[data-overlay]'));
      const js = read('assets/js/components/masonry.js') + read('assets/js/views/gameTopics.js');
      assert.ok(!/window\.location|location\.(href|assign|replace)/.test(js), '不得发生页面跳转');
      assert.ok(!/is-expanded|game-overlay|game-collapse/.test(js), '不得残留旧展开结构');
      return '卡片零几何变化，弹窗唯一，无跳转';
    } finally {
      built.engine.destroy();
    }
  });

  await check('P9：弹窗内链接点击不关闭，点击外部关闭且 aria 复位', () => {
    const item = Object.assign(makeItems(1)[0], { linkUrl: 'https://example.com/game' });
    const built = buildModernEngine(900, [item]);
    try {
      const card = built.host.querySelector('.game-card[data-id="1"]');
      const poster = card.querySelector('[data-poster]');
      const popup = built.host.querySelector('[data-game-popup]');
      const link = popup.querySelector('[data-popup-link]');
      built.engine.openDetail(1);
      link.dispatchEvent('click', { target: link });
      assert.strictEqual(popup.hidden, false, '点击弹窗内链接不得关闭');
      browser.documentStub.dispatchEvent('click', { target: browser.documentStub });
      assert.strictEqual(popup.hidden, true);
      assert.strictEqual(poster.getAttribute('aria-expanded'), 'false');
      assert.ok(!card.classList.contains('is-selected'));
      return '链接不误关，外部点击关闭';
    } finally {
      built.engine.destroy();
    }
  });

  await check('P10：CSS 动效与 reduced-motion 覆盖弹窗和引申线', () => {
    const css = read('assets/css/components.css');
    assert.ok(/\.game-popup__card\s*\{[\s\S]*?position:\s*absolute/.test(css));
    assert.ok(/\.game-popup__leader\s*\{[\s\S]*?position:\s*absolute/.test(css));
    assert.ok(/\.game-popup\[hidden\]\s*\{\s*display:\s*none/.test(css));
    const motion = read('assets/css/motion.css');
    assert.ok(motion.includes('@keyframes gamePopupIn'));
    assert.ok(motion.includes('@keyframes gameLineIn'));
    assert.ok(motion.includes('.game-popup__card, .game-popup__leader-path, .game-popup__leader-dot'));
    return '弹窗/折线动效与降级覆盖齐全';
  });

  section('紧凑瀑布流：独立参考装箱 / 原比例宽度 / 等宽列回归防护');

  await check('T1：固定 6 列列内海报等宽且按原图比例变高，无列内居中留白', () => {
    const items = [
      { id: 1, name: 'tall', platforms: ['PC'], coverUrl: '/t.jpg', coverWidth: 100, coverHeight: 300, review: '', linkUrl: '' },
      { id: 2, name: 'wide', platforms: ['PC'], coverUrl: '/w.jpg', coverWidth: 400, coverHeight: 100, review: '', linkUrl: '' },
      { id: 3, name: 'square', platforms: ['PC'], coverUrl: '/s.jpg', coverWidth: 200, coverHeight: 200, review: '', linkUrl: '' }
    ];
    const built = buildModernEngine(900, items);
    try {
      const actual = cardPlacements(built.host);
      const expected = referencePacking(items, 6, 900).placements;
      assert.deepStrictEqual(actual.map((entry) => [entry.id, entry.left, entry.top, entry.width, entry.height]),
        expected.map((entry) => [entry.id, entry.left, entry.top, entry.width, entry.height]));
      assert.ok(actual[0].width === actual[1].width && actual[1].width === actual[2].width,
        '同一列内所有海报必须等宽');
      assert.ok(actual[0].height > actual[2].height && actual[2].height > actual[1].height,
        '竖图/方图/横图高度应按原图比例递减');
      const frames = framePlacements(built.host);
      frames.forEach((frame) => {
        assert.strictEqual(frame.aspectRatio, undefined, 'frame 不得保留 inline aspect-ratio');
        assert.strictEqual(frame.width, 141, '海报宽度必须等于固定 6 列列宽');
      });
      const css = read('assets/css/components.css');
      const posterCss = /\.game-poster\s*\{([^}]*)\}/.exec(css);
      assert.ok(posterCss && !/justify-content\s*:\s*center/.test(posterCss[1]), '海报按钮不得列内居中');
      return 'width ' + actual.map((entry) => entry.width).join('=') + '，几何与参考实现一致';
    } finally {
      built.engine.destroy();
    }
  });

  await check('T2：所有宽度均固定 6 列、相邻列仅留 10px 间距且不溢出', () => {
    const widths = [400, 600, 900, 1200, 1500];
    let checked = 0;
    widths.forEach((width) => {
      const items = makeItems(16);
      const built = buildModernEngine(width, items);
      try {
        const count = refColumnsFor(width);
        const expected = referencePacking(items, count, width);
        const actual = cardPlacements(built.host);
        assert.deepStrictEqual(actual, expected.placements.map((placement) => ({
          id: placement.id, left: placement.left, top: placement.top,
          width: placement.width, height: placement.height
        })), 'width=' + width);
        const active = expected.lanes.filter((lane) => lane.width > 0);
        assert.strictEqual(active.length, 6, 'width=' + width + ' 必须固定 6 列');
        assert.ok(active.length <= count, 'width=' + width + ' 列数超限');
        active.forEach((lane) => assert.ok(lane.left + lane.width <= width, 'width=' + width + ' 右侧溢出'));
        for (let index = 1; index < active.length; index += 1) {
          const previous = active[index - 1];
          assert.strictEqual(active[index].left - (previous.left + previous.width), 10,
            'width=' + width + ' 相邻列间距必须为 10px');
        }
        checked += 1;
      } finally {
        built.engine.destroy();
      }
    });
    return checked + ' 个宽度下均紧密排布且不溢出';
  });

  await check('T5：400/1200 下固定 6 列、ratio 0.25/0.5/1/3 比例精确且无高度压缩', () => {
    const ratios = [0.25, 0.5, 1, 3];
    const widths = [400, 1200];
    let checked = 0;
    widths.forEach((containerWidth) => {
      const items = ratios.map((ratio, index) => ({
        id: index + 1,
        name: 'ratio' + ratio,
        platforms: ['PC'],
        coverUrl: '/r' + index + '.jpg',
        coverWidth: ratio < 1 ? 1200 : 400,
        coverHeight: (ratio < 1 ? 1200 : 400) * ratio,
        review: '',
        linkUrl: ''
      }));
      const built = buildModernEngine(containerWidth, items);
      try {
        const expected = referencePacking(items, refColumnsFor(containerWidth), containerWidth);
        const actual = framePlacements(built.host);
        assert.deepStrictEqual(actual.map((frame) => ({
          id: frame.id, width: frame.width, height: frame.height
        })), expected.placements.map((placement) => ({
          id: placement.id, width: placement.width, height: placement.height
        })), '容器宽=' + containerWidth);
        actual.forEach((frame, index) => {
          const ratio = ratios[index];
          assert.strictEqual(frame.width, refFrameSize(items[index], expected.laneWidth).width,
            '容器宽=' + containerWidth + ' ratio=' + ratio + ' 宽度不符限高口径：' + frame.width);
          assert.strictEqual(frame.width, expected.laneWidth,
            '容器宽=' + containerWidth + ' ratio=' + ratio + ' 宽度必须等于固定 6 列列宽');
          assert.strictEqual(frame.height, Math.round(refDisplayHeight(ratio, expected.laneWidth)),
            '容器宽=' + containerWidth + ' ratio=' + ratio + ' 高度不得被上限压缩');
          assert.ok(Math.abs(frame.height / frame.width - ratio) < 0.01,
            '容器宽=' + containerWidth + ' ratio=' + ratio + ' 比例被破坏：'
              + frame.height + '/' + frame.width);
        });
        checked += 1;
      } finally {
        built.engine.destroy();
      }
    });
    const source = read('assets/js/components/masonry.js');
    const widthFunction = functionBody(source, 'displayWidth').split('\n}')[0];
    assert.ok(!/POSTER_MAX_WIDTH|POSTER_MAX_HEIGHT/.test(widthFunction), 'displayWidth 不得做宽度或高度封顶');
    assert.ok(/COLUMN_COUNT\s*=\s*6/.test(source), '必须固定 6 列');
    assert.ok(!/function columnCountFor/.test(source), '不得保留响应式列数判断');
    return checked + ' 组宽度 × 4 组比例均固定 6 列且无高度压缩';
  });

  await check('T4：横图/竖图/小图列内等宽，且缩放后仍等于原图宽高比', () => {
    const items = [
      { id: 1, name: '超宽', platforms: ['PC'], coverUrl: '/wide.jpg', coverWidth: 1200, coverHeight: 200, review: '', linkUrl: '' },
      { id: 2, name: '超高', platforms: ['PC'], coverUrl: '/tall.jpg', coverWidth: 200, coverHeight: 1200, review: '', linkUrl: '' },
      { id: 3, name: '原图很小', platforms: ['PC'], coverUrl: '/small.jpg', coverWidth: 60, coverHeight: 40, review: '', linkUrl: '' }
    ];
    const built = buildModernEngine(1400, items);
    try {
      const frames = framePlacements(built.host);
      const actual = frames.map((frame) => ({ id: frame.id, width: frame.width, height: frame.height }));
      const expected = referencePacking(items, 6, 1400).placements.map((placement) => ({
        id: placement.id, width: placement.width, height: placement.height
      }));
      assert.deepStrictEqual(actual, expected);
      assert.strictEqual(actual[0].width, 225, '横图宽度应填满固定 6 列列宽');
      assert.ok(actual[0].height < actual[0].width, '横图高度按原比例缩小');
      assert.strictEqual(actual[1].width, 225, '极端竖图宽度仍固定为列宽');
      assert.strictEqual(actual[1].height, 1350, '极端竖图高度按原比例放大且不封顶');
      assert.ok(actual[1].height > actual[1].width, '竖图高度大于宽度');
      assert.deepStrictEqual(actual[2], { id: 3, width: 225, height: 150 }, '小图按列宽放大且保持比例');
      actual.forEach((entry, index) => {
        const original = items[index];
        const sourceRatio = original.coverWidth / original.coverHeight;
        assert.ok(Math.abs(entry.width / entry.height - sourceRatio) / sourceRatio < 0.02,
          'id=' + entry.id + ' 宽高比被破坏');
      });
      assert.ok(parseInt(built.host.style.height, 10) > 0);
      return 'wide=' + actual[0].width + 'x' + actual[0].height
        + ', tall=' + actual[1].width + 'x' + actual[1].height
        + ', small=' + actual[2].width + 'x' + actual[2].height;
    } finally {
      built.engine.destroy();
    }
  });

  await check('T6：固定 6 列下极端 ratio6/10 不封顶不缩窄，比例守恒', () => {
    const items = [
      { id: 1, name: 'r6', platforms: ['PC'], coverUrl: '/6.jpg', coverWidth: 100, coverHeight: 600, review: '', linkUrl: '' },
      { id: 2, name: 'r10', platforms: ['PC'], coverUrl: '/10.jpg', coverWidth: 100, coverHeight: 1000, review: '', linkUrl: '' },
      { id: 3, name: 'r3', platforms: ['PC'], coverUrl: '/3.jpg', coverWidth: 100, coverHeight: 300, review: '', linkUrl: '' }
    ];
    const built = buildModernEngine(900, items);
    try {
      const actual = cardPlacements(built.host);
      const byId = (id) => actual.filter((entry) => entry.id === id)[0];
      const expected = referencePacking(items, 6, 900).placements;
      assert.deepStrictEqual(actual.map((entry) => [entry.id, entry.left, entry.top, entry.width, entry.height]),
        expected.map((entry) => [entry.id, entry.left, entry.top, entry.width, entry.height]));
      assert.strictEqual(byId(1).height, 846);
      assert.strictEqual(byId(2).height, 1410);
      assert.strictEqual(byId(3).height, 423);
      [1, 2, 3].forEach((id) => {
        assert.strictEqual(byId(id).width, 141, '所有图片宽度必须固定为 6 列列宽');
      });
      assert.ok(Math.abs(byId(1).width / byId(1).height - 1 / 6) < 0.01);
      assert.ok(Math.abs(byId(2).width / byId(2).height - 1 / 10) < 0.01);
      assert.strictEqual(byId(1).left, 0, '不得恢复列内居中偏移');
      assert.strictEqual(byId(2).left, 151, '不得恢复列内居中偏移');
      assert.strictEqual(byId(3).left, 302, '不得恢复列内居中偏移');
      assert.strictEqual(parseInt(built.host.style.height, 10), 1410);
    } finally {
      built.engine.destroy();
    }

    const narrow = buildModernEngine(400, [items[0]]);
    try {
      const card = cardPlacements(narrow.host)[0];
      assert.deepStrictEqual([card.width, card.height, card.left], [58, 348, 0]);
      return '900px: r6=141x846 r10=141x1410 r3=141x423；400px: r6=58x348';
    } finally {
      narrow.engine.destroy();
    }
  });

  await check('T3：源码与 CSS 不存在等宽列/列内居中回归痕迹', () => {
    const js = read('assets/js/components/masonry.js');
    const css = read('assets/css/components.css');
    assert.ok(!/\.game-col\b/.test(js) && !/\.game-col\b/.test(css), '不得存在 game-col 容器');
    assert.ok(!/ensureColumns\s*\(/.test(js), '不得恢复等宽列创建函数');
    assert.ok(!/flex\s*:\s*1\s+1\s+0/.test(css), '不得使用 flex 等宽列');
    const posterCss = /\.game-poster\s*\{([^}]*)\}/.exec(css);
    assert.ok(posterCss && !/justify-content\s*:\s*center/.test(posterCss[1]), '不得在列内居中海报');
    assert.ok(/\.game-card\s*\{[^}]*position:\s*absolute/.test(css), '卡片必须绝对定位');
    assert.ok(/COLUMN_COUNT\s*=\s*6/.test(js), '必须固定 6 列');
    assert.ok(!/function columnCountFor/.test(js), '不得保留响应式列数判断');
    assert.ok(!/centering|lane\.width\s*-\s*placement\.width/.test(js), '不得恢复列内居中偏移');
    assert.ok(/\.game-poster__frame\s*\{[^}]*max-width:\s*100%/.test(css), 'CSS 不得二次限宽');
    assert.ok(/\.game-poster__frame img\s*\{[^}]*object-fit:\s*contain/.test(css), '图片必须不裁切');
    return 'JS/CSS 等宽列痕迹清零，统一宽度上限齐全';
  });

  section('独立 QA 补强（超出工程师自测范围）');

  await check('QA-E1：横图 ratio 0.25/0.5 在 400/1200 容器下列内等宽且比例精确', () => {
    let checked = 0;
    [400, 1200].forEach((containerWidth) => {
      [0.25, 0.5].forEach((ratio) => {
        const items = [{
          id: 1, name: 'wide', platforms: ['PC'], coverUrl: '/wide.jpg',
          coverWidth: 1600, coverHeight: 1600 * ratio, review: '', linkUrl: ''
        }];
        const built = buildModernEngine(containerWidth, items);
        try {
          const count = refColumnsFor(containerWidth);
          const laneWidth = Math.max(0, Math.floor((containerWidth - (count - 1) * 10) / count));
          const expectedWidth = refDisplayWidth(ratio, laneWidth);
          const frame = framePlacements(built.host)[0];
          assert.strictEqual(frame.width, Math.round(expectedWidth),
            '容器=' + containerWidth + ' ratio=' + ratio + ' 列宽不一致');
          assert.strictEqual(frame.height, Math.round(refDisplayHeight(ratio, laneWidth)),
            '容器=' + containerWidth + ' ratio=' + ratio + ' 高度不符原比例缩放');
          assert.strictEqual(frame.width, laneWidth, '容器=' + containerWidth + ' ratio=' + ratio + ' 宽度必须为 6 列列宽');
          assert.ok(Math.abs(frame.height / frame.width - ratio) < 0.01,
            '容器=' + containerWidth + ' ratio=' + ratio + ' 比例被破坏');
          checked += 1;
        } finally {
          built.engine.destroy();
        }
      });
    });
    return checked + ' 组横图在 400/1200 下均固定 6 列等宽';
  });

  await check('QA-E2：小图 60x40 / 40x60 在 400/1200 下按固定 6 列列宽等比放大', () => {
    let checked = 0;
    [400, 1200].forEach((containerWidth) => {
      const items = [
        { id: 1, name: 'small-wide', platforms: ['PC'], coverUrl: '/a.jpg', coverWidth: 60, coverHeight: 40, review: '', linkUrl: '' },
        { id: 2, name: 'small-tall', platforms: ['PC'], coverUrl: '/b.jpg', coverWidth: 40, coverHeight: 60, review: '', linkUrl: '' }
      ];
      const built = buildModernEngine(containerWidth, items);
      try {
        const frames = framePlacements(built.host);
        const expected = referencePacking(items, refColumnsFor(containerWidth), containerWidth).placements
          .map((placement) => [placement.id, placement.width, placement.height]);
        assert.deepStrictEqual(frames.map((frame) => [frame.id, frame.width, frame.height]), expected,
          '容器=' + containerWidth + ' 小图未与列内等宽或比例错误');
        checked += 1;
      } finally {
        built.engine.destroy();
      }
    });
    return checked + ' 组小图按列宽等比放大';
  });

  await check('QA-E3：不同尺寸图片仍形成等宽列，相邻列间距严格 10px', () => {
    const items = [
      { id: 1, name: 'n80', platforms: ['PC'], coverUrl: '/a.jpg', coverWidth: 80, coverHeight: 80, review: '', linkUrl: '' },
      { id: 2, name: 'n120', platforms: ['PC'], coverUrl: '/b.jpg', coverWidth: 120, coverHeight: 120, review: '', linkUrl: '' },
      { id: 3, name: 'n200', platforms: ['PC'], coverUrl: '/c.jpg', coverWidth: 200, coverHeight: 200, review: '', linkUrl: '' }
    ];
    const built = buildModernEngine(900, items);
    try {
      const cards = cardPlacements(built.host);
      const laneMap = new Map();
      cards.forEach((card) => {
        if (!laneMap.has(card.left)) laneMap.set(card.left, 0);
        laneMap.set(card.left, Math.max(laneMap.get(card.left), card.width));
      });
      const lanes = Array.from(laneMap.entries()).sort((a, b) => a[0] - b[0]);
      assert.strictEqual(lanes.length, 3, '应形成 3 条不同列');
      const laneWidth = referencePacking(items, 6, 900).laneWidth;
      assert.deepStrictEqual(lanes.map((lane) => lane[1]), [laneWidth, laneWidth, laneWidth], '列内宽度必须一致');
      for (let index = 1; index < lanes.length; index += 1) {
        assert.strictEqual(lanes[index][0] - (lanes[index - 1][0] + lanes[index - 1][1]), 10,
          '相邻列间距必须为 10px');
      }
      const rightMost = Math.max.apply(null, cards.map((card) => card.left + card.width));
      assert.ok(rightMost <= 900, '最右卡不得溢出容器');
      return '列宽均为 ' + laneWidth + '，间距均 10px，right=' + rightMost;
    } finally {
      built.engine.destroy();
    }
  });

  await check('QA-E4：小数列宽下最右卡右边界仍不超过容器（四舍五入不得造成溢出）', () => {
    const hits = [];
    [481, 483, 491, 493, 973, 1041].forEach((containerWidth) => {
      const count = refColumnsFor(containerWidth);
      const items = Array.from({ length: 20 }, (unused, index) => ({
        id: index + 1, name: 'sq', platforms: ['PC'], coverUrl: '/s.jpg',
        coverWidth: 1000, coverHeight: 1000, review: '', linkUrl: ''
      }));
      const built = buildModernEngine(containerWidth, items);
      try {
        const rightMost = Math.max.apply(null, cardPlacements(built.host).map((card) => card.left + card.width));
        if (rightMost > containerWidth) {
          hits.push(containerWidth + 'px/' + count + '列 laneWidth=' + (Math.floor((containerWidth - (count - 1) * 10) / count)) + ' right=' + rightMost);
        }
      } finally {
        built.engine.destroy();
      }
    });
    assert.deepStrictEqual(hits, [], '右边界溢出：' + hits.join('；'));
    return '小数列宽场景右边界均未溢出';
  });

  await check('QA-E5：引申线起点取图片 frame 实际 rect，开弹窗不改变卡片几何', () => {
    const items = [
      { id: 1, name: 'n40', platforms: ['PC'], coverUrl: '/a.jpg', coverWidth: 40, coverHeight: 40, review: '', linkUrl: '' },
      { id: 2, name: 'n80', platforms: ['PC'], coverUrl: '/b.jpg', coverWidth: 80, coverHeight: 80, review: '', linkUrl: '' }
    ];
    const built = buildModernEngine(900, items);
    try {
      const host = built.host;
      host.offsetWidth = 900;
      host.offsetHeight = 600;
      const card = host.querySelector('.game-card[data-id="2"]');
      const frame = card.querySelector('.game-poster__frame');
      const left = parseInt(card.style.left, 10);
      const top = parseInt(card.style.top, 10);
      const width = parseInt(card.style.width, 10);
      const height = parseInt(card.style.height, 10);
      frame.getBoundingClientRect = () => ({
        left, top, right: left + width, bottom: top + height, width, height
      });
      const popup = host.querySelector('[data-game-popup]');
      const popupCard = popup.querySelector('[data-popup-card]');
      popupCard.offsetWidth = 288;
      popupCard.offsetHeight = 180;
      const geometryBefore = cardPlacements(host);
      built.engine.openDetail(2);
      assert.deepStrictEqual(cardPlacements(host), geometryBefore, '开弹窗不得改变任何卡片几何');
      assert.strictEqual(left, 151, '用例前置：卡片应位于第 2 列');
      assert.strictEqual(width, 141);
      assert.strictEqual(popup.getAttribute('data-side'), 'right');
      const dot = popup.querySelector('[data-popup-dot]');
      const line = popup.querySelector('[data-popup-path]');
      assert.strictEqual(dot.getAttribute('cx'), String(left + width), '引申线起点必须是 frame 右边缘，而非列左边');
      assert.strictEqual(dot.getAttribute('cy'), String(top + height / 2));
      assert.ok(line.getAttribute('d').startsWith('M ' + (left + width) + ' ' + (top + height / 2) + ' '));
      return 'frame rect 右缘=' + (left + width) + '，列左边=' + left;
    } finally {
      built.engine.destroy();
    }
  });

  await check('QA-E6：弹窗可自动选上方方向，引申线从 frame 顶边出发', () => {
    const built = buildModernEngine(900, [{ id: 1, name: 'x', platforms: ['PC'], coverUrl: '/x.jpg', coverWidth: 100, coverHeight: 100, review: '', linkUrl: '' }]);
    try {
      const host = built.host;
      host.offsetWidth = 900;
      host.offsetHeight = 600;
      const frame = host.querySelector('.game-poster__frame');
      frame.offsetLeft = 300;
      frame.offsetTop = 220;
      frame.offsetWidth = 100;
      frame.offsetHeight = 100;
      const popup = host.querySelector('[data-game-popup]');
      const popupCard = popup.querySelector('[data-popup-card]');
      popupCard.offsetWidth = 288;
      popupCard.offsetHeight = 180;
      built.engine.openDetail(1);
      assert.strictEqual(popup.getAttribute('data-side'), 'top');
      assert.strictEqual(popupCard.style.top, '16px');
      assert.strictEqual(popupCard.style.left, '206px');
      assert.ok(popup.querySelector('[data-popup-path]').getAttribute('d').startsWith('M 350 220 '));
      assert.strictEqual(popup.querySelector('[data-popup-dot]').getAttribute('cy'), '220');
      return '上方向：start=350,220 popup=206,16';
    } finally {
      built.engine.destroy();
    }
  });

  await check('QA-E7：跨断点重排关闭弹窗、节点不重建、frame 与卡片几何同步且 host 高度正确', () => {
    const items = [
      { id: 1, name: 'wide', platforms: ['PC'], coverUrl: '/a.jpg', coverWidth: 1000, coverHeight: 300, review: '', linkUrl: '' },
      { id: 2, name: 'small', platforms: ['PC'], coverUrl: '/b.jpg', coverWidth: 60, coverHeight: 40, review: '', linkUrl: '' }
    ];
    const built = buildModernEngine(900, items);
    try {
      const popup = built.host.querySelector('[data-game-popup]');
      const refs = cardNodes(built.host);
      built.engine.openDetail(1);
      built.observer.trigger(400);
      assert.strictEqual(popup.hidden, true, '重排必须关闭弹窗');
      cardNodes(built.host).forEach((node, index) => assert.strictEqual(node, refs[index], '卡片节点不得重建'));
      cardPlacements(built.host).forEach((card) => {
        const frame = framePlacements(built.host).filter((entry) => entry.id === card.id)[0];
        assert.strictEqual(frame.width, card.width, 'frame 宽度应与卡片同步');
        assert.strictEqual(frame.height, card.height, 'frame 高度应与卡片同步');
      });
      const maxBottom = Math.max.apply(null, cardPlacements(built.host).map((card) => card.top + card.height));
      assert.strictEqual(parseInt(built.host.style.height, 10), maxBottom, 'host 高度应等于最底卡片底边');
      assert.strictEqual(framePlacements(built.host).filter((entry) => entry.id === 2)[0].width, 58, '小图跨断点后仍按 6 列列宽等宽');
      built.observer.trigger(1200);
      assert.strictEqual(popup.hidden, true);
      cardNodes(built.host).forEach((node, index) => assert.strictEqual(node, refs[index]));
      const maxBottom2 = Math.max.apply(null, cardPlacements(built.host).map((card) => card.top + card.height));
      assert.strictEqual(parseInt(built.host.style.height, 10), maxBottom2);
      return '固定 6 列，900→400→1200 几何同步且小图按列宽放大';
    } finally {
      built.engine.destroy();
    }
  });

  await check('QA-E8：onload 修正尺寸后立即重新装箱且不放大，120ms 节流仍生效', () => {
    browser.clock.tick(1000);
    const items = [{ id: 1, name: 'unknown', platforms: ['PC'], coverUrl: '/u.jpg', coverWidth: 0, coverHeight: 0, review: '', linkUrl: '' }];
    const built = buildModernEngine(900, items);
    try {
      const card = built.host.querySelector('.game-card[data-id="1"]');
      const img = card.querySelector('img[data-cover]');
      const before = built.counters.relayout;
      img.naturalWidth = 60;
      img.naturalHeight = 40;
      img.dispatchEvent('load', { target: img });
      const frame = framePlacements(built.host)[0];
      assert.deepStrictEqual([frame.width, frame.height], [141, 94], '尺寸修正后应立即按固定列宽等比缩放');
      assert.strictEqual(parseInt(card.style.width, 10), 141);
      assert.strictEqual(parseInt(card.style.height, 10), 94);
      assert.strictEqual(built.counters.relayout, before, '节流期内不得重排');
      browser.clock.tick(120);
      assert.strictEqual(built.counters.relayout, before + 1);
      assert.deepStrictEqual([cardPlacements(built.host)[0].width, cardPlacements(built.host)[0].height], [141, 94],
        '重新装箱后仍按固定列宽等宽');
      return 'onload 后 141x94，节流 120ms 一次重排';
    } finally {
      built.engine.destroy();
    }
  });

  await check('QA-E9：游戏墙相关 CSS 无列内居中与等宽列痕迹，自有 JS 无注释', () => {
    const css = read('assets/css/components.css');
    const gameCss = css.slice(css.indexOf('.game-masonry'), css.indexOf('@media (max-width: 767px)', css.indexOf('.game-masonry')));
    assert.ok(gameCss.length > 0, '未找到游戏墙样式块');
    assert.ok(!/\.game-col\b/.test(gameCss), '游戏墙不得使用 game-col');
    assert.ok(!/justify-content\s*:\s*center/.test(gameCss), '游戏墙不得列内居中');
    assert.ok(!/flex\s*:\s*1\s+1\s+0/.test(gameCss), '游戏墙不得用 flex 等宽列');
    assert.ok(/\.game-masonry\s*\{[^}]*display:\s*block/.test(gameCss));
    ['assets/js/components/masonry.js', 'assets/js/views/gameTopics.js'].forEach((file) => {
      const lines = read(file).split('\n');
      lines.forEach((line, index) => {
        let inSingle = false;
        let inDouble = false;
        let inTemplate = false;
        for (let pos = 0; pos < line.length; pos += 1) {
          const char = line.charAt(pos);
          if (char === '\\') { pos += 1; continue; }
          const next = line.charAt(pos + 1);
          if (char === "'" && !inDouble && !inTemplate) inSingle = !inSingle;
          if (char === '"' && !inSingle && !inTemplate) inDouble = !inDouble;
          if (char === '`' && !inSingle && !inDouble) inTemplate = !inTemplate;
          assert.ok(!(!inSingle && !inDouble && !inTemplate && char === '/' && next === '/'),
            file + ':' + (index + 1) + ' 出现注释');
        }
      });
    });
    return 'CSS 游戏墙块零等宽列/居中痕迹，2 个自有 JS 零注释';
  });

  section('R2/R4/R10/R11/R14/R17 前台视图（真实 gameTopics.js + stub api/DOM）');

  const emptyApi = { get: async () => [] };
  const xssName = '<img src=x onerror=alert(1)>';
  const xssReview = '<script>alert(2)</script>短评';
  const sampleItems = [{
    id: 12,
    name: xssName,
    platforms: ['Switch', '手机'],
    coverUrl: '/uploads/games/a.jpg',
    coverWidth: 600,
    coverHeight: 900,
    review: xssReview,
    linkUrl: 'https://example.com/game'
  }];
  let capturedRender = null;
  moduleOverrides.set('assets/js/motion.js', { default: browser.motionStub });
  moduleOverrides.set('assets/js/components/masonry.js', {
    default(host) {
      return {
        setItems(items, renderCard) { capturedRender = renderCard; },
        relayout() {},
        openDetail() {},
        closeDetail() {},
        notifyImageReady() {},
        destroy() {}
      };
    }
  });
  moduleOverrides.set('assets/js/api.js', { default: emptyApi });
  const gameTopicsModule = loadEsm('assets/js/views/gameTopics.js');
  const emptyView = await gameTopicsModule.default();
  await check('R10：空库显示中文空态「还没有游戏记录」', () => {
    const html = emptyView.render();
    assert.ok(html.includes('还没有游戏记录'));
    assert.ok(html.includes('class="game-masonry"'));
  });

  moduleOverrides.set('assets/js/api.js', { default: { get: async () => sampleItems } });
  moduleCache.delete('assets/js/views/gameTopics.js');
  const populatedModule = loadEsm('assets/js/views/gameTopics.js');
  const populatedView = await populatedModule.default();
  const gameHost = browser.documentStub.createElement('div');
  gameHost.setAttribute('id', 'gameMasonry');
  browser.documentStub.appendChild(gameHost);
  populatedView.mount();
  await check('R1：返回专题使用站内 data-link，页面无筛选/排序控件', () => {
    const html = populatedView.render();
    assert.ok(html.includes('href="/topics" data-link'));
    assert.ok(!/筛选|排序|filter|sort|select|dropdown/i.test(html));
    assert.ok(!html.includes('还没有游戏记录'));
  });

  await check('R2/R4：卡片只有海报按钮，零文字、零外链、零详情节点', () => {
    assert.strictEqual(typeof capturedRender, 'function');
    const cardHtml = capturedRender(sampleItems[0]);
    const wrapper = browser.documentStub.createElement('div');
    wrapper.innerHTML = cardHtml;
    const card = wrapper.firstElementChild;
    const poster = card.querySelector('[data-poster]');
    assert.ok(poster);
    assert.strictEqual(card.children.length, 1);
    assert.strictEqual(poster.parentNode, card);
    assert.strictEqual(poster.getAttribute('aria-expanded'), 'false');
    assert.ok(!cardHtml.includes('aspect-ratio'), '像素尺寸由 JS 装箱给出，卡片不写死比例');
    assert.ok(cardHtml.includes('data-cover'));
    assert.strictEqual(card.querySelector('[data-detail]'), null);
    assert.strictEqual(card.querySelector('[data-overlay]'), null);
    assert.strictEqual(card.querySelector('a'), null);
    assert.strictEqual(poster.textContent.indexOf('短评'), -1, '海报按钮内不得有短评文字');
    assert.strictEqual(poster.textContent.indexOf('Switch'), -1, '海报按钮内不得有平台文字');
    assert.strictEqual(poster.textContent.indexOf('img src=x'), -1, '海报按钮内不得有名称文字');
    return '卡片单子节点，海报零文字，详情全部交给弹窗';
  });

  await check('R14：名称经 escapeHtml 写入 aria-label，注入串不生成真实元素', () => {
    const cardHtml = capturedRender(sampleItems[0]);
    const wrapper = browser.documentStub.createElement('div');
    wrapper.innerHTML = cardHtml;
    const card = wrapper.firstElementChild;
    assert.ok(cardHtml.includes('&lt;img src=x onerror=alert(1)&gt;'), 'aria-label 必须转义');
    assert.ok(cardHtml.includes('查看游戏信息'));
    assert.ok(!cardHtml.includes('<script>'), '不得出现真实 script 标签');
    assert.strictEqual(card.querySelectorAll('[onerror]').length, 0);
    assert.strictEqual(card.querySelectorAll('script').length, 0);
  });

  await check('R17：外链不进卡片，只在弹窗中按条件渲染', () => {
    const withLink = capturedRender(sampleItems[0]);
    const noLink = capturedRender(Object.assign({}, sampleItems[0], { linkUrl: '' }));
    assert.ok(!withLink.includes('class="game-link"'), '卡片不得含外链按钮');
    assert.ok(!noLink.includes('class="game-link"'));
    const source = read('assets/js/components/masonry.js');
    assert.ok(source.includes('if (item.linkUrl) {'), '弹窗应按 linkUrl 条件写入');
    assert.ok(source.includes("link.setAttribute('href', String(item.linkUrl))"));
  });

  await check('R14：外链写入弹窗时保留原值，javascript: 仍由后端拒绝', () => {
    const source = read('assets/js/components/masonry.js');
    assert.ok(!/href\s*=\s*["']javascript:/.test(source));
    const item = Object.assign({}, sampleItems[0], {
      linkUrl: 'https://example.com/?q=<script>alert(1)</script>'
    });
    const built = buildModernEngine(900, [item]);
    try {
      built.engine.openDetail(12);
      const link = built.host.querySelector('[data-popup-link]');
      assert.strictEqual(link.getAttribute('href'), item.linkUrl);
      assert.strictEqual(link.getAttribute('rel'), 'noopener noreferrer');
    } finally {
      built.engine.destroy();
    }
  });

  section('数据层与校验（真实 gameService.js + stub db + 真实 linkService/sanitize-html）');

  const queries = [];
  let nextQueryResult = [[]];
  const dbStub = {
    query(sql, params) {
      queries.push({ sql, params });
      return Promise.resolve(nextQueryResult);
    }
  };
  const realErrors = loadCjs('server/errors.js', { './logger': { error() {}, warn() {} } });
  const realLinkService = loadCjs('server/services/linkService.js', { '../db': dbStub, '../errors': realErrors });
  const gameService = loadCjs('server/services/gameService.js', {
    '../db': dbStub,
    '../errors': realErrors,
    './linkService': realLinkService,
    'sanitize-html': require('sanitize-html')
  });

  await check('toDto 只输出 8 字段、无时间戳、platforms JSON 解析', () => {
    const dto = gameService.toDto({
      id: '12',
      name: '游戏名',
      platforms: '["PC","Switch"]',
      cover_url: '/uploads/games/a.jpg',
      cover_width: '600',
      cover_height: '900',
      review: '短评',
      link_url: 'https://example.com',
      created_at: '2026-01-01',
      updated_at: '2026-01-02',
      sort_order: 3
    });
    assert.deepStrictEqual(Object.keys(dto), [
      'id', 'name', 'platforms', 'coverUrl', 'coverWidth', 'coverHeight', 'review', 'linkUrl'
    ]);
    assert.deepStrictEqual(Array.from(dto.platforms), ['PC', 'Switch']);
    assert.strictEqual(dto.id, 12);
    assert.deepStrictEqual(Array.from(gameService.toDto({ id: 1, platforms: null }).platforms), []);
    assert.deepStrictEqual(Array.from(gameService.toDto({ id: 1, platforms: '坏数据' }).platforms), []);
  });

  await check('前后端平台枚举逐字一致（8 项固定顺序）', () => {
    const expected = ['PC', 'Switch', 'PS5', 'PS4', 'Xbox', '手机', 'GBA', '其他'];
    assert.deepStrictEqual(Array.from(gameService.PLATFORMS), expected);
    const front = loadEsm('assets/js/gamePlatforms.js');
    assert.deepStrictEqual(Array.from(front.PLATFORMS), expected);
    assert.deepStrictEqual(Object.keys(front.PLATFORM_LABELS), expected);
  });

  await check('非法平台 / 空名称 / javascript: 外链被拒且中文报错', () => {
    const base = { name: '游戏', platforms: [], coverUrl: '', review: '', linkUrl: '' };
    assert.ok(captureErrorMessage(() => gameService.normalize(Object.assign({}, base, { platforms: ['PS6'] }))).includes('平台选项不合法'));
    assert.ok(captureErrorMessage(() => gameService.normalize(Object.assign({}, base, { platforms: 'PC' }))).includes('平台选项不合法'));
    assert.ok(captureErrorMessage(() => gameService.normalize(Object.assign({}, base, { name: '  ' }))).includes('名称不能为空'));
    assert.ok(captureErrorMessage(() => gameService.normalize(Object.assign({}, base, { linkUrl: 'javascript:alert(1)' }))).includes('外链需以 http(s):// 开头'));
    assert.ok(captureErrorMessage(() => gameService.normalize(Object.assign({}, base, { linkUrl: 'http://127.0.0.1/x' }))).includes('内网'));
    assert.deepStrictEqual(Array.from(gameService.normalize(Object.assign({}, base, { platforms: ['PC', 'PC', 'GBA'] })).platforms), ['PC', 'GBA']);
  });

  await check('封面协议白名单：/uploads/ 与 http(s) 通过，其它全部拒绝', () => {
    assert.strictEqual(gameService.normalizeCover('/uploads/games/a.webp'), '/uploads/games/a.webp');
    assert.strictEqual(gameService.normalizeCover('https://example.com/a.jpg'), 'https://example.com/a.jpg');
    ['file:///etc/passwd', '/etc/passwd', '/uploads/a.exe', '/uploads/../evil.jpg', 'javascript:alert(1)', 'https://'].forEach((value) => {
      assert.ok(captureErrorMessage(() => gameService.normalizeCover(value)).includes('封面地址不合法'), value);
    });
  });

  await check('短评 sanitize-html allowedTags:[] 纯文本化 + 500 字截断', () => {
    const clean = gameService.plainText('<script>alert(1)</script><b>短评</b>');
    assert.ok(!clean.includes('<') && !clean.includes('>'), clean);
    assert.ok(clean.includes('短评'), clean);
    assert.strictEqual(gameService.plainText('长'.repeat(600)).length, 500);
  });

  await check('尺寸 clamp 到 0..65535 且四舍五入', () => {
    assert.strictEqual(gameService.dimension(70000), 65535);
    assert.strictEqual(gameService.dimension(-8), 0);
    assert.strictEqual(gameService.dimension('abc'), 0);
    assert.strictEqual(gameService.dimension(12.6), 13);
  });

  await check('CRUD 全部 SQL 参数化，无字符串拼接注入', async () => {
    queries.length = 0;
    const payload = {
      name: 'SQLI_MARK',
      platforms: ['PC', 'Switch'],
      coverUrl: '/uploads/games/a.jpg',
      coverWidth: 600,
      coverHeight: 900,
      review: '短评',
      linkUrl: 'https://example.com/game'
    };
    nextQueryResult = [{ insertId: 99 }];
    const created = await gameService.create(payload);
    assert.strictEqual(created.id, 99);
    assert.strictEqual(created.name, 'SQLI_MARK');
    const insert = queries[0];
    assert.ok(insert.sql.includes('INSERT INTO game_record'));
    assert.strictEqual((insert.sql.match(/\?/g) || []).length, 8);
    assert.ok(!insert.sql.includes('SQLI_MARK'));
    assert.strictEqual(insert.params[0], 'SQLI_MARK');
    assert.strictEqual(insert.params[1], '["PC","Switch"]');

    queries.length = 0;
    nextQueryResult = [{ affectedRows: 1 }];
    await gameService.update(7, payload);
    const update = queries[0];
    assert.ok(update.sql.includes('UPDATE game_record SET'));
    assert.strictEqual((update.sql.match(/\?/g) || []).length, 8);
    assert.ok(!update.sql.includes('SQLI_MARK'));
    assert.strictEqual(update.params[7], 7);

    queries.length = 0;
    nextQueryResult = [{ affectedRows: 1 }];
    await gameService.remove(7);
    assert.ok(queries[0].sql.includes('DELETE FROM game_record WHERE id = ?'));
    assert.deepStrictEqual(Array.from(queries[0].params), [7]);

    nextQueryResult = [{ affectedRows: 0 }];
    const updateErr = await captureReject(() => gameService.update(8, payload));
    const deleteErr = await captureReject(() => gameService.remove(8));
    assert.ok(updateErr.includes('游戏记录不存在'), updateErr);
    assert.ok(deleteErr.includes('游戏记录不存在'), deleteErr);
    return 'INSERT/UPDATE/DELETE 均 ? 绑定';
  });

  await check('list 默认不含 sortOrder，后台 list(true) 附带 sortOrder', async () => {
    nextQueryResult = [[{ id: 1, name: 'a', platforms: '[]', sort_order: 5 }]];
    const front = await gameService.list();
    const admin = await gameService.list(true);
    assert.ok(!Object.prototype.hasOwnProperty.call(front[0], 'sortOrder'));
    assert.strictEqual(admin[0].sortOrder, 5);
    assert.ok(queries[queries.length - 1].sql.includes('ORDER BY sort_order ASC, id ASC'));
  });

  section('R16 迁移与 schema 一致性');

  const migrationSql = read('sql/migrations/2026-12-01-game-topic.sql');
  const schemaSql = read('sql/schema.sql');
  const seedSql = read('sql/seed.sql');

  function ddlColumns(sql, table) {
    const match = new RegExp('CREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+' + table + '\\s*\\(([\\s\\S]*?)\\)\\s*ENGINE=', 'i').exec(sql);
    assert.ok(match, '未找到 ' + table + ' 的 DDL');
    const names = [];
    const columnRe = /(?:^|[,(])\s*([a-z_][a-z0-9_]*)\s+(BIGINT|VARCHAR|JSON|SMALLINT|DATETIME|INT|TEXT)/gim;
    let column;
    while ((column = columnRe.exec(match[1]))) names.push(column[1].toLowerCase());
    return names;
  }

  await check('迁移脚本使用 information_schema + PREPARE/EXECUTE/DEALLOCATE 幂等结构', () => {
    assert.ok(migrationSql.includes('information_schema.TABLES'));
    assert.ok(migrationSql.includes('TABLE_SCHEMA = DATABASE()'));
    assert.ok(migrationSql.includes("TABLE_NAME = 'game_record'"));
    assert.ok(/PREPARE\s+stmt\s+FROM\s+@ddl/i.test(migrationSql));
    assert.ok(/EXECUTE\s+stmt/i.test(migrationSql));
    assert.ok(/DEALLOCATE\s+PREPARE\s+stmt/i.test(migrationSql));
    assert.ok(migrationSql.includes('CREATE TABLE IF NOT EXISTS game_record'));
  });

  await check('specialLinks 只在 [] / 空串 / null 时注入，不覆盖已配置值', () => {
    assert.ok(migrationSql.includes("UPDATE config"));
    assert.ok(migrationSql.includes("cfg_key = 'specialLinks'"));
    assert.ok(migrationSql.includes("value IN ('[]', '', 'null')"));
    assert.ok(migrationSql.includes('[{"name":"游戏","url":"/topics/game"}]'));
    assert.ok(seedSql.includes("('specialLinks',    '[{\"name\":\"游戏\",\"url\":\"/topics/game\"}]'"));
    const updates = migrationSql.match(/UPDATE\s+config[\s\S]*?;/gi) || [];
    assert.strictEqual(updates.length, 1, '应只有一条 UPDATE config');
    assert.ok(updates[0].includes("value IN ('[]', '', 'null')"), '不得无条件覆盖已配置的 specialLinks');
  });

  await check('schema.sql 表数注释为 11 且 game_record DDL 与迁移字段一致', () => {
    assert.ok(schemaSql.includes('11 张物理表'));
    const migrationColumns = ddlColumns(migrationSql, 'game_record');
    const schemaColumns = ddlColumns(schemaSql, 'game_record');
    assert.deepStrictEqual(schemaColumns, migrationColumns);
    const required = ['id', 'name', 'platforms', 'cover_url', 'cover_width', 'cover_height', 'review', 'link_url', 'sort_order', 'created_at', 'updated_at'];
    required.forEach((column) => assert.ok(migrationColumns.includes(column), column));
    assert.strictEqual(migrationColumns.length, required.length);
    return required.length + ' 个字段一致';
  });

  await check('DDL 无评分/状态/时长/业务日期越界字段', () => {
    const ddl = ddlColumns(migrationSql, 'game_record').join(',');
    assert.ok(!/\b(score|rating|status|duration|play_time|played_at|date)\b/.test(ddl), ddl);
  });

  section('R1/R9 路由、入口与后台（真实文件 + vm）');

  const mainSource = read('assets/js/main.js');
  const topicsSource = read('assets/js/views/topics.js');
  const adminSource = read('assets/js/admin.js');
  const manageSource = read('assets/js/views/admin/manage.js');
  const adminRoutesSource = read('server/routes/admin.js');
  const routeIndexSource = read('server/routes/index.js');
  const menuSource = read('assets/js/components/menu.js');
  const uploadSource = read('server/upload.js');

  await check('/topics 改用 createTopics，/topics/game 注册为站点路由', () => {
    assert.ok(mainSource.includes("import createGameTopics from './views/gameTopics.js';"));
    assert.ok(mainSource.includes("router.register('/topics', createTopics, 'site');"));
    assert.ok(mainSource.includes("router.register('/topics/game', createGameTopics, 'site');"));
  });

  await check('专题列表：【游戏】入口卡 data-link，影视库占位不可点', () => {
    moduleOverrides.set('assets/js/motion.js', { default: browser.motionStub });
    moduleCache.delete('assets/js/views/topics.js');
    const topics = loadEsm('assets/js/views/topics.js');
    const html = topics.default().render();
    assert.ok(html.includes('href="/topics/game" data-link'));
    assert.ok(html.includes('>游戏</b>'));
    assert.ok(html.includes('is-disabled') && html.includes('影视库'));
    const wrapper = browser.documentStub.createElement('div');
    wrapper.innerHTML = html;
    const movie = wrapper.querySelectorAll('.topic-card.is-disabled')[0];
    assert.ok(movie);
    assert.strictEqual(movie.getAttribute('href'), null, '影视库不得可点');
  });

  await check('菜单逻辑零改动且仍由 specialLinks 驱动；公开路由挂载 /games，无鉴权', () => {
    assert.ok(gitDiffEmpty('assets/js/components/menu.js'));
    assert.ok(menuSource.includes('config.specialLinks') || menuSource.includes('specialLinks'));
    assert.ok(menuSource.includes("column('SPECIAL', specials.length"));
    assert.ok(menuSource.includes('specials.map((item) => ({ label: item.name || item.label, url: item.url || \'/\' }))'));
    assert.ok(routeIndexSource.includes("router.use('/games', games);"));
    const gamesRoute = read('server/routes/games.js');
    assert.ok(gamesRoute.includes("router.get('/'"));
    assert.ok(!/requireAuth|auth\./.test(gamesRoute), '公开路由不得鉴权');
    assert.ok(gamesRoute.includes('gameService.list()'));
  });

  await check('后台 MENU 游戏项 + /admin/games 路由 + requireAuth 覆盖 CRUD', () => {
    assert.ok(adminSource.includes("{ key: 'games', label: '游戏管理', en: 'GAMES', href: '/admin/games' }"));
    assert.ok(adminSource.includes("register('/admin/games', guarded(createManage, 'games'), 'admin')"));
    assert.ok(adminRoutesSource.includes('router.use(auth.requireAuth)'));
    ['router.get(\'/games\'', 'router.post(\'/games\'', "router.put('/games/:id'", "router.delete('/games/:id'"].forEach((snippet) => {
      assert.ok(adminRoutesSource.includes(snippet), snippet);
    });
  });

  await check('manage.js：sectionOf/titles/loadGames/gamesHtml/bindGames 与刷新齐全', () => {
    assert.ok(manageSource.includes("path.indexOf('/admin/games') === 0"));
    assert.ok(manageSource.includes("games: '游戏管理'"));
    ['async function loadGames()', 'function gamesHtml(data)', 'function bindGames()'].forEach((snippet) => {
      assert.ok(manageSource.includes(snippet), snippet);
    });
    assert.ok(manageSource.includes("api.get('/api/admin/games')"));
    assert.ok(manageSource.includes("'/api/admin/upload/image'") && manageSource.includes("'games'"));
    assert.ok(manageSource.includes('删除后无法恢复，确认删除？'));
    assert.ok(manageSource.includes("section === 'games'") && manageSource.includes('bindGames()'));
    assert.ok(manageSource.includes('refresh()'));
  });

  await check('封面尺寸在浏览器端 Image.onload 采集，走现有上传端点（5MB + 魔数校验未改）', () => {
    assert.ok(manageSource.includes('naturalWidth') && manageSource.includes('naturalHeight'));
    assert.ok(manageSource.includes('URL.createObjectURL'));
    assert.ok(manageSource.includes('gameCoverWidth') && manageSource.includes('gameCoverHeight'));
    assert.ok(manageSource.includes("api.upload('/api/admin/upload/image'"));
    assert.ok(gitDiffEmpty('server/upload.js'));
    const configSource = read('server/config.js');
    assert.ok(configSource.includes("readInt('UPLOAD_MAX_MB', 5, 1) * 1024 * 1024"));
    assert.ok(uploadSource.includes('detectImageExt'));
    assert.ok(uploadSource.includes('图片扩展名与实际格式不符'));
    assert.ok(uploadSource.includes('limits: { fileSize: config.upload.maxBytes, files: 1 }'));
  });

  section('R15/R18 护栏与静态检查');

  await check('package.json / package-lock.json / upload.js / index.html / menu.js  git diff 为空', () => {
    ['package.json', 'package-lock.json', 'server/upload.js', 'index.html', 'assets/js/components/menu.js'].forEach((file) => {
      assert.ok(gitDiffEmpty(file), file + ' 被改动');
    });
  });

  await check('新增/改动实现代码中无模拟器/ROM/wasm/存档/评分/状态/时长/筛选/排序', () => {
    const status = git(['status', '--porcelain']);
    const targets = status.split('\n').map((line) => line.slice(3)).filter((file) => /\.(js|css|sql|html|json)$/.test(file));
    const forbidden = /模拟器|\bROM\b|wasm|存档|评分|星级|游玩状态|时长|筛选条|排序控件|emulator|saveData|\bscore\b|\brating\b|\bduration\b/gi;
    const hits = [];
    targets.forEach((file) => {
      const isNew = file.startsWith('assets/js/components/masonry.js')
        || file.startsWith('assets/js/gamePlatforms.js')
        || file.startsWith('assets/js/views/gameTopics.js')
        || file.startsWith('server/services/gameService.js')
        || file.startsWith('server/routes/games.js')
        || file.startsWith('sql/migrations/2026-12-01-game-topic.sql');
      const lines = isNew ? read(file).split('\n') : git(['diff', '--unified=0', '--', file]).split('\n').filter((line) => line.charAt(0) === '+' && line.indexOf('+++') !== 0);
      lines.forEach((line, index) => {
        const match = forbidden.exec(line);
        if (match) hits.push(file + ':' + (index + 1) + ' ' + match[0]);
        forbidden.lastIndex = 0;
      });
    });
    assert.deepStrictEqual(hits, []);
    return '扫描 ' + targets.length + ' 个改动实现文件';
  });

  await check('新增 JS 无注释残留（词法扫描，字符串内 // 不计）', () => {
    const files = [
      'assets/js/components/masonry.js',
      'assets/js/gamePlatforms.js',
      'assets/js/views/gameTopics.js',
      'assets/js/views/topics.js',
      'server/routes/games.js',
      'server/services/gameService.js'
    ];
    const hits = [];
    files.forEach((file) => {
      const lines = read(file).split('\n');
      lines.forEach((line, index) => {
        let inSingle = false;
        let inDouble = false;
        let inTemplate = false;
        for (let pos = 0; pos < line.length; pos += 1) {
          const char = line.charAt(pos);
          if (char === '\\') { pos += 1; continue; }
          const next = line.charAt(pos + 1);
          if (char === "'" && !inDouble && !inTemplate) inSingle = !inSingle;
          if (char === '"' && !inSingle && !inTemplate) inDouble = !inDouble;
          if (char === '`' && !inSingle && !inDouble) inTemplate = !inTemplate;
          if (!inSingle && !inDouble && !inTemplate && char === '/' && next === '/') hits.push(file + ':' + (index + 1));
        }
      });
    });
    assert.deepStrictEqual(hits, []);
  });

  await check('本轮 4 文件新行为标记齐全；后端/数据库/配置 diff 无海报改造痕迹', () => {
    const markers = {
      'assets/js/components/masonry.js': ['POSTER_MAX_HEIGHT', 'POPUP_WIDTH', 'POPUP_MAX_HEIGHT',
        'displayHeight', 'displayWidth', 'positionPopup', 'openDetail', 'closeDetail', 'data-popup-leader'],
      'assets/js/views/gameTopics.js': ['class="game-card"', 'data-poster', 'aria-expanded="false"',
        'class="game-poster__frame"'],
      'assets/css/components.css': ['max-width: 100%', 'object-fit: contain', '--game-popup-width',
        '.game-popup__card', '.game-popup__leader-path', '.game-popup__close'],
      'assets/css/motion.css': ['gamePopupIn', 'gameLineIn', 'prefers-reduced-motion']
    };
    Object.keys(markers).forEach((file) => {
      const source = read(file);
      markers[file].forEach((marker) => assert.ok(source.includes(marker), file + ' 缺少标记 ' + marker));
    });
    const guardedDiff = git(['diff', '--unified=0', '--', 'server', 'sql', 'server.js', 'package.json', 'index.html']);
    assert.ok(!/poster|overlay|expandedWidth|game-poster|displayHeight/i.test(guardedDiff),
      '后端/数据库/配置不应包含本轮海报改造痕迹');
    return '4 文件标记齐全，受保护目录 diff 无本轮痕迹';
  });

  await check('本轮 4 文件 JS/CSS 无注释残留（CSS 词法扫描）', () => {
    ['assets/css/components.css', 'assets/css/motion.css'].forEach((file) => {
      assert.strictEqual(read(file).indexOf('/*'), -1, file + ' 含 CSS 注释残留');
    });
    return 'components.css / motion.css 零注释';
  });

  await check('Node16 语法兼容静态扫描（本轮 4 文件，无 Node18+ API）', () => {
    const files = ['assets/js/components/masonry.js', 'assets/js/views/gameTopics.js'];
    const banned = [
      /\bObject\s*\.\s*hasOwn\s*\(/, /\bstructuredClone\s*\(/, /\.replaceAll\s*\(/,
      /\.at\s*\(\s*-?\d+\s*\)/, /\bimport\.meta\b/, /\busing\s+[A-Za-z_$]/, /\bsatisfies\b/
    ];
    const hits = [];
    files.forEach((file) => {
      read(file).split('\n').forEach((line, index) => {
        banned.forEach((pattern) => { if (pattern.test(line)) hits.push(file + ':' + (index + 1)); });
      });
    });
    assert.deepStrictEqual(hits, []);
    return '2 个新 JS 未使用 Node18+ API；ESM 语法由 npm run verify 的 node --check 覆盖';
  });

  await check('npm run verify FAIL=0（SKIP 项单独记录为覆盖边界）', () => {
    const output = execFileSync('npm', ['run', 'verify'], {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 1024 * 1024,
      shell: process.platform === 'win32'
    });
    const summary = /PASS=(\d+)\s+SKIP=(\d+)\s+FAIL=(\d+)/.exec(output);
    assert.ok(summary, '未找到 verify 汇总');
    assert.strictEqual(Number(summary[3]), 0);
    return 'PASS=' + summary[1] + ' SKIP=' + summary[2] + ' FAIL=' + summary[3];
  });

  const passed = results.filter((entry) => entry.ok).length;
  console.log('\n========== QA 汇总 ==========');
  console.log('断言总数=' + results.length + ' 通过=' + passed + ' 失败=' + failures);
  if (failures) {
    results.filter((entry) => !entry.ok).forEach((entry) => console.log('[FAIL] ' + entry.name + ' :: ' + entry.detail));
  }
  process.exitCode = failures ? 1 : 0;
}

main().catch((err) => {
  console.error('QA 脚本异常:', err && err.stack ? err.stack : err);
  process.exitCode = 2;
});
