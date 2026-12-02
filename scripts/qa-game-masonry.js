'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const MASONRY_FILE = path.join(ROOT, 'assets/js/components/masonry.js');
const SOURCE = fs.readFileSync(MASONRY_FILE, 'utf8');
const VOID_TAGS = { img: true, br: true, input: true, path: true, circle: true };

let passed = 0;
let failed = 0;

function ok(name, detail) {
  passed += 1;
  console.log('  [PASS] ' + name + (detail ? ' :: ' + detail : ''));
}

function bad(name, err) {
  failed += 1;
  console.error('  [FAIL] ' + name + ' :: ' + (err && err.message ? err.message : String(err)));
}

async function check(name, fn) {
  try {
    const detail = await fn();
    ok(name, detail);
  } catch (err) {
    bad(name, err);
  }
}

function createStyle() {
  const style = {};
  style.setProperty = function setProperty(name, value) { style[name] = String(value); };
  style.removeProperty = function removeProperty(name) { delete style[name]; };
  style.getPropertyValue = function getPropertyValue(name) { return style[name] || ''; };
  return style;
}

function parseAttributes(text, node) {
  const re = /([:\w-]+)(?:\s*=\s*"([^"]*)"|\s*=\s*'([^']*)')?/g;
  let match = re.exec(text);
  while (match) {
    const name = match[1];
    const value = match[2] !== undefined ? match[2] : (match[3] !== undefined ? match[3] : '');
    node.setAttribute(name, value);
    match = re.exec(text);
  }
}

function matches(node, selector) {
  const attr = /^([a-zA-Z][\w-]*)?\[([\w-]+)(?:=["']?([^\]"']*)["']?)?\]$/.exec(selector);
  if (attr) {
    if (attr[1] && node.tagName !== attr[1].toUpperCase()) return false;
    if (!Object.prototype.hasOwnProperty.call(node.attributes, attr[2])) return false;
    if (attr[3] === undefined) return true;
    return node.getAttribute(attr[2]) === attr[3];
  }
  if (selector.charAt(0) === '.') return node.classList.contains(selector.slice(1));
  return node.tagName === selector.toUpperCase();
}

function queryNodes(root, selector) {
  const result = [];
  function walk(node) {
    node.children.forEach((child) => {
      if (matches(child, selector)) result.push(child);
      walk(child);
    });
  }
  walk(root);
  return result;
}

