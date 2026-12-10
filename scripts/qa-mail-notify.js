'use strict';












const vm = require('vm');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');

const REAL = {
  constants: 'server/services/mailConstants.js',
  templates: 'server/services/mailTemplates.js',
  replyPolicy: 'server/services/replyPolicy.js',
  mailService: 'server/services/mailService.js',
  mailScheduler: 'server/services/mailScheduler.js',
  commentService: 'server/services/commentService.js',
  site: 'server/routes/site.js',
  admin: 'server/routes/admin.js',
  component: 'assets/js/components/comments.js'
};
const REAL_SET = new Set(Object.values(REAL).map((rel) => path.join(ROOT, rel)));

let PASS = 0;
let FAIL = 0;
const failures = [];
const sections = [];

function section(title) {
  sections.push(title);
  console.log(`\n=== ${title} ===`);
}
function check(name, fn) {
  try {
    fn();
    console.log(`  [PASS] ${name}`);
    PASS += 1;
  } catch (err) {
    console.log(`  [FAIL] ${name}`);
    console.log(`        ${String(err && err.message || err).split('\n').join('\n        ')}`);
    FAIL += 1;
    failures.push({ name, message: String(err && err.message || err) });
  }
}
function eq(actual, expected, msg) {
  assert.strictEqual(actual, expected,
    msg || `expected=${JSON.stringify(expected)} actual=${JSON.stringify(actual)}`);
}
function deep(actual, expected, msg) {
  assert.deepStrictEqual(actual, expected,
    msg || `expected=${JSON.stringify(expected)} actual=${JSON.stringify(actual)}`);
}
function ok(value, msg) {
  assert.ok(value, msg || 'expected truthy');
}



function createHarness(stubs) {
  const cache = new Map();
  const S = stubs || {};

  function loadReal(rel) {
    const abs = path.resolve(ROOT, rel);
    if (cache.has(abs)) return cache.get(abs);
    let src = fs.readFileSync(abs, 'utf8');

    
    
    if (abs === path.join(ROOT, REAL.component)) {
      src = src
        .replace(/^\s*import .*?;\s*$/gm, '')
        .replace(/^\s*export default .*?;\s*$/gm, '')
        .replace(/\bexport function\b/g, 'function')
        + '\n;module.exports = { buildTree, itemHtml, mount };\n';
    }

    const mod = { exports: {} };
    const localRequire = (id) => {
      if (Object.prototype.hasOwnProperty.call(S, id)) return S[id];
      if (id.charAt(0) === '.' || id.charAt(0) === '/') {
        const resolved = path.resolve(path.dirname(abs), id);
        const target = fs.existsSync(resolved) ? resolved : `${resolved}.js`;
        if (REAL_SET.has(target)) return loadReal(path.relative(ROOT, target).replace(/\\/g, '/'));
        const key = path.relative(ROOT, target).replace(/\\/g, '/');
        if (Object.prototype.hasOwnProperty.call(S, key)) return S[key];
        return require(target);
      }
      return require(id);
    };
    const sandbox = {
      module: mod,
      exports: mod.exports,
      require: localRequire,
      __dirname: path.dirname(abs),
      __filename: abs,
      process, console, Buffer, Date, Math, JSON, Promise, Intl,
      setTimeout, clearTimeout, setImmediate, clearImmediate,
      Object, Array, String, Number, Boolean, RegExp, Error,
      TypeError, RangeError, Map, Set, Symbol, Function,
      isNaN, isFinite, parseInt, parseFloat, NaN, Infinity,
      window: S.window || {},
      
      escapeHtml: S.escapeHtml,
      formatDotDate: S.formatDotDate,
      api: S.api
    };
    vm.runInNewContext(src, sandbox, { filename: abs });
    cache.set(abs, mod.exports);
    return mod.exports;
  }

  return { loadReal };
}

function makeLogger() {
  const logs = [];
  return {
    logs,
    info: (...a) => logs.push(['info', ...a]),
    warn: (...a) => logs.push(['warn', ...a]),
    error: (...a) => logs.push(['error', ...a]),
    debug: (...a) => logs.push(['debug', ...a])
  };
}

function makeRouter() {
  const routes = [];
  const router = function noop() {};
  ['get', 'put', 'post', 'delete', 'patch'].forEach((method) => {
    router[method] = (p, ...fns) => routes.push({ method: method.toUpperCase(), path: p, handlers: fns });
  });
  router.use = (p, ...fns) => {
    if (typeof p === 'function') routes.push({ method: 'USE', path: '*', handlers: [p] });
    else routes.push({ method: 'USE', path: p, handlers: fns });
  };
  router.__routes = routes;
  return router;
}
function handlerOf(router, method, p) {
  const found = router.__routes.filter((r) => r.method === method && r.path === p)[0];
  if (!found) throw new Error(`route not registered: ${method} ${p}`);
  return found.handlers[found.handlers.length - 1];
}
function makeResponse() {
  const out = { sent: null, status: null };
  out.sendOk = (res, data, status) => { out.sent = data; out.status = status || 200; };
  return out;
}

function fullConfigRows() {
  return [
    { cfg_key: 'smtp_host', value: 'smtp.qq.com', type: 'string' },
    { cfg_key: 'smtp_port', value: '465', type: 'number' },
    { cfg_key: 'smtp_secure', value: '1', type: 'boolean' },
    { cfg_key: 'smtp_user', value: 'owner@qq.com', type: 'string' },
    { cfg_key: 'smtp_pass', value: 'realapppassword123', type: 'string' },
    { cfg_key: 'mail_from_name', value: 'ztgd的小窝', type: 'string' },
    { cfg_key: 'mail_notify_to', value: 'owner@qq.com', type: 'string' },
    { cfg_key: 'mail_comment_notify_enabled', value: '1', type: 'boolean' },
    { cfg_key: 'mail_reply_notify_enabled', value: '1', type: 'boolean' }
  ];
}


