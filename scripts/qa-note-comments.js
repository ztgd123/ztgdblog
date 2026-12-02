'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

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

function escapeForTest(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function makeBox() {
  return {
    hidden: true,
    htmlValue: '',
    get innerHTML() { return this.htmlValue; },
    set innerHTML(value) { this.htmlValue = String(value === null || value === undefined ? '' : value); }
  };
}

function makeCard(id, html) {
  const comments = makeBox();
  comments.hidden = /<div class="note-comments"[^>]*\shidden/.test(html);
  const attrs = { 'data-note-id': String(id), 'aria-expanded': 'false' };
  let card = null;
  const button = {
    closest(selector) {
      if (selector === '[data-comment-toggle]') return button;
      return selector === '.note' ? card : null;
    },
    getAttribute(name) { return attrs[name] === undefined ? null : attrs[name]; },
    setAttribute(name, value) { attrs[name] = String(value); }
  };
  const content = { classList: { contains() { return false; } } };
  card = {
    html,
    attrs: { 'data-note-id': String(id) },
    comments,
    button,
    getAttribute(name) { return this.attrs[name] === undefined ? null : this.attrs[name]; },
    querySelector(selector) {
      if (selector === '[data-comments]') return comments;
      if (selector === '[data-comment-toggle]') return button;
      if (selector === '[data-note-content]') return content;
      return null;
    },
    classList: { contains() { return false; } }
  };
  return card;
}

function makeEventHost() {
  return {
    listeners: {},
    addEventListener(type, fn) {
      if (!this.listeners[type]) this.listeners[type] = [];
      this.listeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      const list = this.listeners[type] || [];
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    click(target) {
      (this.listeners.click || []).forEach((fn) => fn({ target }));
    }
  };
}

function makeHarness() {
  const list = makeEventHost();
  list.htmlValue = '';
  Object.defineProperty(list, 'innerHTML', {
    get() { return this.htmlValue; },
    set(value) {
      this.htmlValue = String(value === null || value === undefined ? '' : value);
      this.cards = [];
      const re = /<article class="note" id="note-(\d+)" data-note-id="(\d+)">([\s\S]*?)<\/article>/g;
      let match = re.exec(this.htmlValue);
      while (match) {
        this.cards.push(makeCard(match[2], match[0]));
        match = re.exec(this.htmlValue);
      }
    }
  });
  list.cards = [];
  list.querySelectorAll = function querySelectorAll(selector) {
    return selector === '.note' ? this.cards : [];
  };

  const pager = makeEventHost();
  pager.htmlValue = '';
  Object.defineProperty(pager, 'innerHTML', {
    get() { return this.htmlValue; },
    set(value) { this.htmlValue = String(value === null || value === undefined ? '' : value); }
  });

  const notes = [
    { id: 1, contentHtml: '<p>第一条</p>', publishedAt: '2026-12-01T10:00:00Z', label: '随便啦' },
    { id: 2, contentHtml: '<p>第二条</p>', publishedAt: '2026-12-02T10:00:00Z', label: '' }
  ];
  const apiCalls = [];
  const commentsCalls = [];
  const api = {
    get(requestPath, query) {
      apiCalls.push({ requestPath, query });
      if (String(requestPath).indexOf('/api/notes') >= 0) {
        return Promise.resolve({ list: notes, page: 1, pages: 1, total: notes.length });
      }
      return Promise.resolve({});
    }
  };
  const Comments = {
    mount(options) {
      const record = { options, destroyed: 0 };
      commentsCalls.push(record);
      if (options && options.host) options.host.innerHTML = '<div class="comment-form">MOCK</div>';
      return {
        destroy() { record.destroyed += 1; },
        reload() {}
      };
    }
  };
  const MotionKit = {
    observeList() { return function noop() {}; },
    observeImages() { return function noop() {}; },
    stagger() {},
    expand() {}
  };
  const documentStub = {
    getElementById(id) {
      if (id === 'noteList') return list;
      if (id === 'notePager') return pager;
      return null;
    },
    querySelectorAll(selector) {
      return selector === '#noteList .note' ? list.querySelectorAll('.note') : [];
    }
  };
  const sandbox = {
    module: { exports: {} },
    api,
    Comments,
    MotionKit,
    escapeHtml: escapeForTest,
    document: documentStub,
    window: {},
    Promise,
    Number,
    String,
    Array,
    Object,
    Boolean,
    Error,
    Math,
    Date,
    JSON,
    RegExp
  };
  sandbox.exports = sandbox.module.exports;
  const source = read('assets/js/views/notes.js')
    .replace(/^import[^\n]*\n/gm, '')
    .replace('export default function createNotes', 'function createNotes')
    + '\nmodule.exports = { createNotes };';
  vm.runInNewContext(source, sandbox, { filename: 'notes-view.js' });
  return {
    view: sandbox.module.exports.createNotes(),
    list,
    pager,
    apiCalls,
    commentsCalls
  };
}

function flush() {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

section('A. 静态结构断言');

check('A1 评论按钮只有图标没有评论数', () => {
  const view = read('assets/js/views/notes.js');
  ok(view.includes('data-comment-toggle'));
  ok(view.includes('aria-label="评论"'));
  ok(view.includes('aria-expanded="false"'));
  ok(view.includes('const COMMENT_ICON'));
  ok(view.includes('<svg viewBox="0 0 24 24"'));
  ok(!view.includes('commentCount'));
  ok(!view.includes('viewCount} 阅读'));
  ok(!/评论\s*\(\s*\$?\{/.test(view));
});

check('A2 卡片内收缩容器与右下角样式', () => {
  const view = read('assets/js/views/notes.js');
  const css = read('assets/css/components.css');
  ok(view.includes('<div class="note-comments" data-comments hidden></div>'));
  ok(view.indexOf('data-comment-toggle') < view.indexOf('data-comments'));
  ok(css.includes('.note-comment-toggle {'));
  ok(css.includes('margin-left: auto'));
  ok(css.includes('.note-comments[hidden] { display: none; }'));
});

check('A3 Comments 组件签名与参数', () => {
  const component = read('assets/js/components/comments.js');
  const view = read('assets/js/views/notes.js');
  ok(component.includes('export function mount(options)'));
  ok(component.includes('const host = opts.host;'));
  ok(component.includes('destroy() {'));
  ok(view.includes("Comments.mount({"));
  ok(view.includes("targetType: 'note'"));
  ok(view.includes('targetId: Number(id)'));
});

check('A4 按需挂载与销毁链路', () => {
  const view = read('assets/js/views/notes.js');
  ok(view.includes('function openComments(card)'));
  ok(view.includes('function closeComments(card)'));
  ok(view.includes('function closeAllComments()'));
  ok(view.includes('box.innerHTML = \'\';'));
  ok(view.includes('box.hidden = true;'));
  ok(view.includes('closeAllComments();\n      state.cleanups'));
});

section('B. mock DOM 端到端');

async function asyncChecks() {
  await checkAsync('B1 首屏只渲染按钮且未挂载评论', async () => {
    const harness = makeHarness();
    await harness.view.render();
    harness.view.mount();
    await flush();
    eq(harness.list.cards.length, 2);
    eq(harness.commentsCalls.length, 0);
    harness.list.cards.forEach((card) => {
      ok(card.html.includes('data-comment-toggle'));
      ok(card.html.includes('data-comments'));
      ok(card.html.indexOf('data-comment-toggle') < card.html.indexOf('data-comments'));
      eq(card.comments.hidden, true);
      eq(card.button.getAttribute('aria-expanded'), 'false');
    });
    harness.view.destroy();
  });

  await checkAsync('B2 点击才挂载且传入正确 target', async () => {
    const harness = makeHarness();
    await harness.view.render();
    harness.view.mount();
    await flush();
    const card = harness.list.cards[0];
    harness.list.click(card.button);
    eq(harness.commentsCalls.length, 1);
    const call = harness.commentsCalls[0];
    eq(call.options.host, card.comments);
    eq(call.options.targetType, 'note');
    eq(call.options.targetId, 1);
    eq(card.comments.hidden, false);
    ok(card.comments.innerHTML.includes('MOCK'));
    eq(card.button.getAttribute('aria-expanded'), 'true');
    harness.view.destroy();
  });

  await checkAsync('B3 再点收起并销毁清空容器', async () => {
    const harness = makeHarness();
    await harness.view.render();
    harness.view.mount();
    await flush();
    const card = harness.list.cards[0];
    harness.list.click(card.button);
    harness.list.click(card.button);
    eq(harness.commentsCalls.length, 1);
    eq(harness.commentsCalls[0].destroyed, 1);
    eq(card.comments.innerHTML, '');
    eq(card.comments.hidden, true);
    eq(card.button.getAttribute('aria-expanded'), 'false');
    harness.view.destroy();
  });

  await checkAsync('B4 多卡片展开收起互不影响', async () => {
    const harness = makeHarness();
    await harness.view.render();
    harness.view.mount();
    await flush();
    const first = harness.list.cards[0];
    const second = harness.list.cards[1];
    harness.list.click(first.button);
    harness.list.click(second.button);
    eq(harness.commentsCalls.length, 2);
    eq(harness.commentsCalls[0].options.targetId, 1);
    eq(harness.commentsCalls[1].options.targetId, 2);
    harness.list.click(second.button);
    eq(harness.commentsCalls[0].destroyed, 0);
    eq(harness.commentsCalls[1].destroyed, 1);
    eq(first.comments.hidden, false);
    eq(second.comments.hidden, true);
    harness.view.destroy();
  });

  await checkAsync('B5 翻页与视图销毁清理全部实例', async () => {
    const harness = makeHarness();
    await harness.view.render();
    harness.view.mount();
    await flush();
    harness.list.click(harness.list.cards[0].button);
    harness.list.click(harness.list.cards[1].button);
    eq(harness.commentsCalls.length, 2);
    const pagerButton = {
      closest(selector) { return selector === '[data-page]' ? pagerButton : null; },
      getAttribute(name) { return name === 'data-page' ? '2' : null; }
    };
    harness.pager.click(pagerButton);
    await flush();
    eq(harness.commentsCalls[0].destroyed, 1);
    eq(harness.commentsCalls[1].destroyed, 1);
    harness.list.click(harness.list.cards[0].button);
    eq(harness.commentsCalls.length, 3);
    harness.view.destroy();
    eq(harness.commentsCalls[2].destroyed, 1);
  });
}

asyncChecks().then(() => {
  console.log('\n=== 结果 ===');
  console.log(`  PASS=${passed}  FAIL=${failed}`);
  if (failed) process.exitCode = 1;
  else console.log('说说卡片评论验收通过');
});