function createNode(tag, doc) {
  const node = {
    tagName: String(tag).toUpperCase(),
    className: '',
    children: [],
    parentNode: null,
    attributes: {},
    style: createStyle(),
    hidden: false,
    textContent: '',
    offsetLeft: 0,
    offsetTop: 0,
    offsetWidth: 0,
    offsetHeight: 0
  };
  node.classList = {
    add(name) {
      const values = node.className.split(/\s+/).filter(Boolean);
      if (values.indexOf(name) === -1) values.push(name);
      node.className = values.join(' ');
    },
    remove(name) {
      node.className = node.className.split(/\s+/).filter(Boolean)
        .filter((value) => value !== name).join(' ');
    },
    contains(name) {
      return node.className.split(/\s+/).filter(Boolean).indexOf(name) !== -1;
    }
  };
  node.setAttribute = function setAttribute(name, value) {
    node.attributes[name] = String(value);
    if (name === 'class') node.className = String(value);
  };
  node.getAttribute = function getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(node.attributes, name) ? node.attributes[name] : null;
  };
  node.removeAttribute = function removeAttribute(name) { delete node.attributes[name]; };
  node.appendChild = function appendChild(child) {
    child.parentNode = node;
    node.children.push(child);
    return child;
  };
  node.querySelector = function querySelector(selector) { return queryNodes(node, selector)[0] || null; };
  node.querySelectorAll = function querySelectorAll(selector) { return queryNodes(node, selector); };
  node.closest = function closest(selector) {
    let current = node;
    while (current && current !== doc) {
      if (matches(current, selector)) return current;
      current = current.parentNode;
    }
    return null;
  };
  node.addEventListener = function addEventListener(type, handler) {
    if (!node.listeners) node.listeners = {};
    if (!node.listeners[type]) node.listeners[type] = [];
    node.listeners[type].push(handler);
  };
  node.removeEventListener = function removeEventListener(type, handler) {
    if (!node.listeners || !node.listeners[type]) return;
    node.listeners[type] = node.listeners[type].filter((entry) => entry !== handler);
  };
  node.dispatchEvent = function dispatchEvent(type, event) {
    const list = node.listeners && node.listeners[type] ? node.listeners[type].slice() : [];
    const payload = event || { target: node };
    list.forEach((handler) => handler(payload));
    if (node !== doc) doc.dispatchEvent(type, payload);
  };
  node.getBoundingClientRect = function getBoundingClientRect() {
    return {
      left: node.offsetLeft,
      top: node.offsetTop,
      right: node.offsetLeft + node.offsetWidth,
      bottom: node.offsetTop + node.offsetHeight,
      width: node.offsetWidth,
      height: node.offsetHeight
    };
  };
  Object.defineProperty(node, 'firstElementChild', {
    get() { return node.children[0] || null; }
  });
  Object.defineProperty(node, 'innerHTML', {
    get() { return node.children.map((child) => child.outerHtml || '').join(''); },
    set(html) {
      node.children = [];
      const stack = [node];
      const re = /<(\/)?([a-zA-Z][\w-]*)([^>]*)>|([^<]+)/g;
      let match = re.exec(String(html));
      while (match) {
        if (match[4] !== undefined) {
          const text = match[4].trim();
          if (text && stack.length > 1) stack[stack.length - 1].textContent += text;
          match = re.exec(String(html));
          continue;
        }
        const tag = match[2].toLowerCase();
        if (match[1] === '/') {
          if (stack.length > 1) stack.pop();
        } else {
          const child = doc.createElement(tag);
          parseAttributes(match[3] || '', child);
          stack[stack.length - 1].appendChild(child);
          if (!VOID_TAGS[tag] && match[0].slice(-2) !== '/>') stack.push(child);
        }
        match = re.exec(String(html));
      }
    }
  });
  return node;
}

function createBrowser() {
  const doc = {
    children: [],
    listeners: {},
    closest() { return null; },
    createElement(tag) { return createNode(tag, doc); },
    appendChild(node) { node.parentNode = doc; doc.children.push(node); return node; },
    addEventListener(type, handler) {
      if (!doc.listeners[type]) doc.listeners[type] = [];
      doc.listeners[type].push(handler);
    },
    removeEventListener(type, handler) {
      if (!doc.listeners[type]) return;
      doc.listeners[type] = doc.listeners[type].filter((entry) => entry !== handler);
    },
    dispatchEvent(type, event) {
      const list = (doc.listeners[type] || []).slice();
      const payload = event || { target: doc };
      list.forEach((handler) => handler(payload));
    },
    listenerCount(type) { return (doc.listeners[type] || []).length; }
  };
  const timers = [];
  let timerId = 0;
  const win = {
    addEventListener() {},
    removeEventListener() {},
    setTimeout(fn, delay) {
      timerId += 1;
      timers.push({ id: timerId, delay: delay || 0, fn });
      return timerId;
    },
    clearTimeout(id) {
      for (let index = timers.length - 1; index >= 0; index -= 1) {
        if (timers[index].id === id) timers.splice(index, 1);
      }
    }
  };
  function ResizeObserverStub(callback) {
    this.callback = callback;
    this.disconnectCount = 0;
  }
  ResizeObserverStub.prototype.observe = function observe() {};
  ResizeObserverStub.prototype.disconnect = function disconnect() { this.disconnectCount += 1; };
  ResizeObserverStub.prototype.trigger = function trigger(width) {
    this.callback([{ contentRect: { width } }]);
  };
  return {
    documentStub: doc,
    windowStub: win,
    ResizeObserverStub,
    tick(delay) {
      const due = timers.filter((timer) => timer.delay <= delay);
      due.forEach((timer) => {
        const index = timers.indexOf(timer);
        if (index !== -1) timers.splice(index, 1);
        timer.fn();
      });
    },
    pending() { return timers.length; }
  };
}