async function r1() {
  section('R1 安全：公开接口零敏感键（最高危）');
  const logger = makeLogger();
  const response = makeResponse();
  const h = createHarness({
    '../db': { query: async () => [[], []] },
    '../logger': logger,
    '../response': response,
    '../services/articleService': { recent: async () => [] },
    'express': { Router: makeRouter }
  });
  const constants = h.loadReal(REAL.constants);
  const site = h.loadReal(REAL.site);

  const fakeRows = [
    { cfg_key: 'siteName', value: 'ZTGD 的小窝', type: 'string' },
    { cfg_key: 'smtp_host', value: 'smtp.qq.com', type: 'string' },
    { cfg_key: 'smtp_user', value: 'owner@qq.com', type: 'string' },
    { cfg_key: 'smtp_pass', value: 'SUPER_SECRET_APP_PASSWORD', type: 'string' },
    { cfg_key: 'mail_notify_to', value: 'owner@qq.com', type: 'string' },
    { cfg_key: 'mail_state_last_id', value: '42', type: 'number' },
    { cfg_key: 'mail_state_claim_2026_11_27_20', value: 'x', type: 'string' }
  ];
  
  const built = {
    siteName: 'ZTGD 的小窝',
    smtp_host: 'smtp.qq.com',
    smtpHost: 'smtp.qq.com',
    smtp_user: 'owner@qq.com',
    smtpPass: 'SUPER_SECRET_APP_PASSWORD',
    smtp_pass: 'SUPER_SECRET_APP_PASSWORD',
    mailNotifyTo: 'owner@qq.com',
    mail_notify_to: 'owner@qq.com',
    mail_state_last_id: 42
  };
  const publicSite = site.publicSite(built);

  check('R1-a publicSite 输出不含任何 smtp/mail 敏感键', () => {
    const keys = Object.keys(publicSite);
    const leaked = keys.filter((k) => constants.isSensitiveKey(k));
    deep(leaked, [], `泄露键: ${leaked.join(',')}`);
  });
  check('R1-b publicSite 序列化全文无 smtp/mail/pass/授权/密钥 命中', () => {
    const text = JSON.stringify(publicSite).toLowerCase();
    ['smtp', 'mail', 'pass', '授权', 'secret', 'secret_app_password'].forEach((needle) => {
      ok(text.indexOf(needle) === -1, `命中敏感串: ${needle} -> ${text}`);
    });
  });
  check('R1-c isSensitiveKey 能识别 snake/camel/大写别名', () => {
    ok(constants.isSensitiveKey('smtp_pass'));
    ok(constants.isSensitiveKey('smtpPass'));
    ok(constants.isSensitiveKey('SMTP_PASS'));
    ok(constants.isSensitiveKey('mailNotifyTo'));
    ok(constants.isSensitiveKey('mail_state_last_id'));
    ok(!constants.isSensitiveKey('siteName'));
    ok(!constants.isSensitiveKey('footerText'));
  });
  check('R1-d 正常站点键仍保留（白名单不误杀）', () => {
    eq(publicSite.siteName, 'ZTGD 的小窝');
    ok(Object.prototype.hasOwnProperty.call(publicSite, 'footerText'));
  });

  
  const getConfig = handlerOf(site, 'GET', '/config');
  const dbRows = {
    config: fakeRows,
    category: [],
    tag: [],
    recent: []
  };
  h.loadReal; 
  
  const dbStub = {
    query: async (sql) => {
      if (/FROM config/.test(sql)) return [dbRows.config, []];
      if (/FROM category/.test(sql)) return [dbRows.category, []];
      if (/FROM tag/.test(sql)) return [dbRows.tag, []];
      return [dbRows.recent, []];
    }
  };
  
  const h2 = createHarness({
    '../db': dbStub,
    '../logger': logger,
    '../response': response,
    '../services/articleService': { recent: async () => [] },
    'express': { Router: makeRouter }
  });
  const site2 = h2.loadReal(REAL.site);
  const handler2 = handlerOf(site2, 'GET', '/config');
  await handler2({}, {}, () => { throw new Error('next should not be called'); });
  const payload = response.sent;

  check('R1-e GET /api/site/config 真实 handler 响应无敏感串', () => {
    const text = JSON.stringify(payload).toLowerCase();
    ['smtp', 'mail', 'pass', '授权', 'secret'].forEach((needle) => {
      ok(text.indexOf(needle) === -1, `响应泄露 ${needle}: ${text}`);
    });
  });
  check('R1-f 响应 site 键集合恰为 DEFAULTS + siteUrl', () => {
    const keys = Object.keys(payload.site).sort();
    const expected = Object.keys(site.PUBLIC_SITE_KEYS ? Object.keys(site.PUBLIC_SITE_KEYS) : [])
      .concat(['siteUrl']).sort();
    
    const whitelist = Array.from(site.PUBLIC_SITE_KEYS).concat(['siteUrl']).sort();
    deep(keys, whitelist);
    ok(expected.length >= 0);
    ok(keys.indexOf('smtpPass') === -1 && keys.indexOf('smtp_pass') === -1);
    ok(keys.indexOf('mailNotifyTo') === -1 && keys.indexOf('mail_notify_to') === -1);
  });
}


async function r2() {
  section('R2 安全：后台脱敏回显 + 掩码/空值不覆盖 + 内部键拒写');
  const logger = makeLogger();
  const response = makeResponse();
  const writes = [];
  const dbStub = {
    toIso: (v) => v,
    utcNow: () => '2026-11-27 12:00:00',
    query: async (sql, params) => {
      if (/SELECT cfg_key, value, type, updated_at FROM config/.test(sql)) {
        return [[
          { cfg_key: 'smtp_host', value: 'smtp.qq.com', type: 'string', updated_at: '2026-11-27 00:00:00' },
          { cfg_key: 'smtp_pass', value: 'realapppassword123', type: 'string', updated_at: '2026-11-27 00:00:00' },
          { cfg_key: 'mail_state_last_id', value: '42', type: 'number', updated_at: '2026-11-27 00:00:00' },
          { cfg_key: 'mail_state_claim_2026_11_27_20', value: 'x', type: 'string', updated_at: '2026-11-27 00:00:00' },
          { cfg_key: 'siteName', value: 'ZTGD 的小窝', type: 'string', updated_at: '2026-11-27 00:00:00' }
        ], []];
      }
      if (/SELECT id FROM config WHERE cfg_key = \?/.test(sql)) {
        return [[{ id: 7 }], []];
      }
      if (/UPDATE config SET value/.test(sql)) {
        writes.push({ op: 'UPDATE', key: params[2], value: params[0] });
        return [{ affectedRows: 1 }, []];
      }
      if (/INSERT INTO config/.test(sql)) {
        writes.push({ op: 'INSERT', key: params[0], value: params[1] });
        return [{ insertId: 1 }, []];
      }
      return [[], []];
    }
  };
  const h = createHarness({
    '../db': dbStub,
    '../logger': logger,
    '../response': response,
    'express': { Router: makeRouter },
    '../auth': { requireAuth: () => {} },
    '../config': { upload: { dir: 'uploads' } },
    '../markdown': {}, '../slug': {},
    '../upload': { imageUpload: { single: () => (req, res, next) => next() } },
    '../errors': {
      badRequest: (m) => new Error(m), notFound: (m) => new Error(m)
    },
    '../services/metaService': {}, '../services/articleService': {},
    '../services/noteService': {}, '../services/commentService': {},
    '../services/linkService': {}, '../services/mailService': {}
  });
  const admin = h.loadReal(REAL.admin);

  await handlerOf(admin, 'GET', '/config')({}, {}, () => { throw new Error('next'); });
  const list = response.sent.list;
  const passItem = list.filter((x) => x.key === 'smtp_pass')[0];

  check('R2-a GET /config 授权码回显固定掩码且带 masked/configured', () => {
    ok(passItem, 'smtp_pass 项应存在');
    eq(passItem.value, '******');
    eq(passItem.masked, true);
    eq(passItem.configured, true);
    ok(JSON.stringify(passItem).indexOf('realapppassword123') === -1);
  });
  check('R2-b GET /config 过滤 mail_state_* 内部键', () => {
    const stateKeys = list.filter((x) => x.key.indexOf('mail_state_') === 0);
    
    eq(stateKeys.length, 0, `不应出现内部键，实际: ${JSON.stringify(stateKeys)}`);
  });

  const put = handlerOf(admin, 'PUT', '/config');
  writes.length = 0;
  await put({ body: { items: {
    smtp_pass: '******',
    smtp_host: 'smtp.qq.com',
    mail_state_last_id: '999',
    mail_state_claim_2026_11_27_20: 'hacked',
    siteName: '新站点名'
  } } }, {}, () => { throw new Error('next'); });
  const saved = response.sent.saved;
  const skipped = response.sent.skipped;

  check('R2-c PUT /config 掩码值与内部键进入 skipped 而非 saved', () => {
    ok(skipped.indexOf('smtp_pass') >= 0, '掩码 smtp_pass 应跳过');
    ok(skipped.indexOf('mail_state_last_id') >= 0);
    ok(skipped.indexOf('mail_state_claim_2026_11_27_20') >= 0);
    ok(saved.indexOf('smtp_pass') === -1);
    ok(saved.indexOf('mail_state_last_id') === -1);
    ok(saved.indexOf('siteName') >= 0);
  });
  check('R2-d PUT /config 写操作中没有 smtp_pass / mail_state_*（原授权码未被覆盖）', () => {
    const badWrites = writes.filter((w) => w.key === 'smtp_pass' || w.key.indexOf('mail_state_') === 0);
    deep(badWrites, [], `危险写入: ${JSON.stringify(badWrites)}`);
  });

  writes.length = 0;
  await put({ body: { items: { smtp_pass: '' } } }, {}, () => { throw new Error('next'); });
  check('R2-e PUT /config 空值同样跳过授权码且零写操作', () => {
    eq(writes.length, 0);
    ok(response.sent.skipped.indexOf('smtp_pass') >= 0);
  });

  writes.length = 0;
  await put({ body: { items: { smtp_pass: 'BRAND_NEW_PASSWORD' } } }, {}, () => { throw new Error('next'); });
  check('R2-f PUT /config 真实新授权码正常写入（非掩码不被误拦）', () => {
    const hit = writes.filter((w) => w.key === 'smtp_pass' && w.value === 'BRAND_NEW_PASSWORD');
    eq(hit.length, 1);
  });
}


async function r5() {
  section('R5 判定规则：isSameAuthor / shouldNotifyReply 五组组合');
  const h = createHarness({});
  const p = h.loadReal(REAL.replyPolicy);

  const parent = (name, email, status) => ({ author_name: name, author_email: email, status: status || 'approved' });
  const reply = (name, email) => ({ author_name: name, author_email: email });

  check('R5-① 同名同邮箱 -> 追评（不发信）', () => {
    eq(p.isSameAuthor('张三', 'a@x.com', '张三', 'a@x.com'), true);
    eq(p.isSameAuthor('张三', ' A@X.com ', ' zhang', 'b@x.com'), false);
    eq(p.shouldNotifyReply(parent('张三', 'a@x.com'), reply('张三', 'A@X.COM')), false);
  });
  check('R5-② 同名不同邮箱 -> 回复（发信）', () => {
    eq(p.shouldNotifyReply(parent('张三', 'a@x.com'), reply('张三', 'b@x.com')), true);
  });
  check('R5-③ 同名任一方空邮箱 -> 追评（退化只比昵称）', () => {
    eq(p.shouldNotifyReply(parent('张三', ''), reply('张三', 'a@x.com')), false);
    eq(p.shouldNotifyReply(parent('张三', 'a@x.com'), reply('张三', '')), false);
    eq(p.shouldNotifyReply(parent(' 张三 ', ''), reply('张三', '')), false);
  });
  check('R5-④ 不同名 -> 回复（发信）', () => {
    eq(p.shouldNotifyReply(parent('张三', 'a@x.com'), reply('李四', 'a@x.com')), true);
    eq(p.shouldNotifyReply(parent('张三', ''), reply('李四', '')), true);
  });
  check('R5-⑤ 多级回复只比直接父（纯函数不向上追溯）', () => {
    
    
    const directParent = parent('李四', 'l@x.com');
    eq(p.shouldNotifyReply(directParent, reply('王五', 'w@x.com')), true);
    const sameAsDirectParent = parent('李四', ' L@X.com ');
    eq(p.shouldNotifyReply(sameAsDirectParent, reply('李四', 'l@x.com')), false);
  });
  check('R5-⑥ spam 父一律跳过发信', () => {
    eq(p.shouldNotifyReply(parent('张三', 'a@x.com', 'spam'), reply('李四', 'b@x.com')), false);
  });
  check('R5-⑦ 邮箱/昵称 trim + 小写归一', () => {
    eq(p.normName('  Zhang San  '), 'zhang san');
    eq(p.normEmail('  A@X.COM '), 'a@x.com');
  });
}


async function r7() {
  section('R7 幂等：claim 唯一键 + 先推进水位再发信 + 空 pending');

  function makeSchedulerHarness(pendingRows) {
    const logger = makeLogger();
    const sentBuckets = [];
    const config = new Map();
    const conn = {
      async query(sql, params) {
        if (/INSERT INTO config/.test(sql)) {
          const key = params[0];
          if (config.has(key)) {
            const err = new Error('Duplicate entry');
            err.code = 'ER_DUP_ENTRY';
            err.errno = 1062;
            throw err;
          }
          config.set(key, { value: params[1], type: params[2] });
          return [{ affectedRows: 1 }, []];
        }
        if (/SELECT value FROM config WHERE cfg_key = \?/.test(sql)) {
          const row = config.get(params[0]);
          return [row ? [{ value: row.value }] : [], []];
        }
        if (/UPDATE config SET value = \?/.test(sql)) {
          const row = config.get(params[1]);
          if (row) row.value = params[0];
          return [{ affectedRows: 1 }, []];
        }
        return [[], []];
      }
    };
    const dbStub = {
      query: async () => [[], []],
      withTransaction: async (fn) => fn(conn)
    };
    const waterMarkAtSend = [];
    const mailServiceStub = {
      sendDigest: async (comments) => {
        const row = config.get('mail_state_last_id');
        waterMarkAtSend.push(row ? row.value : null);
        sentBuckets.push(comments.slice());
        return true;
      }
    };
    const commentServiceStub = {
      pendingForDigest: async (lastId) => pendingRows.filter((r) => Number(r.id) > Number(lastId))
    };
    const h = createHarness({
      '../db': dbStub,
      '../logger': logger,
      '../../assets/js/timezone': require(path.join(ROOT, 'assets/js/timezone.js')),
      './mailService': mailServiceStub,
      './commentService': commentServiceStub
    });
    const scheduler = h.loadReal(REAL.mailScheduler);
    return { scheduler, config, sentBuckets, waterMarkAtSend, logger };
  }

  const at1 = new Date('2026-11-27T12:00:00Z'); 
  const at2 = new Date('2026-11-28T00:00:00Z'); 

  const env = makeSchedulerHarness([
    { id: 1, authorName: '甲', content: 'x', createdAt: '2026-11-27T11:00:00Z', targetTitle: '文章A' },
    { id: 2, authorName: '乙', content: 'y', createdAt: '2026-11-27T11:30:00Z', targetTitle: '文章B' }
  ]);
  const r1run = await env.scheduler.runSlotOnce(at1);
  check('R7-① 有 pending：claimed=true, count=2, sent=true', () => {
    eq(r1run.claimed, true);
    eq(r1run.count, 2);
    eq(r1run.sent, true);
    eq(r1run.reason, 'sent');
    eq(env.sentBuckets.length, 1);
    eq(env.sentBuckets[0].length, 2);
  });
  check('R7-③ 先推进水位再发信：发信时水位已是 max(id)=2', () => {
    eq(env.config.get('mail_state_last_id').value, '2');
    eq(env.waterMarkAtSend[0], '2');
    ok(env.config.has('mail_state_claim_2026_11_27_20'));
  });

  const r2run = await env.scheduler.runSlotOnce(new Date('2026-11-27T12:30:00Z'));
  check('R7-② 同槽位重复触发：claim 冲突被吞， sent=false 且无第二封', () => {
    eq(r2run.claimed, false);
    eq(r2run.reason, 'claimed');
    eq(r2run.sent, false);
    eq(env.sentBuckets.length, 1, '第二次触发不得产生第二封邮件');
  });

  const r3run = await env.scheduler.runSlotOnce(at2);
  check('R7-③ 水位推进后同一批不再发（新槽位空 pending）', () => {
    eq(r3run.claimed, true);
    eq(r3run.count, 0);
    eq(r3run.reason, 'empty');
    eq(r3run.sent, false);
    eq(env.sentBuckets.length, 1);
  });

  const emptyEnv = makeSchedulerHarness([]);
  const emptyRun = await emptyEnv.scheduler.runSlotOnce(new Date('2026-11-29T04:00:00Z'));
  check('R7-④ 空 pending 不发信', () => {
    eq(emptyRun.claimed, true);
    eq(emptyRun.count, 0);
    eq(emptyRun.sent, false);
    eq(emptyRun.reason, 'empty');
    eq(emptyEnv.sentBuckets.length, 0);
  });

  check('R7-⑤ ER_DUP_ENTRY 被正确吞掉（无异常冒泡）', () => {
    const warns = env.logger.logs.filter((l) => l[0] === 'warn' && String(l[1]).indexOf('领取或水位推进失败') >= 0);
    eq(warns.length, 0, 'claim 冲突不应记失败日志');
  });
  check('R7-⑥ 幂等物理前提：schema 中 config.cfg_key 有 UNIQUE KEY', () => {
    const schema = fs.readFileSync(path.join(ROOT, 'sql/schema.sql'), 'utf8');
    ok(/CREATE TABLE IF NOT EXISTS config[\s\S]*?UNIQUE KEY uk_cfg_key \(cfg_key\)/.test(schema),
      'schema.sql 必须声明 uk_cfg_key，否则 ER_DUP_ENTRY 永不触发');
    const constants = createHarness({}).loadReal(REAL.constants);
    const claim = constants.claimKey('2026_11_27_20');
    ok(claim.length <= 64, `claim 键长 ${claim.length} 超过 cfg_key VARCHAR(64)`);
  });
}