function loadModule(browser) {
  let code = SOURCE
    .replace(/^import[^\n]*\n/gm, '')
    .replace(/^export\s+default[^\n]*\n/gm, '')
    .replace(/^export\s+/gm, '');
  code += '\n__exports = { createMasonry, GAP, POSTER_MAX_WIDTH, POSTER_MAX_HEIGHT, displayWidth, displayHeight };\n';
  const sandbox = Object.assign({}, browser, {
    __exports: null,
    document: browser.documentStub,
    window: browser.windowStub,
    ResizeObserver: browser.ResizeObserverStub,
    MotionKit: { stagger() {}, observeList() { return () => {}; } }
  });
  vm.runInNewContext(code, sandbox, { filename: MASONRY_FILE });
  return sandbox.__exports;
}

function renderCard(item) {
  return '<article class="game-card" data-id="' + item.id + '">'
    + '<button class="game-poster" data-poster aria-expanded="false">'
    + '<span class="game-poster__frame"><img data-cover></span></button></article>';
}

function makeItems() {
  return [
    { id: 1, name: 'wide', coverUrl: '/w.jpg', coverWidth: 1200, coverHeight: 200 },
    { id: 2, name: 'tall', coverUrl: '/t.jpg', coverWidth: 200, coverHeight: 1200 },
    { id: 3, name: 'small', coverUrl: '/s.jpg', coverWidth: 60, coverHeight: 40 },
    { id: 4, name: 'square', coverUrl: '/q.jpg', coverWidth: 100, coverHeight: 100 }
  ];
}

function buildEngine(mod, browser, width, items) {
  const host = browser.documentStub.createElement('div');
  host.className = 'game-masonry';
  host.clientWidth = width;
  browser.documentStub.appendChild(host);
  const engine = mod.createMasonry(host);
  engine.setItems(items || makeItems(), renderCard);
  return { host, engine, observer: browser.observers[browser.observers.length - 1] };
}

function placements(host) {
  return queryNodes(host, '.game-card').map((card) => ({
    id: Number(card.getAttribute('data-id')),
    left: parseInt(card.style.left, 10),
    top: parseInt(card.style.top, 10),
    width: parseInt(card.style.width, 10),
    height: parseInt(card.style.height, 10)
  }));
}

function functionBody(source, name) {
  const start = source.indexOf('function ' + name + '(');
  const next = source.indexOf('\n  function ', start + 1);
  return source.slice(start, next === -1 ? source.length : next);
}