async function rMailService() {
  section('R3/R10 非阻断：transport 抛错吞掉、未配置静默、isEnabled=false');
  const logger = makeLogger();
  const sentMails = [];
  let transportCreates = 0;
  const nodemailerStub = {
    createTransport: (opts) => {
      transportCreates += 1;
      return {
        sendMail: async (mail) => { sentMails.push(mail); throw new Error('SMTP 535 auth failed'); },
        close: () => {}
      };
    }
  };
  const h = createHarness({
    'nodemailer': nodemailerStub,
    '../db': { query: async () => [fullConfigRows(), []] },
    '../logger': logger
  });
  const mailService = h.loadReal(REAL.mailService);

  const enabled = await mailService.isEnabled();
  check('R10-a 配置齐全时 isEnabled()=true（实测）', () => eq(enabled, true));

  const replyResult = await mailService.sendReplyNotification({
    parent: { author_name: '父', author_email: 'parent@x.com', status: 'approved' },
    reply: { author_name: '子', author_email: 'child@x.com', content: '你好' },
    targetTitle: '文章标题'
  });
  check('R3-a transport.sendMail 抛错时 sendReplyNotification 吞掉、返回 false、不抛', () => {
    eq(replyResult, false);
    ok(logger.logs.some((l) => l[0] === 'warn'), '应有 warn 日志');
    eq(sentMails.length, 2, '应重试一次，共 2 次 sendMail 调用');
  });

  const digestResult = await mailService.sendDigest([{ id: 1, authorName: '甲', content: 'x', createdAt: '2026-11-27T12:00:00Z', targetTitle: '文章A' }]);
  check('R3-b 汇总发信失败同样吞掉、返回 false', () => {
    eq(digestResult, false);
    eq(sentMails.length, 4);
  });

  
  const logger2 = makeLogger();
  let creates2 = 0;
  const h2 = createHarness({
    'nodemailer': { createTransport: () => { creates2 += 1; throw new Error('should not create'); } },
    '../db': { query: async () => [[
      { cfg_key: 'smtp_host', value: '', type: 'string' },
      { cfg_key: 'smtp_user', value: '', type: 'string' },
      { cfg_key: 'smtp_pass', value: '', type: 'string' }
    ], []] },
    '../logger': logger2
  });
  const ms2 = h2.loadReal(REAL.mailService);
  const disabled = await ms2.isEnabled();
  const silentReply = await ms2.sendReplyNotification({
    parent: { author_email: 'p@x.com' }, reply: { author_name: 'x' }
  });
  const silentDigest = await ms2.sendDigest([{ id: 1 }]);
  check('R10-b SMTP 未配置：isEnabled=false、静默跳过、不创建 transporter', () => {
    eq(disabled, false);
    eq(silentReply, false);
    eq(silentDigest, false);
    eq(creates2, 0);
  });

  section('R6 父无邮箱：不发信但入库成功');
  const logger3 = makeLogger();
  const sent3 = [];
  const h3 = createHarness({
    'nodemailer': { createTransport: () => ({ sendMail: async (m) => { sent3.push(m); return { messageId: 'x' }; }, close: () => {} }) },
    '../db': { query: async () => [fullConfigRows(), []] },
    '../logger': logger3
  });
  const ms3 = h3.loadReal(REAL.mailService);
  const noEmailResult = await ms3.sendReplyNotification({
    parent: { author_name: '父', author_email: '', status: 'approved' },
    reply: { author_name: '子', author_email: 'child@x.com', content: '你好' },
    targetTitle: '文章标题'
  });
  check('R6-a 父邮箱为空：sendReplyNotification 返回 false 且未调用 sendMail', () => {
    eq(noEmailResult, false);
    eq(sent3.length, 0);
  });

  section('R9 模板：站点名写死 ztgd的小窝 + 回复正文严格模板');
  const h4 = createHarness({
    'nodemailer': {}, '../db': { query: async () => [[], []] }, '../logger': makeLogger()
  });
  const tpl = h4.loadReal(REAL.templates);
  const c4 = h4.loadReal(REAL.constants);
  check('R9-a MAIL_SITE_NAME 精确为小写「ztgd的小窝」', () => {
    eq(c4.MAIL_SITE_NAME, 'ztgd的小窝');
    ok(c4.MAIL_SITE_NAME.indexOf('ZTGD 的小窝') === -1);
  });
  check('R9-b 回复主题/正文使用写死站点名而非 DEFAULTS 的「ZTGD 的小窝」', () => {
    eq(tpl.replySubject(), '您在ztgd的小窝的评论有新的回复');
    const body = tpl.replyBody('张三', '<p>你好</p>', '测试文章');
    eq(body, "您在ztgd的小窝《测试文章》的评论有新的回复：'你好'——张三");
    ok(body.indexOf('ZTGD 的小窝') === -1);
    const s1 = tpl.digestSubject(1);
    const s2 = tpl.digestSubject(3);
    eq(s1, '【ztgd的小窝】站点有新的评论');
    eq(s2, '【ztgd的小窝】站点有新的评论（3 条）');
  });
  check('R9-c 说说标题取「说说」、htmlToPlainText 正确解码', () => {
    eq(tpl.replyBody('匿名', 'x', ''), "您在ztgd的小窝《说说》的评论有新的回复：'x'——匿名");
    eq(tpl.htmlToPlainText('a<br>b &amp; &lt;c&gt; &quot;d&quot; &#39;e&#39;'), 'a\nb & <c> "d" \'e\'');
  });

  section('R8 时区：邮件北京时间、槽位 UTC 00/12 = 北京 08/20、DB 存 UTC');
  const h5 = createHarness({
    '../db': { query: async () => [[], []], withTransaction: async (fn) => fn({ query: async () => [[], []] }) },
    '../logger': makeLogger(),
    '../../assets/js/timezone': require(path.join(ROOT, 'assets/js/timezone.js')),
    './mailService': { sendDigest: async () => true },
    './commentService': { pendingForDigest: async () => [] }
  });
  const sch5 = h5.loadReal(REAL.mailScheduler);
  check('R8-a 邮件时间为北京时间（UTC+8）', () => {
    eq(tpl.beijingTime('2026-11-27T12:00:00Z'), '2026-11-27 20:00');
    eq(tpl.beijingTime('2026-11-27T00:05:00Z'), '2026-11-27 08:05');
  });
  check('R8-b 槽位键按北京时间日期+小时命名', () => {
    eq(sch5.slotKeyOf(new Date('2026-11-27T00:30:00Z')), '2026_11_27_08');
    eq(sch5.slotKeyOf(new Date('2026-11-27T12:30:00Z')), '2026_11_27_20');
  });
  check('R8-c nextSlotDelayMs 指向下一个 UTC 00/12（即北京 08/20）', () => {
    eq(sch5.nextSlotDelayMs(new Date('2026-11-27T04:00:00Z')), 8 * 3600 * 1000);
    eq(sch5.nextSlotDelayMs(new Date('2026-11-27T13:00:00Z')), 11 * 3600 * 1000);
    eq(sch5.nextSlotDelayMs(new Date('2026-11-27T23:30:00Z')), 30 * 60 * 1000);
  });
}


async function r3Combined() {
  section('R3 组合端到端：真实 commentService + 真实 mailService + transport 抛错');
  const sentMails = [];
  const nodemailerStub = {
    createTransport: () => ({
      sendMail: async (m) => { sentMails.push(m); throw new Error('SMTP 535 auth failed'); },
      close: () => {}
    })
  };
  const dbStub = {
    query: async (sql) => {
      if (/SELECT cfg_key, value, type FROM config/.test(sql)) return [fullConfigRows(), []];
      if (/SELECT id, title AS target_title FROM article/.test(sql)) return [[{ target_title: '测试文章' }], []];
      if (/SELECT id, target_type, target_id, author_name, author_email, status.*FROM comment/.test(sql)) {
        return [[{
          id: 5, target_type: 'article', target_id: 1,
          author_name: '父', author_email: 'parent@x.com', status: 'approved',
          content: '<p>这是父评论原文</p>', created_at: '2026-11-27 12:00:00'
        }], []];
      }
      if (/INSERT INTO comment/.test(sql)) return [{ insertId: 101 }, []];
      if (/SELECT COUNT\(\*\) AS total FROM comment/.test(sql)) return [[{ total: 1 }], []];
      if (/UPDATE article SET comment_count/.test(sql)) return [{ affectedRows: 1 }, []];
      return [[], []];
    },
    utcNow: () => '2026-11-27 12:00:00',
    toIso: (v) => v
  };
  const logger = makeLogger();
  const h = createHarness({
    'nodemailer': nodemailerStub,
    '../db': dbStub,
    '../logger': logger,
    '../errors': { badRequest: (m) => new Error(m), notFound: (m) => new Error(m) },
    '../markdown': { sanitize: (s) => s },
    '../slug': { publicUrl: (s) => s }
  });
  const cs = h.loadReal(REAL.commentService);
  const ms = h.loadReal(REAL.mailService);

  let result = null;
  let threw = null;
  try {
    result = await cs.create({
      targetType: 'article', targetId: 1, parentId: 5,
      authorName: '子', authorEmail: 'child@x.com', content: '你好'
    }, 'hash');
  } catch (err) {
    threw = err;
  }
  await new Promise((resolve) => setTimeout(resolve, 50)); 

  check('R3-c 组合端到端：transport 抛错但 create 不抛、照常返回 approved/isReply', () => {
    eq(threw, null, `create 不应抛异常: ${threw && threw.message}`);
    eq(result.status, 'approved');
    eq(result.isReply, true);
    eq(result.id, 101);
  });
  check('R3-d 组合端到端：sendMail 失败被吞（重试2次），有 warn 日志、无 unhandledRejection', () => {
    eq(sentMails.length, 2);
    ok(logger.logs.some((l) => l[0] === 'warn'), '应有失败 warn 日志');
  });

  const before = sentMails.length;
  const sameAuthor = await ms.sendReplyNotification({
    parent: { author_name: ' 张三 ', author_email: ' A@X.COM ', status: 'approved' },
    reply: { author_name: '张三', author_email: 'a@x.com', content: '追评内容' },
    targetTitle: '测试文章'
  });
  check('R5-⑧ mailService 二次防线：信息一致（追评）不发信', () => {
    eq(sameAuthor, false);
    eq(sentMails.length, before, '追评不得触发任何 sendMail');
  });
}