async function main() {
  console.log('=== 紧凑瀑布流 QA（真实 masonry.js + mock DOM） ===');
  const browser = createBrowser();
  const observers = [];
  const OriginalObserver = browser.ResizeObserverStub;
  browser.ResizeObserverStub = function TrackedObserver(callback) {
    OriginalObserver.call(this, callback);
    observers.push(this);
  };
  browser.ResizeObserverStub.prototype = OriginalObserver.prototype;
  browser.observers = observers;
  const mod = loadModule(browser);

  await check('C1：固定 6 列、GAP 10、无任何宽度/高度上限', () => {
    assert.strictEqual(mod.GAP, 10);
    assert.ok(mod.GAP < 14);
    assert.strictEqual(mod.POSTER_MAX_WIDTH, 0);
    assert.strictEqual(mod.POSTER_MAX_HEIGHT, 0);
    assert.strictEqual(mod.displayWidth(3, 500), 500);
    assert.strictEqual(mod.displayHeight(3, 300), 900);
    assert.ok(/COLUMN_COUNT\s*=\s*6/.test(SOURCE), '必须固定 6 列');
    assert.ok(!/function columnCountFor/.test(SOURCE), '不得保留响应式列数判断');
    return 'COLUMN_COUNT=6 GAP=' + mod.GAP + ' CAP=0/0';
  });

  await check('C2：固定 6 列列内等宽，极端竖图按原比例不封顶', () => {
    const built = buildEngine(mod, browser, 900);
    try {
      const actual = placements(built.host);
      const byId = (id) => actual.filter((entry) => entry.id === id)[0];
      [1, 2, 3, 4].forEach((id) => {
        assert.strictEqual(byId(id).width, 141, '所有卡片宽度必须等于固定 6 列列宽');
      });
      assert.strictEqual(byId(1).height, 24);
      assert.strictEqual(byId(2).height, 846, '极端竖图高度按原比例放大且不封顶');
      assert.strictEqual(byId(3).height, 94);
      assert.strictEqual(byId(4).height, 141);
      assert.ok(Math.abs(byId(2).width / byId(2).height - 1 / 6) < 0.01, '比例必须守恒');
      assert.strictEqual(parseInt(built.host.style.height, 10), 846);
      return '4 张卡片均 141 宽，tall=141x846，host=846';
    } finally {
      built.engine.destroy();
    }
  });

  await check('C3：固定 6 列、列槽间距 10px、最右边界不溢出且无居中偏移', () => {
    const many = Array.from({ length: 12 }, (unused, index) => ({
      id: index + 1, name: 'sq' + index, coverUrl: '/s.jpg', coverWidth: 100, coverHeight: 100
    }));
    const built = buildEngine(mod, browser, 900, many);
    try {
      const actual = placements(built.host);
      const lefts = Array.from(new Set(actual.map((entry) => entry.left))).sort((a, b) => a - b);
      assert.deepStrictEqual(lefts, [0, 151, 302, 453, 604, 755], '必须固定 6 列等宽');
      for (let index = 1; index < lefts.length; index += 1) {
        assert.strictEqual(lefts[index] - (lefts[index - 1] + 141), 10);
      }
      assert.ok(Math.max.apply(null, actual.map((entry) => entry.left + entry.width)) <= 900);
    } finally {
      built.engine.destroy();
    }

    const sample = buildEngine(mod, browser, 900);
    try {
      const actual = placements(sample.host);
      const byId = (id) => actual.filter((entry) => entry.id === id)[0];
      assert.strictEqual(byId(1).left, 0);
      assert.strictEqual(byId(2).left, 151);
      assert.strictEqual(byId(3).left, 302);
      assert.strictEqual(byId(4).left, 453, '最短列优先落到第 4 列且不得居中偏移');
      return '列槽 0/151/302/453/604/755，间距 10px，卡片左对齐';
    } finally {
      sample.engine.destroy();
    }
  });

  await check('C4：relayout 与 applyFrameHeights 共用 packItems 口径，onload 校正后两次几何一致', () => {
    const relayoutBody = functionBody(SOURCE, 'relayout');
    const heightsBody = functionBody(SOURCE, 'applyFrameHeights');
    const syncBody = functionBody(SOURCE, 'syncGeometry');
    assert.ok(/syncGeometry\(packItems\(/.test(relayoutBody), 'relayout 必须直接应用 packItems 结果');
    assert.ok(/syncGeometry\(packItems\(/.test(heightsBody), 'applyFrameHeights 必须直接应用 packItems 结果');
    assert.ok(!/frameSize\(placement\.item/.test(syncBody), 'syncGeometry 不得二次计算图片尺寸');

    const built = buildEngine(mod, browser, 900);
    try {
      built.engine.notifyImageReady(3, 60, 120);
      const immediate = placements(built.host);
      browser.tick(120);
      const after = placements(built.host);
      assert.deepStrictEqual(after, immediate);
      assert.strictEqual(after.filter((entry) => entry.id === 3)[0].height, 282);
      assert.strictEqual(after.filter((entry) => entry.id === 3)[0].width, 141);
      assert.strictEqual(after.filter((entry) => entry.id === 2)[0].width, 141);
      return '两处入口同步，onload 校正后常规仍 141 宽、极端竖图仍 141 宽';
    } finally {
      built.engine.destroy();
    }
  });

  await check('C6：固定 6 列下 ratio6/10 不封顶不缩窄且比例守恒', () => {
    const items = [
      { id: 1, name: 'r6', coverUrl: '/6.jpg', coverWidth: 100, coverHeight: 600 },
      { id: 2, name: 'r10', coverUrl: '/10.jpg', coverWidth: 100, coverHeight: 1000 },
      { id: 3, name: 'r3', coverUrl: '/3.jpg', coverWidth: 100, coverHeight: 300 }
    ];
    const built = buildEngine(mod, browser, 900, items);
    try {
      const actual = placements(built.host);
      const byId = (id) => actual.filter((entry) => entry.id === id)[0];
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
      assert.strictEqual(parseInt(built.host.style.height, 10), 1410);
    } finally {
      built.engine.destroy();
    }

    const narrow = buildEngine(mod, browser, 400, [items[0]]);
    try {
      const card = placements(narrow.host)[0];
      assert.deepStrictEqual([card.width, card.height, card.left], [58, 348, 0]);
      return '900px: r6=141x846 r10=141x1410 r3=141x423；400px: r6=58x348';
    } finally {
      narrow.engine.destroy();
    }
  });

  await check('C5：弹窗/Esc/外部点击、resize 重排与 destroy 清理仍工作', () => {
    const before = browser.documentStub.listenerCount('keydown');
    const built = buildEngine(mod, browser, 900);
    const popup = built.host.querySelector('[data-game-popup]');
    assert.ok(popup);
    assert.strictEqual(browser.documentStub.listenerCount('keydown'), before + 1);
    built.engine.openDetail(2);
    assert.strictEqual(popup.hidden, false);
    assert.ok(popup.querySelector('[data-popup-card]').style.left);
    assert.ok(popup.querySelector('[data-popup-path]').getAttribute('d'));
    browser.documentStub.dispatchEvent('keydown', { key: 'Escape' });
    assert.strictEqual(popup.hidden, true);
    const firstCard = built.host.querySelectorAll('.game-card')
      .filter((card) => card.getAttribute('data-id') === '1')[0];
    const poster = firstCard.querySelector('[data-poster]');
    poster.dispatchEvent('click', { target: poster });
    assert.strictEqual(popup.hidden, false);
    browser.documentStub.dispatchEvent('click', { target: browser.documentStub });
    assert.strictEqual(popup.hidden, true);

    built.engine.openDetail(1);
    const observer = observers[observers.length - 1];
    observer.trigger(600);
    assert.strictEqual(popup.hidden, true, 'resize 必须关闭弹窗');
    const resized = placements(built.host);
    assert.ok(resized.every((entry) => entry.width === 91), '600px 仍固定 6 列，列宽 91');
    const resizedTall = resized.filter((entry) => entry.id === 2)[0];
    assert.strictEqual(resizedTall.height, 546);
    assert.strictEqual(resizedTall.left, 101, '不得恢复列内居中偏移');
    assert.strictEqual(built.host.querySelectorAll('.game-card').length, 4);

    built.engine.notifyImageReady(1, 300, 150);
    assert.ok(browser.pending() > 0);
    built.engine.destroy();
    assert.strictEqual(observer.disconnectCount, 1);
    assert.strictEqual(browser.pending(), 0);
    assert.strictEqual(browser.documentStub.listenerCount('keydown'), before);
    assert.strictEqual(built.host.children.length, 0);
    browser.tick(500);
    return '弹窗 4 态 + resize 固定 6 列 + destroy 无残留';
  });

  console.log('\n========== 汇总 ==========');
  console.log('断言组=' + (passed + failed) + ' 通过=' + passed + ' 失败=' + failed);
  process.exitCode = failed ? 1 : 0;
}

main().catch((err) => {
  console.error('QA 脚本异常:', err && err.stack ? err.stack : err);
  process.exitCode = 2;
});