async function r4() {
  section('R4 回复直接 approved + recount；无效父按顶层 pending');
  function makeCommentHarness(parentRow) {
    const inserts = [];
    const updates = [];
    const countCalls = [];
    const sentReplies = [];
    const mailServiceStub = { sendReplyNotification: async (ctx) => { sentReplies.push(ctx); return true; } };
    const dbStub = {
      query: async (sql, params) => {
        if (/SELECT id, title AS target_title FROM article/.test(sql)) return [[{ target_title: '测试文章' }], []];
        if (/SELECT id, label AS target_title FROM note/.test(sql)) return [[{ label: '说说标签' }], []];
        if (/SELECT id, target_type, target_id, author_name, author_email, status.*FROM comment/.test(sql)) {
          return [parentRow ? [parentRow] : [], []];
        }
        if (/INSERT INTO comment/.test(sql)) {
          inserts.push(params);
          return [{ insertId: 100 }, []];
        }
        if (/SELECT COUNT\(\*\) AS total FROM comment/.test(sql)) {
          countCalls.push(params);
          return [[{ total: 1 }], []];
        }
        if (/UPDATE article SET comment_count/.test(sql)) {
          updates.push(params);
          return [{ affectedRows: 1 }, []];
        }
        return [[], []];
      },
      utcNow: () => '2026-11-27 12:00:00',
      toIso: (v) => v
    };
    const h = createHarness({
      '../db': dbStub,
      '../errors': { badRequest: (m) => new Error(m), notFound: (m) => new Error(m) },
      '../markdown': { sanitize: (s) => s },
      '../slug': { publicUrl: (s) => s },
      '../logger': makeLogger(),
      './mailService': mailServiceStub
    });
    return { cs: h.loadReal(REAL.commentService), inserts, updates, countCalls, sentReplies };
  }

  const validParent = {
    id: 5, target_type: 'article', target_id: 1,
    author_name: '父', author_email: 'parent@x.com', status: 'approved',
    content: '<p>这是父评论原文</p>', created_at: '2026-11-27 12:00:00'
  };
  const env = makeCommentHarness(validParent);
  const result = await env.cs.create({
    targetType: 'article', targetId: 1, parentId: 5,
    authorName: '子', authorEmail: 'child@x.com', content: '回复内容'
  }, 'hash');

  check('R4-a 有效父回复：status=approved, isReply=true, 返回 id', () => {
    eq(result.status, 'approved');
    eq(result.isReply, true);
    eq(result.id, 100);
    eq(env.inserts.length, 1);
    eq(env.inserts[0][8], 'approved', 'INSERT 的 status 位');
    eq(env.inserts[0][2], 5, 'INSERT 的 parent_id 位');
  });
  check('R4-b approved 触发 recount：COUNT + UPDATE article.comment_count', () => {
    eq(env.countCalls.length, 1);
    eq(env.updates.length, 1);
    eq(env.updates[0][0], 1);
    eq(env.updates[0][1], 1);
  });
  check('R4-c DB 存 UTC，created_at 用 db.utcNow()', () => {
    eq(env.inserts[0][10], '2026-11-27 12:00:00');
  });

  const invalid = makeCommentHarness(null);
  const invalidResult = await invalid.cs.create({
    targetType: 'article', targetId: 1, parentId: 999,
    authorName: '访客', authorEmail: '', content: '新评论'
  }, 'hash');
  check('R4-d 无效父：按顶层 pending 入库、不发信、不 recount', () => {
    eq(invalidResult.status, 'pending');
    eq(invalidResult.isReply, false);
    eq(invalid.inserts[0][2], null, '无效父 parent_id 落 NULL');
    eq(invalid.sentReplies.length, 0);
    eq(invalid.updates.length, 0);
  });
  const top = makeCommentHarness(null);
  const topResult = await top.cs.create({
    targetType: 'article', targetId: 1,
    authorName: '访客', content: '顶层'
  }, 'h');
  check('R4-e 顶层评论同样 pending 且不发信（Q1 汇总不在此处）', () => {
    eq(topResult.status, 'pending');
    eq(topResult.isReply, false);
    eq(top.sentReplies.length, 0);
  });

  const listQueries = [];
  const listDb = {
    query: async (sql, params) => {
      if (/SELECT COUNT\(\*\) AS total FROM comment/.test(sql)) {
        listQueries.push({ kind: 'count', status: params[2] });
        return [[{ total: 1 }], []];
      }
      if (/SELECT id, parent_id, author_name/.test(sql)) {
        listQueries.push({ kind: 'rows', status: params[2] });
        return [[{
          id: 100, parent_id: 5, author_name: '子', author_url: '',
          author_avatar: '', content: '回复内容', created_at: '2026-11-27 12:00:00'
        }], []];
      }
      return [[], []];
    },
    utcNow: () => '',
    toIso: (v) => v
  };
  const lh = createHarness({
    '../db': listDb,
    '../errors': { badRequest: (m) => new Error(m), notFound: (m) => new Error(m) },
    '../markdown': {}, '../slug': {}, '../logger': makeLogger(), './mailService': {}
  });
  const lcs = lh.loadReal(REAL.commentService);
  const listResult = await lcs.list('article', 1, 1);
  check('R4-f 回复 approved 后立即可见：list() 只查 approved 且返回该回复', () => {
    eq(listQueries.length, 2);
    ok(listQueries.every((q) => q.status === 'approved'), 'list 必须只查 approved');
    eq(listResult.total, 1);
    eq(listResult.list.length, 1);
    eq(listResult.list[0].id, 100);
    eq(listResult.list[0].parentId, 5);
  });
}


async function r11() {
  section('R11 前端树：孤儿父降级、层级缩进、回复按钮带 parentId');
  const h = createHarness({
    'api': { get: async () => ({}), post: async () => ({}) },
    'escapeHtml': (s) => String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;'),
    'formatDotDate': (v) => String(v || ''),
    'window': { localStorage: { getItem: () => null, setItem: () => {} } }
  });
  const comp = h.loadReal(REAL.component);
  const c = (id, parentId, name) => ({ id, parentId, authorName: name, content: 'c' + id, createdAt: '2026-11-27T00:00:00Z' });

  check('R11-a buildTree 孤儿 parent（父被删）降级为顶层，不丢评论', () => {
    const roots = comp.buildTree([
      c(1, null, '甲'), c(2, 1, '乙'), c(3, 999, '孤儿'), c(4, 2, '丙')
    ]);
    eq(roots.length, 2);
    eq(roots[0].id, 1);
    eq(roots[0].children.length, 1);
    eq(roots[0].children[0].id, 2);
    eq(roots[0].children[0].children[0].id, 4);
    eq(roots[1].id, 3, '孤儿必须作为根展示');
    const all = [];
    const walk = (nodes) => nodes.forEach((n) => { all.push(n.id); walk(n.children); });
    walk(roots);
    deep(all.sort(), [1, 2, 3, 4]);
  });
  check('R11-b 自环 parent（parentId===id）不丢且降级顶层', () => {
    const roots = comp.buildTree([c(7, 7, '自环'), c(8, null, '正常')]);
    eq(roots.length, 2);
    ok(roots.some((r) => r.id === 7));
  });
  check('R11-c itemHtml 层级缩进 class + data-depth', () => {
    const roots = comp.buildTree([c(1, null, '甲'), c(2, 1, '乙'), c(3, 2, '丙')]);
    const html = comp.itemHtml(roots[0], 0);
    ok(html.indexOf('class="comment"') >= 0, '顶层无 comment--child');
    ok(html.indexOf('comment--child') >= 0, '子层应有 comment--child');
    ok(html.indexOf('data-depth="1"') >= 0);
    ok(html.indexOf('data-depth="2"') >= 0);
    ok(html.indexOf('comment-children') >= 0);
  });
  check('R11-d 每条评论的回复按钮带 data-reply-id / data-reply-name', () => {
    const html = comp.itemHtml(comp.buildTree([c(1, null, '甲')])[0], 0);
    ok(html.indexOf('class="cmt-reply"') >= 0);
    ok(html.indexOf('data-reply-id="1"') >= 0);
    ok(html.indexOf('data-reply-name="甲"') >= 0);
    ok(html.indexOf('>回复</button>') >= 0);
  });
  check('R11-e 回复态 banner 与 payload.parentId 存在（源码级可执行断言）', () => {
    const src = fs.readFileSync(path.join(ROOT, REAL.component), 'utf8');
    ok(/id="commentReplying"/.test(src), '应有 banner 节点');
    ok(/replyTo\s*=\s*\{/.test(src), '点击应记录 replyTo');
    ok(/parentId:\s*replyTo\s*\?\s*replyTo\.id\s*:\s*null/.test(src), 'payload 必须带 parentId');
    ok(/type="text"[^>]*name="authorEmail"|name="authorEmail"[^>]*type="text"/.test(src), '邮箱应为 text');
    ok(/isReply/.test(src), '应按 isReply 切提示语');
  });
}


async function r12() {
  section('R12 依赖与 Node 16 兼容');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  check('R12-a 生产依赖恰好 9 个且 nodemailer 精确 6.9.16', () => {
    eq(Object.keys(pkg.dependencies).length, 9);
    eq(pkg.dependencies.nodemailer, '6.9.16');
    eq(pkg.engines.node, '>=16.9.0');
  });
  const nm = JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules/nodemailer/package.json'), 'utf8'));
  check('R12-b nodemailer engines.node >=6.0.0（无 engines>=20 风险）', () => {
    eq(nm.version, '6.9.16');
    eq(nm.engines.node, '>=6.0.0');
  });
  check('R12-c 依赖树无 engines.node 下限 >=20 的包', () => {
    const bad = [];
    const scan = (dir, depth) => {
      if (depth > 4 || !fs.existsSync(dir)) return;
      fs.readdirSync(dir).forEach((name) => {
        if (name.charAt(0) === '.' || name === '.bin') return;
        const full = path.join(dir, name);
        let stat;
        try { stat = fs.statSync(full); } catch (e) { return; }
        if (!stat.isDirectory()) return;
        if (name.charAt(0) === '@') { scan(full, depth + 1); return; }
        const pj = path.join(full, 'package.json');
        if (fs.existsSync(pj)) {
          try {
            const j = JSON.parse(fs.readFileSync(pj, 'utf8'));
            const eng = j.engines && j.engines.node;
            if (eng && /(?:>=|\^|~|>)\s*2[0-9]/.test(eng)) bad.push(`${j.name}@${j.version}:${eng}`);
          } catch (e) {  }
          scan(path.join(full, 'node_modules'), depth + 1);
        }
      });
    };
    scan(path.join(ROOT, 'node_modules'), 0);
    deep(bad, [], `高风险依赖: ${bad.join(', ')}`);
  });
}


async function r13() {
  section('R13 邮件模板重做：replyHtml 五参数 + 上游父评论数据 + 邮件兼容');

  const h = createHarness({});
  const tpl = h.loadReal(REAL.templates);

  const fullExtra = {
    parentContent: '<p>这是原评论正文</p>',
    parentCreatedAt: '2026-11-27T12:00:00Z',
    replyCreatedAt: '2026-11-28T04:00:00Z'
  };
  let fullHtml = '';

  check('R13-a replyHtml 5 参数：含 ORIGINAL NOTE/原评论正文/NEW REPLY/回复者名/北京时间', () => {
    fullHtml = tpl.replyHtml('张三', '<p>新的回复内容</p>', '测试文章', '/p/1', fullExtra);
    ok(fullHtml.indexOf('ORIGINAL NOTE / 你留下的话') >= 0, '缺 ORIGINAL NOTE 标签');
    ok(fullHtml.indexOf('这是原评论正文') >= 0, '缺原评论正文');
    ok(fullHtml.indexOf('评论于 11月27日') >= 0, '缺原评论北京时间（应为 11月27日）');
    ok(fullHtml.indexOf('NEW REPLY / 新的回复') >= 0, '缺 NEW REPLY 标签');
    ok(fullHtml.indexOf('张三') >= 0, '缺回复者名');
    ok(fullHtml.indexOf('新的回复内容') >= 0, '缺新回复正文');
    ok(fullHtml.indexOf('2026.11.28') >= 0, '缺回复北京时间（应为 2026.11.28）');
    ok(fullHtml.indexOf('《测试文章》') >= 0, '缺文章标题');
  });

  check('R13-b 旧 4 参数调用仍正常、不抛错、无脏值', () => {
    const oldHtml = tpl.replyHtml('李四', '<p>旧调用内容</p>', '测试文章', '/p/1');
    ok(typeof oldHtml === 'string' && oldHtml.length > 0);
    ok(oldHtml.indexOf('NEW REPLY / 新的回复') >= 0, '旧调用仍应渲染 NEW REPLY');
    ok(oldHtml.indexOf('旧调用内容') >= 0, '旧调用仍应渲染回复正文');
    ok(oldHtml.indexOf('undefined') === -1);
    ok(oldHtml.indexOf('NaN') === -1);
  });

  check('R13-c extra=null / 字段全空：不渲染引用块与日期、无 undefined/NaN', () => {
    const nullHtml = tpl.replyHtml('王五', '内容', '标题', '', null);
    const emptyHtml = tpl.replyHtml('王五', '内容', '标题', '', {
      parentContent: '', parentCreatedAt: '', replyCreatedAt: ''
    });
    [nullHtml, emptyHtml].forEach((html, i) => {
      const tag = `第${i + 1}个`;
      ok(html.indexOf('undefined') === -1, `${tag}出现 undefined`);
      ok(html.indexOf('NaN') === -1, `${tag}出现 NaN`);
      ok(html.indexOf('评论于') === -1, `${tag}不应渲染原评论日期`);
      ok(html.indexOf('background-color:#F5EFE8') === -1, `${tag}不应渲染空引用框`);
      ok(html.indexOf('NEW REPLY / 新的回复') >= 0, `${tag}仍应渲染 NEW REPLY`);
    });
  });

  check('R13-d XSS：parentContent/replyName/title 的危险字符均被转义且无可执行的 script/img', () => {
    const evilExtra = {
      parentContent: '<script>alert(1)</script><img src=x onerror=alert(2)>"\'',
      parentCreatedAt: '2026-11-27T12:00:00Z',
      replyCreatedAt: '2026-11-28T04:00:00Z'
    };
    const html = tpl.replyHtml('<img src=x onerror=alert(3)>"\'<script>', '<b>正文</b>',
      '<script>alert(4)</script>"\'', '/p/1', evilExtra);
    const tags = html.match(/<[^>]+>/g) || [];
    const badTags = tags.filter((t) => /<\s*\/?\s*(script|img|svg|iframe|object)\b/i.test(t)
      || /on(error|load|click)\s*=/i.test(t));
    deep(badTags, [], `存在可执行标签: ${badTags.join(' | ')}`);
    ok(html.indexOf('<script') === -1, '输出含可执行 <script');
    ok(html.indexOf('<img') === -1, '输出含可执行 <img');
    ok(html.indexOf('&lt;script&gt;') >= 0, 'title 的 <script> 应转义为 &lt;script&gt;');
    ok(html.indexOf('&lt;img') >= 0, 'replyName 的 <img 应转义为 &lt;img');
    ok(html.indexOf('&quot;') >= 0, '双引号应转义为 &quot;');
    ok(html.indexOf('&#39;') >= 0, "单引号应转义为 &#39;");
  });

  check('R13-e 邮件兼容：禁用的 CSS 特性全无；使用 table role=presentation + 内联 style', () => {
    ['class=', '<style', '::before', 'clamp(', '@media', 'display:flex', 'display:grid'].forEach((needle) => {
      ok(fullHtml.indexOf(needle) === -1, `输出不应出现 ${needle}`);
    });
    ok(fullHtml.indexOf('table role="presentation"') >= 0, '应使用 table role="presentation"');
    ok(fullHtml.indexOf('style=') >= 0, '应使用内联 style');
  });

  // 线上邮件：mailService 必须把第 5 参数 replyExtra 传进 replyHtml
  const captured = [];
  const hMail = createHarness({
    'nodemailer': { createTransport: () => ({
      sendMail: async (m) => { captured.push(m); return { messageId: 'm13' }; }, close: () => {}
    }) },
    '../db': { query: async () => [fullConfigRows(), []] },
    '../logger': makeLogger()
  });
  const ms13 = hMail.loadReal(REAL.mailService);
  const mailOk = await ms13.sendReplyNotification({
    parent: {
      author_name: '父', author_email: 'parent@x.com', status: 'approved',
      content: '<p>父评论正文</p>', created_at: '2026-11-27 12:00:00'
    },
    reply: {
      author_name: '子', author_email: 'child@x.com', content: '<p>子回复正文</p>',
      created_at: '2026-11-28 04:00:00'
    },
    targetTitle: '测试文章'
  });

  check('R13-f mailService 发出的 html 含原评论引用、原评论日期与新回复日期', () => {
    eq(mailOk, true, 'sendReplyNotification 应返回 true');
    eq(captured.length, 1, '应成功发出一封邮件');
    const html = captured[0].html;
    ok(html.indexOf('父评论正文') >= 0, '线上邮件缺原评论引用');
    ok(html.indexOf('评论于 11月27日') >= 0, '线上邮件缺原评论日期');
    ok(html.indexOf('子回复正文') >= 0, '线上邮件缺新回复正文');
    ok(html.indexOf('2026.11.28') >= 0, '线上邮件缺新回复日期');
  });

  // commentService 链路：用按 SELECT 列投影的 stub 模拟真实 DB，确保 SQL 没选的列不会漏进 parent
  const chainInsert = [];
  const chainCtx = [];
  function parentProjectingQuery(sql, params) {
    if (/SELECT id, title AS target_title FROM article/.test(sql)) return [[{ target_title: '测试文章' }], []];
    if (/SELECT id, target_type, target_id, author_name, author_email, status.*FROM comment/.test(sql)) {
      const matched = String(sql).match(/SELECT\s+([\s\S]*?)\s+FROM\s+comment/i);
      const cols = matched ? matched[1].split(',').map((s) => s.trim()) : [];
      const source = {
        id: 5, target_type: 'article', target_id: 1,
        author_name: '父', author_email: 'parent@x.com', status: 'approved',
        content: '<p>父评论正文</p>', created_at: '2026-11-27 12:00:00'
      };
      const row = {};
      cols.forEach((c) => {
        if (Object.prototype.hasOwnProperty.call(source, c)) row[c] = source[c];
      });
      return [[row], []];
    }
    if (/INSERT INTO comment/.test(sql)) { chainInsert.push(params.slice()); return [{ insertId: 201 }, []]; }
    if (/SELECT COUNT\(\*\) AS total FROM comment/.test(sql)) return [[{ total: 1 }], []];
    if (/UPDATE article SET comment_count/.test(sql)) return [{ affectedRows: 1 }, []];
    if (/SELECT url_key FROM article/.test(sql)) return [[{ url_key: 'p1' }], []];
    return [[], []];
  }
  const hc = createHarness({
    '../db': {
      query: async (sql, params) => parentProjectingQuery(sql, params),
      utcNow: () => '2026-11-28 04:00:00',
      toIso: (v) => v
    },
    '../errors': { badRequest: (m) => new Error(m), notFound: (m) => new Error(m) },
    '../markdown': { sanitize: (s) => s },
    '../slug': { publicUrl: (s) => s },
    '../logger': makeLogger(),
    './mailService': { sendReplyNotification: async (ctx) => { chainCtx.push(ctx); return true; } }
  });
  const csc = hc.loadReal(REAL.commentService);
  const chainResult = await csc.create({
    targetType: 'article', targetId: 1, parentId: 5,
    authorName: '子', authorEmail: 'child@x.com', content: '子回复正文'
  }, 'hash');
  await new Promise((resolve) => setTimeout(resolve, 50));

  check('R13-g commentService 链路：父 SELECT 投影出 content/created_at，ctx 与 INSERT 时间戳齐全且一致', () => {
    eq(chainResult.status, 'approved');
    eq(chainResult.isReply, true);
    eq(chainCtx.length, 1, '应调用一次 sendReplyNotification');
    const ctx = chainCtx[0];
    ok(ctx.parent && ctx.parent.content === '<p>父评论正文</p>', 'ctx.parent.content 缺失');
    ok(ctx.parent && ctx.parent.created_at === '2026-11-27 12:00:00', 'ctx.parent.created_at 缺失');
    ok(ctx.reply && ctx.reply.created_at, 'ctx.reply.created_at 缺失');
    eq(ctx.reply.created_at, chainInsert[0][10], 'reply.created_at 应与 INSERT 的 created_at 参数一致');
  });

  // 端到端：真实 commentService -> 真实 mailService -> transport，确认线上 html 真能显示引用与日期
  const e2eMails = [];
  const he2e = createHarness({
    'nodemailer': { createTransport: () => ({
      sendMail: async (m) => { e2eMails.push(m); return { messageId: 'e2e' }; }, close: () => {}
    }) },
    '../errors': { badRequest: (m) => new Error(m), notFound: (m) => new Error(m) },
    '../markdown': { sanitize: (s) => s },
    '../slug': { publicUrl: (s) => s },
    '../logger': makeLogger(),
    '../db': {
      query: async (sql, params) => {
        if (/SELECT cfg_key, value, type FROM config/.test(sql)) return [fullConfigRows(), []];
        return parentProjectingQuery(sql, params);
      },
      utcNow: () => '2026-11-28 04:00:00',
      toIso: (v) => v
    }
  });
  const csE = he2e.loadReal(REAL.commentService);
  await csE.create({
    targetType: 'article', targetId: 1, parentId: 5,
    authorName: '子', authorEmail: 'child@x.com', content: '子回复正文'
  }, 'hash');
  await new Promise((resolve) => setTimeout(resolve, 50));

  check('R13-h 端到端：真实 commentService→mailService→transport 的 html 含原评论引用与双日期', () => {
    eq(e2eMails.length, 1, '端到端应发出一封邮件');
    const html = e2eMails[0].html;
    ok(html.indexOf('父评论正文') >= 0, '端到端邮件缺原评论引用');
    ok(html.indexOf('评论于 11月27日') >= 0, '端到端邮件缺原评论日期');
    ok(html.indexOf('子回复正文') >= 0, '端到端邮件缺新回复正文');
    ok(html.indexOf('2026.11.28') >= 0, '端到端邮件缺新回复日期');
  });
}


(async function main() {
  console.log('========================================');
  console.log(' QA 独立验证：邮件通知与回复（R1–R13）');
  console.log(' 真实源码 + vm 沙箱 + stub DB/transport');
  console.log('========================================');

  await r1();
  await r2();
  await r5();
  await r7();
  await rMailService();
  await r3Combined();
  await r4();
  await r11();
  await r12();
  await r13();

  console.log('\n========================================');
  console.log(` 结果：PASS=${PASS}  FAIL=${FAIL}`);
  if (FAIL) {
    console.log(' 失败项：');
    failures.forEach((f) => console.log(`   - ${f.name}: ${f.message.split('\n')[0]}`));
    process.exitCode = 1;
  } else {
    console.log(' 全部断言通过');
  }
})().catch((err) => {
  console.error('QA 脚本自身异常:', err && err.stack ? err.stack : err);
  process.exitCode = 1;
});
