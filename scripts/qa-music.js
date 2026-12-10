'use strict';

/**
 * QA 独立验证：网站音乐播放器（T01–T05）
 *
 * 手法：真实源码 + vm 沙箱 + stub https/db + 静态源码断言 + 最小 DOM 功能测试。
 * 生产文件只读；本脚本不修改任何业务源码。开发机无法访问 music.163.com，
 * 因此所有上游调用均通过可编程 https stub 模拟。
 */

const vm = require('vm');
const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const { EventEmitter } = require('events');
const { execSync } = require('child_process');
const express = require('express');
const http = require('http');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));

// 这些「真实」模块在 harness 内部通过 vm 加载，以便跨 require 保持 stub 一致。
const REAL = {
  musicConstants: 'server/services/musicConstants.js',
  neteaseCrypto: 'server/services/neteaseCrypto.js',
  neteaseClient: 'server/services/neteaseClient.js',
  musicCacheService: 'server/services/musicCacheService.js',
  musicRoute: 'server/routes/music.js',
  adminMusicRoute: 'server/routes/admin-music.js',
  adminRoute: 'server/routes/admin.js',
  errors: 'server/errors.js',
  response: 'server/response.js',
  config: 'server/config.js',
  auth: 'server/auth.js',
  mailConstants: 'server/services/mailConstants.js'
};
const REAL_SET = new Set(Object.values(REAL).map((r) => path.join(ROOT, r)));

const SECRET = 'QA_SECRET_MUSIC_U_TOKEN_9f8e7d';

let PASS = 0;
let FAIL = 0;
const failures = [];

function section(title) {
  console.log(`\n=== ${title} ===`);
}
async function check(name, fn) {
  try {
    await fn();
    PASS += 1;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    FAIL += 1;
    const msg = String((err && err.message) || err);
    failures.push({ name, message: msg });
    console.log(`  [FAIL] ${name}`);
    console.log(`        ${msg.split('\n').join('\n        ')}`);
  }
}
function eq(a, b, m) { assert.strictEqual(a, b, m || `expected=${JSON.stringify(b)} actual=${JSON.stringify(a)}`); }
function ok(v, m) { assert.ok(v, m || 'expected truthy'); }
function deep(a, b, m) { assert.deepStrictEqual(a, b, m || `expected=${JSON.stringify(b)} actual=${JSON.stringify(a)}`); }
function has(str, part, m) { ok(String(str).indexOf(part) >= 0, m || `missing "${part}"`); }
function hasNot(str, part, m) { ok(String(str).indexOf(part) < 0, m || `should not contain "${part}"`); }

/* ------------------------------------------------------------------ *
 * 通用 harness：在 vm 中加载真实 CJS 源码，require 优先走 stubs。
 * ------------------------------------------------------------------ */
function createHarness(stubs) {
  const cache = new Map();
  const S = stubs || {};

  function loadReal(rel, transform) {
    const abs = path.resolve(ROOT, rel);
    if (cache.has(abs)) return cache.get(abs);
    let src = fs.readFileSync(abs, 'utf8');
    if (transform) src = transform(src, abs);
    const mod = { exports: {} };
    const localRequire = (id) => {
      if (Object.prototype.hasOwnProperty.call(S, id)) return S[id];
      if (id.charAt(0) === '.' || id.charAt(0) === '/') {
        const resolved = path.resolve(path.dirname(abs), id);
        const target = fs.existsSync(resolved) ? resolved : `${resolved}.js`;
        const key = path.relative(ROOT, target).replace(/\\/g, '/');
        if (Object.prototype.hasOwnProperty.call(S, key)) return S[key];
        if (cache.has(target)) return cache.get(target);
        if (REAL_SET.has(target)) return loadReal(key);
        return require(target);
      }
      return require(id);
    };
    const sandbox = {
      module: mod, exports: mod.exports, require: localRequire,
      __dirname: path.dirname(abs), __filename: abs,
      process, console: S.__console || console, Buffer,
      Date: S.__Date || Date, Math, JSON, Promise, Intl, URL,
      setTimeout, clearTimeout, setImmediate, clearImmediate,
      Object, Array, String, Number, Boolean, RegExp, Error,
      TypeError, RangeError, Map, Set, Symbol, Function,
      isNaN, isFinite, parseInt, parseFloat, NaN, Infinity
    };
    vm.runInNewContext(src, sandbox, { filename: abs });
    cache.set(abs, mod.exports);
    return mod.exports;
  }
  return { loadReal };
}

/* ------------------------------------------------------------------ *
 * 可编程 https stub
 * ------------------------------------------------------------------ */
function createHttpsStub() {
  const calls = [];
  const responses = [];
  function fire(opts, cb, method) {
    const req = new EventEmitter();
    let body = '';
    req.write = (c) => { body += c; };
    req.setTimeout = () => {};
    req.destroy = () => {};
    req.end = () => {
      const spec = responses.length ? responses.shift()
        : { statusCode: 200, headers: {}, body: '{}' };
      calls.push({ opts, method, body, spec });
      const res = new EventEmitter();
      res.statusCode = spec.statusCode || 200;
      res.headers = spec.headers || {};
      res.resume = () => {};
      res.pipe = (dest) => {
        if (spec.body !== undefined && spec.body !== null) {
          dest.write(Buffer.isBuffer(spec.body) ? spec.body : Buffer.from(String(spec.body)));
        }
        setImmediate(() => res.emit('end'));
      };
      cb(res);
      setImmediate(() => {
        if (spec.pipeMode) return;
        if (spec.body !== undefined && spec.body !== null) {
          res.emit('data', Buffer.isBuffer(spec.body) ? spec.body : Buffer.from(String(spec.body)));
        }
        res.emit('end');
      });
    };
    return req;
  }
  return {
    calls, responses,
    request: (o, c) => fire(o, c, 'request'),
    get: (o, c) => {
      const req = fire(o, c, 'get');
      setImmediate(() => req.end()); // https.get 自动 end
      return req;
    },
    reset() { calls.length = 0; responses.length = 0; }
  };
}

function captureLogger() {
  const lines = [];
  const push = (...a) => lines.push(a.map((x) => (x instanceof Error ? x.message : String(x))).join(' '));
  return { debug: push, info: push, warn: push, error: push, lines, setLevel() { return true; }, LEVELS: {} };
}

function mockRes() {
  return {
    statusCode: 200, headers: {}, headersSent: false, writableEnded: false, chunks: [],
    status(c) { this.statusCode = c; return this; },
    setHeader(k, v) { this.headers[k] = v; },
    getHeader(k) { return this.headers[k]; },
    json(o) { this.body = o; this.headersSent = true; this.writableEnded = true; return this; },
    write(c) { this.chunks.push(c); return true; },
    end(c) { if (c) this.chunks.push(c); this.writableEnded = true; return this; },
    destroy() { this.destroyed = true; }
  };
}

function handlerFor(router, method, routePath) {
  for (const layer of router.stack) {
    if (layer.route && layer.route.path === routePath && layer.route.methods[method]) {
      return layer.route.stack[layer.route.stack.length - 1].handle;
    }
  }
  return null;
}

function httpCall(app, method, urlPath, headers, body) {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, () => {
      try {
        const port = server.address().port;
        const data = body === undefined ? null : JSON.stringify(body);
        const h = Object.assign({}, headers || {});
        if (data) { h['Content-Type'] = 'application/json'; h['Content-Length'] = Buffer.byteLength(data); }
        const req = http.request({ hostname: '127.0.0.1', port, path: urlPath, method, headers: h }, (res) => {
          let buf = '';
          res.on('data', (c) => { buf += c; });
          res.on('end', () => { server.close(); resolve({ status: res.statusCode, text: buf }); });
        });
        req.on('error', (e) => { server.close(); reject(e); });
        if (data) req.write(data);
        req.end();
      } catch (e) { server.close(); reject(e); }
    });
  });
}

/* ================================================================== *
 * 1. 基线回归
 * ================================================================== */
async function s1() {
  section('1) 基线回归（不回归）');
  if (process.env.QA_SKIP_BASELINE === '1') {
    console.log('  [SKIP] 基线脚本（QA_SKIP_BASELINE=1）');
    return;
  }
  await check('npm run verify 通过（FAIL=0）', () => {
    const out = execSync('npm run verify', { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    has(out, 'FAIL=0');
  });
  await check('qa-mail-notify.js = 54/0', () => {
    const out = execFileOut('scripts/qa-mail-notify.js');
    ok(/PASS=54\s+FAIL=0/.test(out), out.split('\n').slice(-4).join(' | '));
  });
  await check('qa-reading-books.js = 71/0', () => {
    const out = execFileOut('scripts/qa-reading-books.js');
    ok(/PASS=71\s+FAIL=0/.test(out), out.split('\n').slice(-4).join(' | '));
  });
}
function execFileOut(rel) {
  return execSync(`"${process.execPath}" "${path.join(ROOT, rel)}"`, {
    cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']
  });
}

/* ================================================================== *
 * 2. 配置隐私（admin.js 集成：真实 express + 真实 auth）
 * ================================================================== */
async function s2() {
  section('2) 配置隐私 / Cookie 不下发');

  const logger = captureLogger();

  const configRows = [
    { cfg_key: 'site_name', value: 'Atelier', type: 'string', updated_at: new Date() },
    { cfg_key: 'smtp_pass', value: 'SMTPSECRET', type: 'string', updated_at: new Date() },
    { cfg_key: 'music_enabled', value: '1', type: 'boolean', updated_at: new Date() },
    { cfg_key: 'music_playlist_id', value: '12345', type: 'string', updated_at: new Date() },
    { cfg_key: 'music_session_cookie', value: SECRET, type: 'json', updated_at: new Date() },
    { cfg_key: 'music_cookie_meta', value: '{"status":"ok","nickname":"n"}', type: 'json', updated_at: new Date() }
  ];
  const dbCalls = [];
  const dbStub = {
    query(sql, params) {
      dbCalls.push({ sql, params });
      if (/FROM config ORDER BY/.test(sql)) return Promise.resolve([configRows.map((r) => Object.assign({}, r)), []]);
      if (sql === 'SELECT * FROM config') return Promise.resolve([configRows.map((r) => Object.assign({}, r)), []]);
      if (/^SELECT \* FROM \w+$/.test(String(sql).trim())) return Promise.resolve([[], []]);
      if (/SELECT id FROM config/.test(sql)) return Promise.resolve([[], []]);
      if (/INSERT INTO config|UPDATE config/.test(sql)) return Promise.resolve([{ affectedRows: 1, insertId: 1 }, []]);
      return Promise.resolve([[], []]);
    },
    toIso(v) { return v ? new Date(v).toISOString().replace(/\.\d{3}Z$/, 'Z') : null; }
  };

  const cacheStub = {
    getPublicConfig: async () => ({ enabled: true, playlistId: '12345', ttlHours: 12, quality: 'standard' }),
    getCookieMeta: async () => ({ status: 'ok', updatedAt: null, lastOkAt: null, nickname: 'n', reason: '' }),
    getCacheStatus: async () => ({ updatedAt: null, trackCount: 0, stale: true }),
    startQrSession: async () => ({ key: 'k', qrUrl: 'u', expiresIn: 300 }),
    getQrSession: async () => ({ state: 'waiting', code: 801 }),
    clearCookies: async () => {},
    refreshPlaylist: async () => ({ ok: true, trackCount: 0, updatedAt: 'x' })
  };
  const serviceStub = {};
  const stubs = {
    '../db': dbStub,
    '../markdown': {}, '../slug': {},
    '../upload': { imageUpload: { single: () => (req, res, next) => next() }, saveUploadedFile: () => ({}) },
    '../logger': logger,
    '../services/metaService': serviceStub,
    '../services/articleService': serviceStub,
    '../services/noteService': serviceStub,
    '../services/commentService': serviceStub,
    '../services/linkService': serviceStub,
    '../services/gameService': serviceStub,
    '../services/bookService': serviceStub,
    '../services/footprintService': serviceStub,
    '../services/mailService': {},
    '../services/musicCacheService': cacheStub
  };
  // 单一 harness：auth / errors / config / admin / admin-music 共享同一模块实例，
  // 保证 requireAuth 抛出的 AppError 能被同一 errorMiddleware instanceof 识别。
  const harness = createHarness(stubs);
  const realConfig = harness.loadReal(REAL.config);
  const errors = harness.loadReal(REAL.errors);
  const auth = harness.loadReal(REAL.auth);
  const adminMusic = harness.loadReal(REAL.adminMusicRoute);
  stubs['./admin-music'] = adminMusic;
  const router = harness.loadReal(REAL.adminRoute);
  const app = express();
  app.use(express.json());
  app.use('/api/admin', router);
  app.use(errors.errorMiddleware);

  const unauth = [
    ['GET', '/api/admin/music/status'],
    ['POST', '/api/admin/music/qr/start'],
    ['GET', '/api/admin/music/qr/check?key=abc'],
    ['POST', '/api/admin/music/session/clear'],
    ['POST', '/api/admin/music/refresh']
  ];
  for (const [method, p] of unauth) {
    await check(`未登录 ${method} ${p} -> 40100`, async () => {
      const r = await httpCall(app, method, p);
      eq(r.status, 401, `status=${r.status}`);
      const body = JSON.parse(r.text);
      eq(body.code, 40100, `code=${body.code}`);
    });
  }

  const token = auth.sign({ id: 1, username: 'admin' });
  const H = { Cookie: `${realConfig.cookie.name}=${token}` };

  await check('GET /config 全文无 Cookie 值与私密键', async () => {
    const r = await httpCall(app, 'GET', '/api/admin/config', H);
    eq(r.status, 200);
    hasNot(r.text, SECRET, 'Cookie 明文泄漏');
    const body = JSON.parse(r.text);
    const keys = body.data.list.map((x) => x.key);
    hasNot(keys.join(','), 'music_session_cookie');
    hasNot(keys.join(','), 'music_cookie_meta');
  });

  await check('PUT /config 提交私密键被跳过且不落库', async () => {
    const before = dbCalls.length;
    const r = await httpCall(app, 'PUT', '/api/admin/config', H, {
      items: { music_session_cookie: SECRET, music_cookie_meta: '{}', music_enabled: '1' }
    });
    eq(r.status, 200);
    const body = JSON.parse(r.text);
    ok(body.data.skipped.indexOf('music_session_cookie') >= 0, JSON.stringify(body.data));
    ok(body.data.skipped.indexOf('music_cookie_meta') >= 0, JSON.stringify(body.data));
    ok(body.data.saved.indexOf('music_enabled') >= 0, JSON.stringify(body.data));
    const slice = dbCalls.slice(before);
    const writes = slice.filter((c) => /INSERT INTO config|UPDATE config/.test(c.sql));
    ok(writes.every((c) => String(c.params).indexOf('music_session_cookie') < 0
      && String(c.params).indexOf(SECRET) < 0), '私密键被写入数据库');
  });

  await check('GET /backup 中 Cookie 值为 [REDACTED]', async () => {
    const r = await httpCall(app, 'GET', '/api/admin/backup', H);
    eq(r.status, 200);
    hasNot(r.text, SECRET, '备份泄漏 Cookie 明文');
    const rows = JSON.parse(r.text).data.tables.config;
    const row = rows.find((x) => x.cfg_key === 'music_session_cookie');
    ok(row, '备份缺少 config 行');
    eq(row.value, '[REDACTED]');
  });

  await check('全程日志无 Cookie 明文', () => {
    hasNot(logger.lines.join('\n'), SECRET);
  });
}

/* ================================================================== *
 * 3. weapi 加密与网易云客户端
 * ================================================================== */
async function s3() {
  section('3) 加密 / NeteaseClient / QR 状态');

  const constants = createHarness({}).loadReal(REAL.musicConstants);

  await check('isSecretKey 正确识别私密键', () => {
    eq(constants.isSecretKey('music_session_cookie'), true);
    eq(constants.isSecretKey('music_cookie_meta'), true);
    eq(constants.isSecretKey('music_enabled'), false);
    eq(constants.isSecretKey(null), false);
  });

  await check('mapQrCode: 801/802/803/800 -> waiting/scanned/success/expired', () => {
    eq(constants.mapQrCode(801).state, 'waiting');
    eq(constants.mapQrCode(802).state, 'scanned');
    eq(constants.mapQrCode(803).state, 'success');
    eq(constants.mapQrCode(800).state, 'expired');
    eq(constants.mapQrCode(999).state, 'waiting');
  });

  await check('isAllowedUpstreamUrl 域名白名单 / SSRF 防护', () => {
    eq(constants.isAllowedUpstreamUrl('https://p1.music.126.net/a.jpg'), true);
    eq(constants.isAllowedUpstreamUrl('https://music.126.net/a.mp3'), true);
    eq(constants.isAllowedUpstreamUrl('http://p1.music.126.net/a'), false);
    eq(constants.isAllowedUpstreamUrl('https://p1.music.126.net.evil.com/a'), false);
    eq(constants.isAllowedUpstreamUrl('https://evil.com/music.126.net/a'), false);
    eq(constants.isAllowedUpstreamUrl('https://p1.music.126.net:8443/a'), false);
    eq(constants.isAllowedUpstreamUrl('https://u:p@p1.music.126.net/a'), false);
    eq(constants.isAllowedUpstreamUrl('https://127.0.0.1/a'), false);
  });

  await check('isSafeCoverPath 只接受本地 sha1 封面', () => {
    eq(constants.isSafeCoverPath('/uploads/music/covers/' + 'a'.repeat(40) + '.jpg'), true);
    eq(constants.isSafeCoverPath('/uploads/music/covers/../evil.jpg'), false);
    eq(constants.isSafeCoverPath('https://evil.com/x.jpg'), false);
    eq(constants.isSafeCoverPath('/uploads/music/covers/ABC.jpg'), false);
  });

  // 加密：spy crypto 捕获算法与 JWK
  const realCrypto = require('crypto');
  const captured = { algorithms: [], jwk: null, publicEncrypt: null };
  const cryptoStub = new Proxy(realCrypto, {
    get(t, p) {
      if (p === 'createCipheriv') return (...a) => { captured.algorithms.push(a[0]); return realCrypto.createCipheriv(...a); };
      if (p === 'createPublicKey') return (...a) => { captured.jwk = a[0]; return realCrypto.createPublicKey(...a); };
      if (p === 'publicEncrypt') return (...a) => {
        captured.publicEncrypt = { options: a[0], plaintext: a[1] };
        return realCrypto.publicEncrypt(...a);
      };
      return t[p];
    }
  });
  const crypto = createHarness({ crypto: cryptoStub }).loadReal(REAL.neteaseCrypto);

  await check('randomSecretKey 为 16 位字母数字', () => {
    const k = crypto.randomSecretKey();
    eq(k.length, 16);
    ok(/^[A-Za-z0-9]{16}$/.test(k), k);
  });

  await check('16 字节 key 走 aes-128-cbc，不抛 Invalid key length', () => {
    captured.algorithms.length = 0;
    const out = crypto.aesCbc('hello', '0123456789abcdef');
    ok(out && out.length > 0);
    eq(captured.algorithms[0], 'aes-128-cbc', JSON.stringify(captured.algorithms));
  });

  await check('32 字节 key 走 aes-256-cbc', () => {
    captured.algorithms.length = 0;
    crypto.aesCbc('hello', 'A'.repeat(32));
    eq(captured.algorithms[0], 'aes-256-cbc');
  });

  await check('RSA 公钥以 JWK 导入且含 kty=RSA', () => {
    captured.jwk = null;
    captured.publicEncrypt = null;
    const sec = crypto.rsaEncSecKey('abcdefghijklmnop');
    ok(captured.jwk, '未调用 createPublicKey');
    eq(captured.jwk.format, 'jwk');
    eq(captured.jwk.key.kty, 'RSA');
    eq(captured.jwk.key.e, 'AQAB');
    ok(/^[0-9a-f]{256}$/.test(sec), `encSecKey 长度/格式异常: ${sec.length}`);
    // 回归防线：Node 无 RSA_PKCS1_V1_5 常量，写成 undefined 会静默回退 OAEP，
    // 而网易 weapi 只接受 PKCS#1 v1.5；长度断言无法发现这一差异。
    ok(captured.publicEncrypt, '未调用 publicEncrypt');
    eq(captured.publicEncrypt.options.padding, realCrypto.constants.RSA_PKCS1_PADDING,
      'weapi 必须使用 PKCS#1 v1.5（RSA_PKCS1_PADDING）');
    eq(captured.publicEncrypt.plaintext.toString('utf8'), 'ponmlkjihgfedcba',
      'RSA 明文必须是随机 key 的逆序');
    // PKCS#1 v1.5 加密填充含随机字节，两次密文不同属正常，不能用密文相等做断言。
  });

  await check('weapiBody 返回非空 params / encSecKey', () => {
    const b = crypto.weapiBody({ key: 'x', type: 1, csrf_token: '' });
    ok(b.params && b.params.length > 20, 'params 为空');
    ok(/^[0-9a-f]{256}$/.test(b.encSecKey), 'encSecKey 异常');
    const form = crypto.toForm(b);
    has(form, 'params=');
    has(form, '&encSecKey=');
  });

  await check('parseCookies 只取 MUSIC_U / __csrf 白名单', () => {
    const c = crypto.parseCookies([
      `MUSIC_U=${SECRET}; Path=/; HttpOnly`,
      '__csrf=CSRFV; Path=/',
      'NMTID=TRACK; Path=/',
      '__cdf_t=BAD; Path=/'
    ]);
    deep(Object.keys(c).sort(), ['MUSIC_U', '__csrf']);
    eq(c.MUSIC_U, SECRET);
    hasNot(JSON.stringify(c), 'NMTID');
  });

  await check('cookieHeader 只拼白名单字段', () => {
    const h = crypto.cookieHeader({ MUSIC_U: 'A', __csrf: 'B', NMTID: 'C' });
    eq(h, 'MUSIC_U=A; __csrf=B');
  });

  await check('decodeBody 支持 gzip 与 deflate', () => {
    const zlib = require('zlib');
    eq(crypto.decodeBody(zlib.gzipSync(Buffer.from('{"a":1}')), 'gzip').toString(), '{"a":1}');
    eq(crypto.decodeBody(zlib.deflateSync(Buffer.from('{"b":2}')), 'deflate').toString(), '{"b":2}');
  });

  await check('buildEapiForm 产出合法大写 hex params，长度合理', () => {
    const form = crypto.buildEapiForm('/api/login/qrcode/unikey', { type: 1 });
    ok(/^params=[0-9A-F]+$/.test(form), `form 格式异常: ${form.slice(0, 40)}`);
    const params = form.slice('params='.length);
    ok(params.length >= 64 && params.length % 32 === 0, `params 长度异常: ${params.length}`);
  });

  await check('buildEapiForm 解密后 data 含 uri/text 且 MD5 digest 正确', () => {
    const uri = '/api/login/qrcode/unikey';
    const json = { type: 1, e_r: false, header: { NMTID: '00O' + 'a'.repeat(38) } };
    const params = crypto.buildEapiForm(uri, json).slice('params='.length);
    const text = JSON.stringify(json);
    const digest = realCrypto.createHash('md5')
      .update('nobody' + uri + 'use' + text + 'md5forencrypt', 'utf8').digest('hex');
    const expected = uri + '-36cd479b6b5-' + text + '-36cd479b6b5-' + digest;
    const decipher = realCrypto.createDecipheriv('aes-128-ecb', Buffer.from('e82ckenh8dichen8', 'utf8'), null);
    decipher.setAutoPadding(true);
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(params, 'hex')),
      decipher.final()
    ]).toString('utf8');
    eq(decrypted, expected, 'EAPI 明文与公式不符');
    has(decrypted, uri);
    has(decrypted, text);
    has(decrypted, digest);
  });

  await check('buildDeviceHeader 含必要字段，NMTID 随机且格式正确', () => {
    const h = crypto.buildDeviceHeader();
    const required = ['osver', 'deviceId', 'os', 'appver', 'versioncode', 'buildver',
      'resolution', '__csrf', 'channel', 'requestId', 'NMTID', '_ntes_nuid',
      '_ntes_nnid', 'WNMCID', 'WEVNSM', '__remember_me', 'ntes_kaola_ad'];
    required.forEach((k) => ok(h[k] !== undefined && h[k] !== '', `缺字段 ${k}`));
    ok(/^00O[0-9a-f]{38}$/.test(h.NMTID), `NMTID 格式异常: ${h.NMTID}`);
    const h2 = crypto.buildDeviceHeader();
    ok(h2.deviceId !== h.deviceId, 'deviceId 未随机化');
    ok(h2.NMTID !== h.NMTID, 'NMTID 未随机化');
    ok(h2.__csrf !== h.__csrf, '__csrf 未随机化');
  });

  await check('deviceCookieString 拼全部设备字段，parseCookieString 只取白名单', () => {
    const h = crypto.buildDeviceHeader();
    const s = crypto.deviceCookieString(h);
    eq(s.split('; ').length, Object.keys(h).length);
    has(s, 'NMTID=' + h.NMTID);
    has(s, '__csrf=' + h.__csrf);
    const parsed = crypto.parseCookieString(`MUSIC_U=${SECRET}; __csrf=CSRFV; NMTID=BAD`);
    deep(Object.keys(parsed).sort(), ['MUSIC_U', '__csrf']);
    eq(parsed.MUSIC_U, SECRET);
  });

  // 客户端：stub https + spy buildWeapiForm 明文 / buildEapiForm 明文
  const https = createHttpsStub();
  const logger = captureLogger();
  const recordedForms = [];
  const recordedEapi = [];
  const realCryptoMod = createHarness({}).loadReal(REAL.neteaseCrypto);
  const cryptoWrap = Object.assign({}, realCryptoMod, {
    buildWeapiForm(json) { recordedForms.push(json); return realCryptoMod.buildWeapiForm(json); },
    buildEapiForm(uri, json) {
      recordedEapi.push({ uri, json: JSON.parse(JSON.stringify(json)) });
      return realCryptoMod.buildEapiForm(uri, json);
    }
  });
  const client = createHarness({
    'https': https, '../logger': logger, './neteaseCrypto': cryptoWrap
  }).loadReal(REAL.neteaseClient);

  await check('ENDPOINTS 指向 eapi，加密 uri 带 /api 前缀，PLAYLIST 保持明文', () => {
    eq(client.ENDPOINTS.QR_KEY, 'https://interfacepc.music.163.com/eapi/login/qrcode/unikey');
    eq(client.ENDPOINTS.QR_CHECK, 'https://interfacepc.music.163.com/eapi/login/qrcode/client/login');
    eq(client.ENDPOINTS.PLAYER_URL, 'https://interfacepc.music.163.com/eapi/song/enhance/player/url/v1');
    eq(client.ENDPOINTS.PLAYLIST, 'https://music.163.com/api/v6/playlist/detail');
    eq(client.EAPI_CRYPT_URI.QR_KEY, '/api/login/qrcode/unikey');
    eq(client.EAPI_CRYPT_URI.QR_CHECK, '/api/login/qrcode/client/login');
    eq(client.EAPI_CRYPT_URI.PLAYER_URL, '/api/song/enhance/player/url/v1');
  });

  await check('qrKey 打 eapi /eapi/login/qrcode/unikey，加密 uri /api/...，body {type:1,e_r:false,header}', async () => {
    https.reset(); recordedEapi.length = 0;
    https.responses.push({ statusCode: 200, headers: {}, body: JSON.stringify({ code: 200, unikey: 'QRKEY1' }) });
    const r = await client.qrKey();
    eq(r.key, 'QRKEY1');
    eq(https.calls.length, 1);
    const c = https.calls[0];
    eq(c.opts.hostname, 'interfacepc.music.163.com');
    eq(c.opts.path, '/eapi/login/qrcode/unikey');
    eq(c.opts.method, 'POST');
    eq(c.opts.headers['Accept-Encoding'], 'gzip, deflate');
    has(c.opts.headers['Referer'], 'music.163.com');
    has(c.opts.headers.Cookie, 'NMTID=');
    eq(recordedEapi.length, 1);
    eq(recordedEapi[0].uri, '/api/login/qrcode/unikey');
    eq(recordedEapi[0].json.type, 1);
    eq(recordedEapi[0].json.e_r, false);
    ok(recordedEapi[0].json.header, '缺 header');
    ok(/^00O[0-9a-f]{38}$/.test(recordedEapi[0].json.header.NMTID));
    has(c.body, 'params=');
    hasNot(c.body, 'encSecKey=');
  });

  await check('qrCheck 803: eapi 路径/加密 uri/body 正确，Cookie 双来源仅白名单，昵称无误', async () => {
    https.reset(); recordedEapi.length = 0;
    https.responses.push({
      statusCode: 200,
      headers: { 'set-cookie': [`MUSIC_U=${SECRET}; Path=/`, 'NMTID=TRACK; Path=/'] },
      body: JSON.stringify({ code: 803, nickname: '暱称', cookie: '__csrf=CSRFV; NMTID=BAD' })
    });
    const r = await client.qrCheck('QRKEY1');
    eq(r.code, 803);
    eq(r.nickname, '暱称');
    deep(Object.keys(r.cookies).sort(), ['MUSIC_U', '__csrf']);
    eq(r.cookies.MUSIC_U, SECRET);
    eq(r.cookies.__csrf, 'CSRFV');
    const c = https.calls[0];
    eq(c.opts.hostname, 'interfacepc.music.163.com');
    eq(c.opts.path, '/eapi/login/qrcode/client/login');
    eq(recordedEapi.length, 1);
    eq(recordedEapi[0].uri, '/api/login/qrcode/client/login');
    deep({
      key: recordedEapi[0].json.key,
      type: recordedEapi[0].json.type,
      csrf_token: recordedEapi[0].json.csrf_token,
      e_r: recordedEapi[0].json.e_r,
      hasHeader: !!recordedEapi[0].json.header
    }, { key: 'QRKEY1', type: 1, csrf_token: '', e_r: false, hasHeader: true });
  });

  await check('qrCheck 803: 仅 body.cookie 来源也提取白名单 Cookie', async () => {
    https.reset();
    https.responses.push({
      statusCode: 200,
      headers: {},
      body: JSON.stringify({ code: 803, cookie: `MUSIC_U=${SECRET}; __csrf=CSRFV; NMTID=BAD` })
    });
    const r = await client.qrCheck('QRKEY1');
    deep(Object.keys(r.cookies).sort(), ['MUSIC_U', '__csrf']);
    eq(r.cookies.MUSIC_U, SECRET);
    eq(r.cookies.__csrf, 'CSRFV');
  });

  await check('qrCheck 801/802/800 不携带 Cookie（即使 body 带 cookie）', async () => {
    for (const code of [801, 802, 800]) {
      https.reset();
      https.responses.push({
        statusCode: 200,
        headers: {},
        body: JSON.stringify({ code, cookie: `MUSIC_U=${SECRET}` })
      });
      const r = await client.qrCheck('QRKEY1');
      eq(r.code, code);
      eq(Object.keys(r.cookies).length, 0, `code ${code} 不应有 Cookie`);
    }
  });

  await check('playlist 字段映射 {id,name,artist,cover,streamUrl}', async () => {
    https.reset();
    https.responses.push({
      statusCode: 200, headers: {},
      body: JSON.stringify({ code: 200, playlist: { tracks: [
        { id: 11, name: '歌曲A', ar: [{ name: '甲' }, { name: '乙' }], al: { name: '专', picUrl: 'https://p1.music.126.net/c.jpg' } },
        { id: 12, name: '歌曲B', artists: [{ name: '丙' }], album: { name: '专2', pic: '' } }
      ] } })
    });
    const r = await client.playlist('12345');
    eq(https.calls[0].opts.hostname, 'music.163.com');
    eq(https.calls[0].opts.path, '/api/v6/playlist/detail');
    hasNot(https.calls[0].body, 'params=');
    eq(r.tracks.length, 2);
    eq(r.tracks[0].id, 11);
    eq(r.tracks[0].artist, '甲 / 乙');
    eq(r.tracks[0].streamUrl, '/api/music/stream?song=11');
    eq(r.tracks[0].coverUrl, 'https://p1.music.126.net/c.jpg');
    eq(r.tracks[0].cover, '');
    eq(r.tracks[1].artist, '丙');
  });

  await check('playerUrl eapi 路径/加密 uri/body，Cookie 合并 MUSIC_U，白名单通过 / 越域 46004 / 空串', async () => {
    https.reset(); recordedEapi.length = 0;
    https.responses.push({ statusCode: 200, headers: {}, body: JSON.stringify({ data: [{ url: 'https://p1.music.126.net/a.mp3' }] }) });
    eq(await client.playerUrl(11, { MUSIC_U: 'A' }, 'standard'), 'https://p1.music.126.net/a.mp3');
    const c = https.calls[0];
    eq(c.opts.hostname, 'interfacepc.music.163.com');
    eq(c.opts.path, '/eapi/song/enhance/player/url/v1');
    eq(recordedEapi.length, 1);
    eq(recordedEapi[0].uri, '/api/song/enhance/player/url/v1');
    eq(recordedEapi[0].json.ids, '[11]');
    eq(recordedEapi[0].json.level, 'standard');
    eq(recordedEapi[0].json.encodeType, 'aac');
    eq(recordedEapi[0].json.csrf_token, '');
    eq(recordedEapi[0].json.e_r, false);
    ok(recordedEapi[0].json.header, '缺 header');
    has(c.opts.headers.Cookie, 'NMTID=');
    has(c.opts.headers.Cookie, 'MUSIC_U=A');
    eq(recordedEapi[0].json.header.MUSIC_U, 'A');
    https.responses.push({ statusCode: 200, headers: {}, body: JSON.stringify({ data: [{ url: 'https://evil.com/a.mp3' }] }) });
    await assert.rejects(() => client.playerUrl(11, { MUSIC_U: 'A' }, 'standard'), (e) => e.code === 46004);
    https.responses.push({ statusCode: 200, headers: {}, body: JSON.stringify({ data: [{ url: '' }] }) });
    eq(await client.playerUrl(11, { MUSIC_U: 'A' }, 'standard'), '');
  });

  await check('playerUrl 把 http 音频直链升级为 https，保留签名 query，非白名单仍拒绝', async () => {
    // 签名 query 含小写 %2f，升级后必须逐字节保留（不能用 URL.toString() 重新编码）
    https.reset();
    const signed = 'http://m801.music.126.net/20261207/flac?vuutv=AbC%2fxY9&u=3D';
    https.responses.push({ statusCode: 200, headers: {}, body: JSON.stringify({ data: [{ url: signed }] }) });
    const got = await client.playerUrl(11, { MUSIC_U: 'A' }, 'lossless');
    eq(got, 'https://m801.music.126.net/20261207/flac?vuutv=AbC%2fxY9&u=3D', '升级结果或 query 被改写');
    hasNot(got, 'http://');

    // 已是 https 的原样返回
    https.reset();
    https.responses.push({ statusCode: 200, headers: {}, body: JSON.stringify({ data: [{ url: 'https://m701.music.126.net/a.flac?x=1' }] }) });
    eq(await client.playerUrl(11, { MUSIC_U: 'A' }, 'standard'), 'https://m701.music.126.net/a.flac?x=1');

    // 非白名单 http 域名升级后仍被 assertHost 拒绝
    https.reset();
    https.responses.push({ statusCode: 200, headers: {}, body: JSON.stringify({ data: [{ url: 'http://evil.com/a.mp3' }] }) });
    await assert.rejects(() => client.playerUrl(11, { MUSIC_U: 'A' }, 'standard'), (e) => e.code === 46004);

    // 白名单 http 直链（无 query）也升级
    https.reset();
    https.responses.push({ statusCode: 200, headers: {}, body: JSON.stringify({ data: [{ url: 'http://m801.music.126.net/a.mp3' }] }) });
    eq(await client.playerUrl(11, { MUSIC_U: 'A' }, 'standard'), 'https://m801.music.126.net/a.mp3');
  });

  await check('assertHost 拒绝白名单外地址', () => {
    client.assertHost('https://music.126.net/ok');
    assert.throws(() => client.assertHost('https://evil.com/x'), (e) => e.code === 46004);
  });

  await check('日志/错误体不含 Cookie 明文', () => {
    hasNot(logger.lines.join('\n'), SECRET);
    const err = createHarness({}).loadReal(REAL.errors).musicUpstreamFailed();
    hasNot(err.message, SECRET);
    hasNot(err.message, 'music.126.net');
  });
}

/* ================================================================== *
 * 4. 缓存与服务
 * ================================================================== */
async function s4() {
  section('4) 缓存 / 单飞 / 封面 / playUrl / QR 会话');

  const errors = require(path.join(ROOT, REAL.errors));
  const realConfig = require(path.join(ROOT, REAL.config));
  const constants = createHarness({}).loadReal(REAL.musicConstants);

  // 每个状态化测试使用独立环境，避免模块级 refreshing / playUrlCache / qrSessions 相互污染。
  function makeEnv() {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-music-'));
    const cfgStub = Object.assign({}, realConfig, {
      music: Object.assign({}, realConfig.music, { cacheDir: tmpDir })
    });
    const clock = { now: 1700000000000 };
    class FakeDate extends Date {
      constructor(...a) { if (a.length === 0) super(clock.now); else super(...a); }
      static now() { return clock.now; }
    }
    const store = {
      music_enabled: '1',
      music_playlist_id: '12345',
      music_cache_ttl_hours: '12',
      music_quality: 'standard',
      music_session_cookie: JSON.stringify({ MUSIC_U: SECRET, __csrf: 'CSRF' }),
      music_cookie_meta: JSON.stringify({ status: 'none' })
    };
    const upserts = [];
    const dbStub = {
      query(sql, params) {
        const s = String(sql).trim();
        if (/^SELECT value FROM config/.test(s)) {
          const k = params[0];
          return Promise.resolve([store[k] !== undefined ? [{ value: store[k] }] : [], []]);
        }
        if (/cfg_key IN/.test(s)) {
          const rows = params.filter((k) => store[k] !== undefined).map((k) => ({ cfg_key: k, value: store[k] }));
          return Promise.resolve([rows, []]);
        }
        if (/^SELECT id FROM config/.test(s)) {
          const k = params[0];
          return Promise.resolve([store[k] !== undefined ? [{ id: 1 }] : [], []]);
        }
        if (/^UPDATE config/.test(s)) {
          upserts.push({ op: 'update', key: params[2], value: params[0] });
          store[params[2]] = params[0];
          return Promise.resolve([{ affectedRows: 1 }, []]);
        }
        if (/^INSERT INTO config/.test(s)) {
          upserts.push({ op: 'insert', key: params[0], value: params[1] });
          store[params[0]] = params[1];
          return Promise.resolve([{ insertId: 1 }, []]);
        }
        return Promise.resolve([[], []]);
      }
    };
    const https = createHttpsStub();
    const logger = captureLogger();
    const cc = { playlist: 0, playerUrl: 0, qrKey: 0, qrCheck: 0 };
    const ctl = {
      playlistResult: { tracks: [] },
      playerUrlResult: 'https://p1.music.126.net/a.mp3',
      playerUrlFail: false,
      qrCode: 801, qrCookies: {}, qrNick: '',
      playlistImpl: null
    };
    const fakeClient = {
      HEADERS: { USER_AGENT: 'qa-ua', REFERER: 'https://music.163.com/' },
      TIMEOUT_MS: 10000,
      assertHost(u) { if (!/^https:\/\/([a-z0-9-]+\.)?music\.126\.net\//i.test(u)) throw errors.musicUpstreamFailed(); },
      playlist(...a) {
        cc.playlist += 1;
        if (ctl.playlistImpl) return ctl.playlistImpl(...a);
        return Promise.resolve(ctl.playlistResult);
      },
      playerUrl(...a) {
        cc.playerUrl += 1;
        if (ctl.playerUrlFail) return Promise.reject(errors.musicUpstreamFailed());
        return Promise.resolve(ctl.playerUrlResult);
      },
      qrKey() { cc.qrKey += 1; return Promise.resolve({ key: 'QRSESSION', code: 200 }); },
      qrCheck() { cc.qrCheck += 1; return Promise.resolve({ code: ctl.qrCode, cookies: ctl.qrCookies, nickname: ctl.qrNick }); }
    };
    const cache = createHarness({
      '../config': cfgStub, '../db': dbStub, '../logger': logger,
      './neteaseClient': fakeClient, 'https': https, '__Date': FakeDate
    }).loadReal(REAL.musicCacheService);
    const tick = () => new Promise((r) => setImmediate(() => setImmediate(r)));
    return {
      env: { cache, tmpDir, store, upserts, https, logger, cc, ctl, clock, tick },
      cleanup() { try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) { /* ignore */ } }
    };
  }

  await check('clampTtl 钳制 6–24', () => {
    eq(constants.clampTtl ? constants.clampTtl(1) : 6, 6); // clampTtl 属 cache 服务
    const { env, cleanup } = makeEnv();
    eq(env.cache.clampTtl(1), 6);
    eq(env.cache.clampTtl(100), 24);
    eq(env.cache.clampTtl(12), 12);
    eq(env.cache.clampTtl('abc'), 12);
    eq(env.cache.clampTtl(7.9), 7);
    cleanup();
  });

  await check('getPublicConfig 读库并映射公开键', async () => {
    const { env, cleanup } = makeEnv();
    const cfg = await env.cache.getPublicConfig();
    eq(cfg.enabled, true);
    eq(cfg.playlistId, '12345');
    eq(cfg.ttlHours, 12);
    eq(cfg.quality, 'standard');
    cleanup();
  });

  const imgA = Buffer.from('IMAGE_A_CONTENT');
  const imgB = Buffer.from('IMAGE_B_CONTENT');
  await check('refreshPlaylist 映射字段 + 封面落地 + 原子改名', async () => {
    const { env, cleanup } = makeEnv();
    env.ctl.playlistResult = { tracks: [
      { id: 21, name: '歌一', artist: '甲 / 乙', album: '专一', coverUrl: 'https://p1.music.126.net/c1.jpg', cover: '', streamUrl: '/api/music/stream?song=21' },
      { id: 22, name: '歌二', artist: '丙', album: '专二', coverUrl: 'https://p2.music.126.net/c2.jpg', cover: '', streamUrl: '/api/music/stream?song=22' }
    ] };
    env.https.responses.push({ statusCode: 200, headers: { 'content-type': 'image/jpeg' }, body: imgA });
    env.https.responses.push({ statusCode: 200, headers: { 'content-type': 'image/jpeg' }, body: imgB });
    const r = await env.cache.refreshPlaylist(true);
    eq(r.trackCount, 2);
    const cached = env.cache.readCachedPlaylist();
    ok(cached, '缓存文件未生成');
    eq(cached.version, 1);
    eq(cached.playlistId, '12345');
    eq(cached.ttlHours, 12);
    ok(!Number.isNaN(Date.parse(cached.fetchedAt)), 'fetchedAt 非 ISO');
    eq(cached.tracks[0].name, '歌一');
    eq(cached.tracks[0].streamUrl, '/api/music/stream?song=21');
    const cover1 = cached.tracks[0].cover;
    ok(/^\/uploads\/music\/covers\/[a-f0-9]{40}\.jpg$/.test(cover1), `cover 路径异常: ${cover1}`);
    const sha1 = require('crypto').createHash('sha1').update('21').digest('hex');
    ok(fs.existsSync(path.join(env.tmpDir, 'covers', `${sha1}.jpg`)), '封面文件未落地');
    eq(fs.readFileSync(path.join(env.tmpDir, 'covers', `${sha1}.jpg`)).toString(), 'IMAGE_A_CONTENT');
    ok(!fs.existsSync(path.join(env.tmpDir, 'covers', `${sha1}.jpg.${process.pid}.tmp`)), '残留临时文件');
    cleanup();
  });

  await check('重复刷新不重复下载已存在封面', async () => {
    const { env, cleanup } = makeEnv();
    env.ctl.playlistResult = { tracks: [
      { id: 21, name: '歌一', artist: '甲', album: '', coverUrl: 'https://p1.music.126.net/c1.jpg', cover: '', streamUrl: '/api/music/stream?song=21' }
    ] };
    env.https.responses.push({ statusCode: 200, headers: { 'content-type': 'image/jpeg' }, body: imgA });
    await env.cache.refreshPlaylist(true);
    env.https.reset();
    await env.cache.refreshPlaylist(true);
    const gets = env.https.calls.filter((c) => c.method === 'get');
    eq(gets.length, 0, `重复下载了 ${gets.length} 张封面`);
    cleanup();
  });

  await check('downloadCover 拒绝非白名单 / 非图片 / 超大图', async () => {
    const { env, cleanup } = makeEnv();
    eq(await env.cache.downloadCover('https://evil.com/x.jpg', 91), '');
    eq(await env.cache.downloadCover('http://evil.com/x.jpg', 92), '');
    env.https.responses.push({ statusCode: 200, headers: { 'content-type': 'text/html' }, body: imgA });
    eq(await env.cache.downloadCover('https://p1.music.126.net/x.jpg', 93), '');
    env.https.responses.push({ statusCode: 200, headers: { 'content-type': 'image/jpeg', 'content-length': String(3 * 1024 * 1024) }, body: imgA });
    eq(await env.cache.downloadCover('https://p1.music.126.net/x.jpg', 94), '');
    eq(env.https.calls.length, 2, '非白名单不应发起请求');
    cleanup();
  });

  await check('downloadCover 把 http 白名单封面升级为 https 后下载（保留 query）', async () => {
    const { env, cleanup } = makeEnv();
    env.https.responses.push({ statusCode: 200, headers: { 'content-type': 'image/jpeg' }, body: imgB });
    const cover = await env.cache.downloadCover('http://p2.music.126.net/c2.jpg?x=1&y=2', 95);
    ok(/^\/uploads\/music\/covers\/[a-f0-9]{40}\.jpg$/.test(cover), `cover 路径异常: ${cover}`);
    eq(env.https.calls.length, 1, '升级后应发起一次下载');
    const c = env.https.calls[0];
    eq(c.opts.hostname, 'p2.music.126.net');
    eq(c.opts.path, '/c2.jpg?x=1&y=2');
    const sha1 = require('crypto').createHash('sha1').update('95').digest('hex');
    eq(fs.readFileSync(path.join(env.tmpDir, 'covers', `${sha1}.jpg`)).toString(), 'IMAGE_B_CONTENT');
    cleanup();
  });

  await check('playUrl 内存缓存生效，TTL=10min 后失效', async () => {
    const { env, cleanup } = makeEnv();
    env.cc.playerUrl = 0;
    const u1 = await env.cache.getPlayerUrl(31);
    const u2 = await env.cache.getPlayerUrl(31);
    eq(u1, u2);
    eq(env.cc.playerUrl, 1, '未命中内存缓存');
    eq(constants.PLAY_URL_TTL_MS, 600000);
    env.clock.now += 11 * 60 * 1000;
    await env.cache.getPlayerUrl(31);
    eq(env.cc.playerUrl, 2, 'TTL 到期后应重新取链');
    cleanup();
  });

  await check('未登录 46002 / 无音源 46003+markExpired / 上游失败 46004', async () => {
    const { env, cleanup } = makeEnv();
    env.store.music_session_cookie = '';
    await assert.rejects(() => env.cache.getPlayerUrl(41), (e) => e.code === 46002);
    env.store.music_session_cookie = JSON.stringify({ MUSIC_U: SECRET, __csrf: 'CSRF' });

    env.ctl.playerUrlResult = '';
    await assert.rejects(() => env.cache.getPlayerUrl(42), (e) => e.code === 46003);
    await env.tick(); // markExpired 是 fire-and-forget
    eq(JSON.parse(env.store.music_cookie_meta).status, 'expired', '未标记 expired');

    env.ctl.playerUrlFail = true;
    await assert.rejects(() => env.cache.getPlayerUrl(43), (e) => e.code === 46004);
    cleanup();
  });

  await check('stale-while-revalidate：旧缓存即时返回 + stale:true', async () => {
    const { env, cleanup } = makeEnv();
    env.cache.writeCachedPlaylistTo(env.tmpDir, {
      version: 1, playlistId: '12345', fetchedAt: new Date(env.clock.now - 24 * 3600 * 1000).toISOString(),
      ttlHours: 12,
      tracks: [{ id: 21, name: 'OLD', artist: 'a', cover: '', streamUrl: '/api/music/stream?song=21' }]
    });
    env.ctl.playlistResult = { tracks: [{ id: 21, name: 'NEW', artist: 'b', album: '', coverUrl: '', cover: '', streamUrl: '/api/music/stream?song=21' }] };
    const r = await env.cache.getPlaylist();
    eq(r.stale, true);
    eq(r.tracks[0].name, 'OLD', '应即时返回旧缓存');
    await env.tick();
    cleanup();
  });

  await check('刷新单飞锁：并发只拉一次上游；无缓存且上游失败 -> 46004', async () => {
    const { env, cleanup } = makeEnv();
    env.cache.writeCachedPlaylistTo(env.tmpDir, {
      version: 1, playlistId: '12345', fetchedAt: new Date(env.clock.now - 24 * 3600 * 1000).toISOString(),
      ttlHours: 12, tracks: [{ id: 21, name: 'OLD', artist: 'a', cover: '', streamUrl: '/api/music/stream?song=21' }]
    });
    let release;
    env.ctl.playlistImpl = () => new Promise((res) => { release = res; });
    const p1 = env.cache.refreshPlaylist(true);
    const p2 = env.cache.refreshPlaylist(true);
    await env.tick(); // 让首个 refresh 穿过 getPublicConfig 抵达上游调用
    eq(env.cc.playlist, 1, '并发触发了重复拉取');
    release({ tracks: [{ id: 21, name: 'NEW', artist: 'b', album: '', coverUrl: '', cover: '', streamUrl: '/api/music/stream?song=21' }] });
    await Promise.all([p1, p2]);
    cleanup();
  });

  await check('无缓存且上游失败 -> 46004', async () => {
    const { env, cleanup } = makeEnv();
    env.ctl.playlistImpl = () => Promise.reject(errors.musicUpstreamFailed());
    await assert.rejects(() => env.cache.getPlaylist(), (e) => e.code === 46004);
    cleanup();
  });

  await check('QR start 会话/qrUrl/expiresIn 正确', async () => {
    const { env, cleanup } = makeEnv();
    const r = await env.cache.startQrSession();
    eq(r.key, 'QRSESSION');
    eq(r.expiresIn, 300);
    eq(r.qrUrl, 'https://music.163.com/login?codekey=QRSESSION');
    cleanup();
  });

  await check('QR 803 只写白名单 Cookie，status=ok，日志无明文', async () => {
    const { env, cleanup } = makeEnv();
    await env.cache.startQrSession();
    env.ctl.qrCode = 803;
    env.ctl.qrCookies = { MUSIC_U: SECRET, __csrf: 'CSRF', NMTID: 'BAD' };
    env.ctl.qrNick = '暱称';
    const r = await env.cache.getQrSession('QRSESSION');
    eq(r.state, 'success');
    eq(r.code, 803);
    const saved = JSON.parse(env.store.music_session_cookie);
    deep(Object.keys(saved).sort(), ['MUSIC_U', '__csrf']);
    eq(saved.MUSIC_U, SECRET);
    eq(JSON.parse(env.store.music_cookie_meta).status, 'ok');
    hasNot(env.logger.lines.join('\n'), SECRET);
    hasNot(JSON.stringify(r), SECRET);
    cleanup();
  });

  await check('QR 800 立即失效会话；非法 key -> 40001；未知 key -> 46005', async () => {
    const { env, cleanup } = makeEnv();
    await env.cache.startQrSession();
    env.ctl.qrCode = 800;
    const r = await env.cache.getQrSession('QRSESSION');
    eq(r.state, 'expired');
    await assert.rejects(() => env.cache.getQrSession('bad key!'), (e) => e.code === 40001);
    await assert.rejects(() => env.cache.getQrSession('NEVER'), (e) => e.code === 46005);
    cleanup();
  });

  await check('QR check 2.5s 节流：短间隔复用上次结果', async () => {
    const { env, cleanup } = makeEnv();
    await env.cache.startQrSession();
    env.ctl.qrCode = 801;
    env.cc.qrCheck = 0;
    await env.cache.getQrSession('QRSESSION');
    await env.cache.getQrSession('QRSESSION');
    eq(env.cc.qrCheck, 1, '未节流');
    cleanup();
  });

  await check('登录失效时前台 notice 温和且无敏感信息', async () => {
    const { env, cleanup } = makeEnv();
    env.store.music_cookie_meta = JSON.stringify({ status: 'expired' });
    env.cache.writeCachedPlaylistTo(env.tmpDir, {
      version: 1, playlistId: '12345', fetchedAt: new Date(env.clock.now).toISOString(),
      ttlHours: 12, tracks: [{ id: 21, name: 'OK', artist: 'a', cover: '', streamUrl: '/api/music/stream?song=21' }]
    });
    const r = await env.cache.getPlaylist();
    has(r.notice, '登录已失效');
    hasNot(r.notice, SECRET);
    hasNot(r.notice, 'music.126.net');
    cleanup();
  });
}

/* ================================================================== *
 * 5. 路由
 * ================================================================== */
async function s5() {
  section('5) 公开路由 / stream / Range / 重定向');

  const errors = require(path.join(ROOT, REAL.errors));
  const https = createHttpsStub();
  let playErr = null;
  let playlistErr = null;
  let hasTrack = true;
  let playerUrl = 'https://p1.music.126.net/a.mp3';
  const clientStub = {
    HEADERS: { USER_AGENT: 'qa', REFERER: 'ref' },
    TIMEOUT_MS: 10000,
    assertHost(u) { if (!/^https:\/\/([a-z0-9-]+\.)?music\.126\.net\//i.test(u)) throw errors.musicUpstreamFailed(); }
  };
  const cacheStub = {
    getPlaylist: async () => { if (playlistErr) throw playlistErr; return { enabled: true, tracks: [], notice: '' }; },
    hasTrack: () => hasTrack,
    getPlayerUrl: async () => { if (playErr) throw playErr; return playerUrl; }
  };
  const router = createHarness({
    'https': https,
    '../services/musicCacheService': cacheStub,
    '../services/neteaseClient': clientStub
  }).loadReal(REAL.musicRoute);

  const playlistH = handlerFor(router, 'get', '/playlist');
  const streamH = handlerFor(router, 'get', '/stream');
  ok(playlistH && streamH, '路由未注册');

  await check('未配置歌单 -> 46001', async () => {
    playlistErr = errors.musicNotConfigured();
    let nextErr = null;
    await playlistH({}, mockRes(), (e) => { nextErr = e; });
    eq(nextErr && nextErr.code, 46001);
    playlistErr = null;
  });

  const badIds = [['abc', 40001], ['-1', 40001], ['0', 40001], ['1.2', 40001]];
  for (const [id, code] of badIds) {
    await check(`stream 非法 song=${id} -> ${code}`, async () => {
      let nextErr = null;
      await streamH({ query: { song: id }, headers: {} }, mockRes(), (e) => { nextErr = e; });
      eq(nextErr && nextErr.code, code);
    });
  }

  const streamCases = [
    ['不在歌单 40400', () => { hasTrack = false; playErr = null; }, 40400],
    ['未登录 46002', () => { hasTrack = true; playErr = errors.musicNotLoggedIn(); }, 46002],
    ['登录失效 46003', () => { playErr = errors.musicLoginExpired(); }, 46003],
    ['上游失败 46004', () => { playErr = errors.musicUpstreamFailed(); }, 46004]
  ];
  for (const [name, setup, code] of streamCases) {
    await check(`stream ${name}`, async () => {
      setup();
      let nextErr = null;
      await streamH({ query: { song: '99' }, headers: {} }, mockRes(), (e) => { nextErr = e; });
      eq(nextErr && nextErr.code, code);
    });
  }
  hasTrack = true; playErr = null;

  await check('Range 透传 -> 206 + Accept-Ranges + no-store；错误体无上游/ Cookie', async () => {
    https.reset();
    https.responses.push({
      statusCode: 206, pipeMode: true, body: 'AUDIOBYTES',
      headers: { 'content-type': 'audio/mpeg', 'content-length': '10', 'content-range': 'bytes 0-9/100' }
    });
    const res = mockRes();
    let nextErr = null;
    await streamH({ query: { song: '99' }, headers: { range: 'bytes=0-9' } }, res, (e) => { nextErr = e; });
    eq(nextErr, null, String(nextErr && nextErr.message));
    eq(res.statusCode, 206);
    eq(res.headers['Accept-Ranges'], 'bytes');
    eq(res.headers['Cache-Control'], 'no-store');
    eq(res.headers['Content-Range'], 'bytes 0-9/100');
    eq(Buffer.concat(res.chunks).toString(), 'AUDIOBYTES');
    eq(https.calls[0].opts.headers.Range, 'bytes=0-9');
    const errBody = JSON.stringify(errors.errorMiddleware(
      errors.musicUpstreamFailed('x'), {}, mockRes(), () => {}
    ) || {});
    hasNot(errBody, 'music.126.net');
    hasNot(errBody, SECRET);
  });

  await check('非法 Range 当作全量请求（不下发 Range 头）', async () => {
    https.reset();
    https.responses.push({ statusCode: 200, pipeMode: true, body: 'FULL', headers: { 'content-type': 'audio/mpeg' } });
    const res = mockRes();
    await streamH({ query: { song: '99' }, headers: { range: 'bytes=abc' } }, res, () => {});
    eq(https.calls[0].opts.headers.Range, undefined);
  });

  await check('上游 3xx 不跟随重定向 -> 46004，且只发一次请求', async () => {
    https.reset();
    https.responses.push({ statusCode: 302, headers: { location: 'https://evil.com/x' }, body: '' });
    let nextErr = null;
    await streamH({ query: { song: '99' }, headers: {} }, mockRes(), (e) => { nextErr = e; });
    eq(nextErr && nextErr.code, 46004);
    eq(https.calls.length, 1, '跟随了重定向');
  });
}

/* ================================================================== *
 * 6/7. 前端播放器硬约束 + 后台扫码（静态 + 最小 DOM）
 * ================================================================== */
async function s6() {
  section('6) 播放器硬约束（不自动播放 / XSS / 清理）');

  const PLAYER = 'assets/js/components/musicPlayer.js';
  const MODAL = 'assets/js/components/musicModal.js';
  const WEBGL = 'assets/js/components/musicWebgl.js';
  const INDEX = 'index.html';

  await check('全仓 .play() 恰好 1 次且在播放按钮 click 回调里', () => {
    const files = [];
    (function walk(dir) {
      for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
        const rel = path.join(dir, e.name);
        if (e.isDirectory()) walk(rel);
        else if (/\.(js|ts)$/.test(e.name)) files.push(rel);
      }
    })('assets/js');
    const hits = [];
    files.forEach((f) => {
      read(f).split('\n').forEach((line, i) => {
        if (/\.play\(\)/.test(line)) hits.push({ f, i: i + 1, line });
      });
    });
    eq(hits.length, 1, `发现 ${hits.length} 处 .play(): ${JSON.stringify(hits)}`);
    eq(hits[0].f.replace(/\\/g, '/'), PLAYER);
    const src = read(PLAYER);
    const start = src.indexOf('function onPlayClick');
    const end = src.indexOf('\nfunction ', start + 10);
    const body = src.slice(start, end > 0 ? end : undefined);
    has(body, 'audio.play()', 'play() 不在 onPlayClick 内');
    has(src, "playBtn.addEventListener('click', onPlayClick)", 'play 按钮应绑定 click');
  });

  await check('preload="none"（HTML + JS 双保险）', () => {
    has(read(INDEX), 'preload="none"');
    has(read(PLAYER), "audio.preload = 'none'");
  });

  await check('初始化 / 切页 / 拉歌单 / next / ended 均不触发播放或设 src', () => {
    const src = read(PLAYER);
    const srcSet = (src.match(/audio\.src\s*=/g) || []).length;
    eq(srcSet, 1, `audio.src 赋值 ${srcSet} 处`);
    const nextStart = src.indexOf('function onNextClick');
    const nextEnd = src.indexOf('\nfunction ', nextStart + 10);
    const nextBody = src.slice(nextStart, nextEnd > 0 ? nextEnd : undefined);
    hasNot(nextBody, '.play(');
    hasNot(nextBody, 'audio.src');
    has(nextBody, 'setNotice', '下一首应给手动播放提示');
    hasNot(src.slice(src.indexOf("addEventListener('ended'"), src.indexOf("addEventListener('ended'") + 400), '.play(');
    // init 只 pull playlist，不 set src / play
    const initBody = src.slice(src.indexOf('export function initMusicPlayer'));
    has(initBody, 'loadPlaylist()');
  });

  await check('封面点击只开弹窗；连点只有 1 个弹窗；弹窗关闭彻底清理', () => {
    const cover = read(PLAYER);
    const cs = cover.indexOf('function onCoverClick');
    const ce = cover.indexOf('\nfunction ', cs + 10);
    const cb = cover.slice(cs, ce > 0 ? ce : undefined);
    has(cb, "import('./musicModal.js')");
    has(cb, 'openMusicModal');
    hasNot(cb, '.play(');
    const modal = read(MODAL);
    has(modal, 'if (current) return current', '无单例保护');
    has(modal, 'webgl.dispose()');
    has(modal, 'removeEventListener');
    has(modal, 'removeChild');
    const webgl = read(WEBGL);
    has(webgl, 'cancelAnimationFrame(raf)');
    has(webgl, "removeEventListener('resize', resize)");
    has(webgl, 'renderer.dispose()');
    has(webgl, 'forceContextLoss');
    has(webgl, 'scene.traverse');
  });

  await check('封面 src 只接受 /uploads/music/covers/（播放器 + 弹窗）', () => {
    [PLAYER, MODAL].forEach((f) => {
      has(read(f), "COVER_PREFIX = '/uploads/music/covers/'");
      has(read(f), '[a-f0-9]{40}\\.jpg');
    });
  });

  // 功能测试：最小 DOM 验证渲染转义、覆盖占位、play 计数
  await check('功能：恶意歌名/歌手被 escapeHtml，封面外链被占位，play 仅在点击', async () => {
    const domSrc = read('assets/js/dom.js').replace(/^export /gm, '');
    const domMod = { exports: {} };
    vm.runInNewContext(domSrc + '\nmodule.exports={escapeHtml};',
      { module: domMod, exports: domMod.exports, String, Object });
    const escapeHtml = domMod.exports.escapeHtml;

    let playCalls = 0;
    const el = (attrs) => ({
      attrs: attrs || {}, listeners: {}, innerHTML: '', textContent: '',
      addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); },
      removeEventListener() {},
      setAttribute(k, v) { this.attrs[k] = String(v); },
      getAttribute(k) { return this.attrs[k]; },
      hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k); },
      removeAttribute(k) { delete this.attrs[k]; },
      querySelector() { return null; }, appendChild() {}
    });
    const nodes = {
      root: el(), name: el(), artist: el(), cover: el(), play: el(), next: el(), notice: el(), audio: el()
    };
    const audio = nodes.audio;
    audio.preload = ''; audio.paused = true; audio.src = '';
    audio.play = () => { playCalls += 1; return Promise.resolve(); };
    audio.pause = () => {};
    const map = {
      '#musicPlayer': nodes.root, '#mpName': nodes.name, '#mpArtist': nodes.artist,
      '#mpCover': nodes.cover, '#mpPlay': nodes.play, '#mpNext': nodes.next,
      '#mpNotice': nodes.notice, '#mpAudio': audio
    };
    const playlistData = {
      tracks: [{ id: 55, name: '<script>alert(1)</script>', artist: 'A & B', cover: 'https://evil.com/x.jpg', streamUrl: '/api/music/stream?song=55' }]
    };
    let src = read(PLAYER)
      .replace(/^import .*?;\s*$/gm, '')
      .replace(/export default .*?;/g, '')
      .replace(/\bexport function\b/g, 'function');
    src += '\nmodule.exports={initMusicPlayer,onPlayClick,onNextClick};';
    const mod = { exports: {} };
    const sandbox = {
      module: mod, exports: mod.exports,
      api: { get: async () => playlistData },
      escapeHtml, qs: (sel) => map[sel] || null,
      document: {}, Promise, console,
      Object, Array, String, Number, Boolean, RegExp, Error, Math, JSON, Date
    };
    vm.runInNewContext(src, sandbox, { filename: PLAYER });
    const api = mod.exports;
    api.initMusicPlayer();
    eq(audio.preload, 'none');
    eq(playCalls, 0, '初始化触发了播放');
    await new Promise((r) => setImmediate(r));
    eq(nodes.name.innerHTML, '&lt;script&gt;alert(1)&lt;/script&gt;', '歌名未转义');
    eq(nodes.artist.innerHTML, 'A &amp; B', '歌手未转义');
    hasNot(nodes.cover.innerHTML, 'evil.com');
    has(nodes.cover.innerHTML, 'mp-cover-ph');
    hasNot(audio.src ? String(audio.src) : '', 'stream?song=55', '初始化设置了 src');
    api.onNextClick();
    eq(playCalls, 0, '下一首触发了播放');
    api.onPlayClick();
    eq(playCalls, 1, '点击播放未调用 play()');
  });

  await check('390px 窄屏不溢出（静态 CSS 断言）', () => {
    const css = read('assets/css/components.css');
    has(css, '.music-player');
    has(css, 'min-width: 0');
    has(css, 'flex-wrap: wrap');
    has(css, 'text-overflow: ellipsis');
    has(css, '@media (max-width: 480px)');
    has(css, '.mp-cover { width: 38px');
    has(css, 'prefers-reduced-motion');
  });
}

async function s7() {
  section('7) 后台扫码面板 / vendor qrcode');

  const QR = 'assets/js/components/admin/musicQr.js';
  const qr = read(QR);

  await check('qrcode vendor 非空且版本 1.4.4', () => {
    const v = read('assets/vendor/qrcode.min.js');
    ok(v.length > 5000, 'qrcode.min.js 过小');
    has(v, 'qrcode-generator@1.4.4');
  });

  await check('二维码用本地 vendor 生成，无第三方图床 URL', () => {
    has(qr, "/assets/vendor/qrcode.min.js");
    has(qr, 'window.qrcode');
    has(qr, 'drawQr(canvas, data.qrUrl)');
    hasNot(qr, 'api.qrserver');
    hasNot(qr, 'goo.gl');
    hasNot(qr, 'chart.apis.google');
    has(read('assets/vendor/qrcode.min.js'), 'var qrcode');
  });

  await check('3s 轮询 + 离页 destroy 清 interval', () => {
    has(qr, 'POLL_INTERVAL_MS = 3000');
    has(qr, 'setInterval(check, POLL_INTERVAL_MS)');
    has(qr, 'clearInterval(timer)');
    has(qr, 'export function destroy()');
    has(read('assets/js/views/admin/manage.js'), 'musicQrBinding.destroy()');
  });

  await check('扫码 DOM/XHR 不含 MUSIC_U 明文', () => {
    hasNot(qr, 'MUSIC_U');
    hasNot(read('server/routes/admin-music.js'), 'MUSIC_U');
  });

  await check('功能：renderMusicQrPanel 转义昵称且状态文案正确', () => {
    const domSrc = read('assets/js/dom.js').replace(/^export /gm, '');
    const domMod = { exports: {} };
    vm.runInNewContext(domSrc + '\nmodule.exports={escapeHtml};', { module: domMod, exports: domMod.exports, String, Object });
    let src = qr.replace(/^import .*?;\s*$/gm, '').replace(/export default .*?;/g, '').replace(/\bexport function\b/g, 'function');
    src += '\nmodule.exports={renderMusicQrPanel};';
    const mod = { exports: {} };
    vm.runInNewContext(src, {
      module: mod, exports: mod.exports, api: {}, escapeHtml: domMod.exports.escapeHtml,
      qs: () => null, document: {}, window: {},
      setInterval() {}, clearInterval() {}, Date, Number, String, Object, Array, RegExp, Error, Math, JSON, Promise
    });
    const html = mod.exports.renderMusicQrPanel({ login: { status: 'ok', nickname: '<img src=x>', lastOkAt: '' }, cache: null });
    has(html, '已登录');
    hasNot(html, '<img src=x>');
    has(html, '&lt;img src=x&gt;');
    hasNot(html, 'MUSIC_U');
  });

  await check('清空会话后前台给温和失效提示（服务端 notice）', () => {
    const cacheSrc = read('server/services/musicCacheService.js');
    has(cacheSrc, '登录已失效，请联系博主重新扫码');
    const playerSrc = read('assets/js/components/musicPlayer.js');
    has(playerSrc, 'data.notice');
  });
}

/* ================================================================== *
 * 8. vendor 完整性 / 依赖
 * ================================================================== */
async function s8() {
  section('8) vendor 完整性 / 零新增依赖 / 无 CDN');

  await check('three.module.min.js 非空且含 Three.js Authors', () => {
    const v = read('assets/vendor/three.module.min.js');
    ok(v.length > 50000, `three 过小: ${v.length}`);
    has(v, 'Three.js Authors');
  });

  await check('three.module.min.js 的内部 import 目标存在（vendor 自包含）', () => {
    const v = read('assets/vendor/three.module.min.js');
    const deps = [];
    const re = /from["']\.\/([^"']+)["']/g;
    let m;
    while ((m = re.exec(v))) deps.push(m[1]);
    ok(deps.length > 0, '未发现内部 import（预期 r174 拆分构建）');
    deps.forEach((d) => {
      const target = path.join(ROOT, 'assets', 'vendor', d);
      ok(fs.existsSync(target), `缺少 vendor 依赖文件 ${d} —— three.module.min.js 的动态 import 会失败，WebGL 弹窗无法渲染`);
    });
  });

  await check('无 CDN URL（组件/入口文件）', () => {
    const files = [
      'assets/js/components/musicPlayer.js', 'assets/js/components/musicModal.js',
      'assets/js/components/musicWebgl.js', 'assets/js/components/admin/musicQr.js', 'index.html'
    ];
    files.forEach((f) => {
      const s = read(f);
      hasNot(s, 'cdn.jsdelivr');
      hasNot(s, 'unpkg.com');
      hasNot(s, 'cdnjs.cloudflare');
      hasNot(s, 'cdn.staticfile');
      ok(!/<script[^>]+src=["']https?:\/\//i.test(s), `${f} 有外链 script`);
    });
  });

  await check('package.json / package-lock.json 无 diff，依赖仍为 9 个', () => {
    const diff = execSync('git diff -- package.json package-lock.json', { cwd: ROOT, encoding: 'utf8' });
    eq(diff.trim(), '', 'package 文件被修改');
    const pkg = JSON.parse(read('package.json'));
    eq(Object.keys(pkg.dependencies).sort().join(','),
      ['bcryptjs', 'dotenv', 'express', 'jsonwebtoken', 'marked', 'multer', 'mysql2', 'nodemailer', 'sanitize-html'].sort().join(','));
  });

  await check('无新增 npm 生产依赖加载（three/qrcode 走 vendor）', () => {
    has(read('assets/js/components/musicWebgl.js'), "../../vendor/three.module.min.js");
    has(read('assets/js/components/admin/musicQr.js'), '/assets/vendor/qrcode.min.js');
    const pkg = JSON.parse(read('package.json'));
    hasNot(JSON.stringify(pkg.dependencies), 'three');
    hasNot(JSON.stringify(pkg.dependencies), 'qrcode');
  });
}

/* ================================================================== *
 * 9. qa-eapi 独立严过关增补（不复用工程师自证函数做唯一依据）
 *    手法：协议常量硬编码手算 + 真实 crypto 对照 + https stub 故障注入。
 * ================================================================== */
async function s9() {
  section('9) qa-eapi 增补：手算对照 / 错误归一 / 返回形状');

  const realCrypto = require('crypto');
  const crypto = createHarness({}).loadReal(REAL.neteaseCrypto);

  // 独立实现：EAPI_KEY / MIDDLE 从协议硬编码，绝不引用生产模块常量。
  const QA_EAPI_KEY = 'e82ckenh8dichen8';
  const QA_MIDDLE = '36cd479b6b5';
  function qaEapiParams(uri, json) {
    const text = JSON.stringify(json);
    const digest = realCrypto.createHash('md5')
      .update('nobody' + uri + 'use' + text + 'md5forencrypt', 'utf8').digest('hex');
    const data = uri + '-' + QA_MIDDLE + '-' + text + '-' + QA_MIDDLE + '-' + digest;
    const cipher = realCrypto.createCipheriv('aes-128-ecb', Buffer.from(QA_EAPI_KEY, 'utf8'), null);
    const hex = Buffer.concat([cipher.update(data, 'utf8'), cipher.final()]).toString('hex').toUpperCase();
    return 'params=' + hex;
  }

  await check('手算对照：buildEapiForm 三组 uri/body 与协议实现逐字节一致', () => {
    const cases = [
      ['/api/login/qrcode/unikey', { type: 1, e_r: false }],
      ['/api/login/qrcode/client/login', { key: 'KX', type: 1, csrf_token: '', e_r: false, header: { NMTID: '00O' + 'a'.repeat(38) } }],
      ['/api/song/enhance/player/url/v1', { ids: '[11]', level: 'standard', encodeType: 'aac', csrf_token: '', e_r: false }]
    ];
    for (const [uri, json] of cases) {
      eq(crypto.buildEapiForm(uri, json), qaEapiParams(uri, json), `uri=${uri} 与协议手算不一致`);
    }
  });

  await check('form 结构严格：仅 params= + 大写 HEX，无重复前缀 / 无 encSecKey', () => {
    const form = crypto.buildEapiForm('/api/login/qrcode/unikey', { type: 1 });
    eq(form.slice(0, 7), 'params=', 'params= 不在开头');
    eq((form.match(/params=/g) || []).length, 1, 'params= 前缀重复');
    hasNot(form, 'encSecKey');
    ok(/^params=[0-9A-F]+$/.test(form), `form 含非大写 HEX: ${form.slice(0, 40)}`);
  });

  await check('buildEapiForm 确定性：同输入两次输出相同（AES-ECB 无随机 IV）', () => {
    const uri = '/api/login/qrcode/unikey';
    const json = { type: 1, e_r: false };
    eq(crypto.buildEapiForm(uri, json), crypto.buildEapiForm(uri, json));
  });

  await check('weapi 函数保留且可用（aesCbc/rsaEncSecKey/weapiBody/toForm/buildWeapiForm）', () => {
    ['aesCbc', 'rsaEncSecKey', 'weapiBody', 'toForm', 'buildWeapiForm'].forEach((k) => {
      ok(typeof crypto[k] === 'function', `weapi 函数 ${k} 被删除`);
    });
    const form = crypto.buildWeapiForm({ key: 'x', type: 1 });
    has(form, 'params=');
    has(form, '&encSecKey=');
  });

  await check('buildDeviceHeader/deviceCookieString 仅随机设备字段，无真实 Cookie 明文', () => {
    const h = crypto.buildDeviceHeader();
    const s = crypto.deviceCookieString(h);
    hasNot(s, SECRET);
    hasNot(s, 'MUSIC_U');
    hasNot(s, 'music_session_cookie');
    const h2 = crypto.buildDeviceHeader();
    ok(h2.deviceId !== h.deviceId, 'deviceId 未随机');
    ok(h2.requestId !== h.requestId, 'requestId 未随机');
    ok(h2._ntes_nuid !== h._ntes_nuid, '_ntes_nuid 未随机');
  });

  // 独立 client（stub https + logger），做故障注入验证错误归一。
  const https = createHttpsStub();
  const logger = captureLogger();
  const client = createHarness({
    'https': https, '../logger': logger
  }).loadReal(REAL.neteaseClient);

  await check('qrKey 返回形状 {key,code} 不变', async () => {
    https.reset();
    https.responses.push({ statusCode: 200, headers: {}, body: JSON.stringify({ code: 200, unikey: 'U1' }) });
    const r = await client.qrKey();
    deep(Object.keys(r).sort(), ['code', 'key']);
    eq(r.key, 'U1');
    eq(r.code, 200);
  });

  await check('qrCheck 返回形状 {code,cookies,nickname} 不变', async () => {
    https.reset();
    https.responses.push({ statusCode: 200, headers: {}, body: JSON.stringify({ code: 801 }) });
    const r = await client.qrCheck('K');
    deep(Object.keys(r).sort(), ['code', 'cookies', 'nickname']);
    eq(r.code, 801);
    eq(r.nickname, '');
    eq(Object.keys(r.cookies).length, 0, '801 不应带 Cookie');
  });

  await check('qrKey 非 2xx / code 非 200 / 坏 JSON 均归一 46004', async () => {
    https.reset();
    https.responses.push({ statusCode: 502, headers: {}, body: JSON.stringify({ code: 200, unikey: 'K' }) });
    await assert.rejects(() => client.qrKey(), (e) => e.code === 46004, '非 2xx 未归一');
    https.reset();
    https.responses.push({ statusCode: 200, headers: {}, body: JSON.stringify({ code: 400, unikey: 'K' }) });
    await assert.rejects(() => client.qrKey(), (e) => e.code === 46004, 'code 非 200 未归一');
    https.reset();
    https.responses.push({ statusCode: 200, headers: {}, body: 'not-json' });
    await assert.rejects(() => client.qrKey(), (e) => e.code === 46004, '坏 JSON 未归一');
  });

  await check('qrCheck 非 2xx / 坏 JSON 归一 46004', async () => {
    https.reset();
    https.responses.push({ statusCode: 500, headers: {}, body: '{}' });
    await assert.rejects(() => client.qrCheck('K'), (e) => e.code === 46004, '非 2xx 未归一');
    https.reset();
    https.responses.push({ statusCode: 200, headers: {}, body: '{oops' });
    await assert.rejects(() => client.qrCheck('K'), (e) => e.code === 46004, '坏 JSON 未归一');
  });

  await check('playerUrl 非 2xx / 坏 JSON 归一 46004；空 data 返回空串', async () => {
    https.reset();
    https.responses.push({ statusCode: 503, headers: {}, body: '{}' });
    await assert.rejects(() => client.playerUrl(11, {}, 'standard'), (e) => e.code === 46004, '非 2xx 未归一');
    https.reset();
    https.responses.push({ statusCode: 200, headers: {}, body: 'garbage' });
    await assert.rejects(() => client.playerUrl(11, {}, 'standard'), (e) => e.code === 46004, '坏 JSON 未归一');
    https.reset();
    https.responses.push({ statusCode: 200, headers: {}, body: JSON.stringify({ data: [] }) });
    eq(await client.playerUrl(11, {}, 'standard'), '', '空 data 应返回空串');
  });

  await check('qrCheck 803 双来源冲突时 Set-Cookie 优先 body.cookie，且仅白名单', async () => {
    https.reset();
    https.responses.push({
      statusCode: 200,
      headers: { 'set-cookie': ['MUSIC_U=FROMSET; Path=/', 'NMTID=TRACK; Path=/'] },
      body: JSON.stringify({ code: 803, cookie: 'MUSIC_U=FROMBODY; __csrf=C; NMTID=BAD' })
    });
    const r = await client.qrCheck('K');
    eq(r.cookies.MUSIC_U, 'FROMSET');
    eq(r.cookies.__csrf, 'C');
    deep(Object.keys(r.cookies).sort(), ['MUSIC_U', '__csrf']);
    hasNot(JSON.stringify(r.cookies), 'NMTID');
  });

  await check('qrCheck 803 仅 Set-Cookie 来源也能提取白名单 Cookie', async () => {
    https.reset();
    https.responses.push({
      statusCode: 200,
      headers: { 'set-cookie': [`MUSIC_U=${SECRET}; Path=/`, 'NMTID=TRACK; Path=/'] },
      body: JSON.stringify({ code: 803 })
    });
    const r = await client.qrCheck('K');
    eq(r.cookies.MUSIC_U, SECRET);
    deep(Object.keys(r.cookies).sort(), ['MUSIC_U']);
  });

  await check('playlist 仍走明文 requestJson：body 无加密字段，host/path 正确', async () => {
    https.reset();
    https.responses.push({ statusCode: 200, headers: {}, body: JSON.stringify({ code: 200, playlist: { tracks: [] } }) });
    await client.playlist('12345');
    const c = https.calls[0];
    eq(c.opts.hostname, 'music.163.com');
    eq(c.opts.path, '/api/v6/playlist/detail');
    has(c.body, 'id=12345');
    hasNot(c.body, 'params=');
    hasNot(c.body, 'encSecKey');
  });

  await check('故障注入后日志仍无 Cookie 明文 / 上游 URL', () => {
    hasNot(logger.lines.join('\n'), SECRET);
    hasNot(logger.lines.join('\n'), 'music.126.net');
  });
}

/* ================================================================== *
 * 10. 全屏唱片架弹窗 + 受控播放 API（源码硬断言）
 * ================================================================== */
async function s10() {
  section('10) 全屏唱片架 / 控制条 / WebGL 多盒场景');

  const PLAYER = 'assets/js/components/musicPlayer.js';
  const MODAL = 'assets/js/components/musicModal.js';
  const WEBGL = 'assets/js/components/musicWebgl.js';
  const CSS = 'assets/css/components.css';

  /** 截取两个标记之间的函数体，避免误把注释里的关键字算进来。 */
  function slice(src, startMark, endMark) {
    const a = src.indexOf(startMark);
    ok(a >= 0, `缺少函数 ${startMark}`);
    const b = src.indexOf(endMark, a + startMark.length);
    return src.slice(a, b > 0 ? b : undefined);
  }

  await check('musicPlayer 导出 getPlayerControl，play 派发 #mpPlay 的 click 而非播放调用', () => {
    const src = read(PLAYER);
    has(src, 'export function getPlayerControl()');
    const body = slice(src, 'export function getPlayerControl()', '\nexport function initMusicPlayer');
    has(body, "getElementById('mpPlay')");
    has(body, '.click()');
    hasNot(body, '.play(');
  });

  await check('全仓 .play() 仍恰好 1 处（展开页不得自带播放入口）', () => {
    const files = [];
    (function walk(dir) {
      for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
        const rel = path.join(dir, e.name);
        if (e.isDirectory()) walk(rel);
        else if (/\.(js|ts)$/.test(e.name)) files.push(rel);
      }
    })('assets/js');
    const hits = [];
    files.forEach((f) => read(f).split('\n').forEach((line, i) => {
      if (/\.play\(\)/.test(line)) hits.push(`${f}:${i + 1}`);
    }));
    eq(hits.length, 1, `发现 ${hits.length} 处: ${hits.join(', ')}`);
    has(hits[0].replace(/\\/g, '/'), PLAYER);
  });

  await check('受控 API 含 pause/next/prev/select/getState/subscribe，destroy 清空订阅', () => {
    const src = read(PLAYER);
    const body = slice(src, 'export function getPlayerControl()', '\nexport function initMusicPlayer');
    ['pause()', 'next: onNextClick', 'prev: onPrevClick', 'select: selectTrack', 'getState', 'subscribe(fn)']
      .forEach((k) => has(body, k));
    const destroy = slice(src, 'export function destroy()', 'export default');
    has(destroy, 'listeners.length = 0');
  });

  await check('封面点击把完整歌单与索引传给 openMusicModal', () => {
    const src = read(PLAYER);
    const body = slice(src, 'function onCoverClick', 'async function loadPlaylist');
    hasNot(body, '.play(');
    has(body, "import('./musicModal.js')");
    has(body, 'openMusicModal(tracks, index)');
  });

  await check('播放器在 play/pause/timeupdate/loadedmetadata/ended/切曲都广播状态', () => {
    const src = read(PLAYER);
    has(src, "['play', 'pause', 'timeupdate', 'loadedmetadata'].forEach");
    const ended = slice(src, "audio.addEventListener('ended'", "audio.addEventListener('error'");
    has(ended, 'notify()');
    const render = slice(src, 'function render()', 'function onPlayClick');
    has(render, 'notify()');
  });

  await check('musicModal.openMusicModal 接收 tracks 数组并调用 createShelfScene', () => {
    const src = read(MODAL);
    has(src, 'export function openMusicModal(tracks, index)');
    has(src, 'if (current) return current');
    has(src, "import('./musicWebgl.js')");
    has(src, "import('./musicPlayer.js')");
    has(src, 'getPlayerControl()');
    has(src, 'createShelfScene(stage, list, start, instance.control)');
  });

  await check('控制条元素齐全：上一首/播放/下一首/曲名/进度/返回唱片架/封面', () => {
    const src = read(MODAL);
    ['id="mmPrev"', 'id="mmPlay"', 'id="mmNext"', 'id="musicModalNow"',
      'id="musicModalTime"', 'id="mmShelf"', 'id="musicModalThumb"']
      .forEach((k) => has(src, k));
    has(src, 'COVER_PREFIX = \'/uploads/music/covers/\'');
    has(src, '[a-f0-9]{40}\\.jpg');
    has(src, 'safeCoverSrc(track)');
  });

  await check('弹窗订阅播放器状态并支持 ESC / 左右键，关闭时退订', () => {
    const src = read(MODAL);
    has(src, 'subscribe(updateUI)');
    has(src, 'setPlaying(state.playing)');
    has(src, "event.key === 'Escape' || event.key === 'Esc'");
    has(src, "event.key === 'ArrowLeft'");
    has(src, "event.key === 'ArrowRight'");
    has(src, 'instance.unsubscribe()');
    has(src, 'webgl.dispose()');
    has(src, 'removeChild');
  });

  await check('createShelfScene 含 Raycaster / pointer / wheel / hitMesh / lerp', () => {
    const src = read(WEBGL);
    has(src, 'export function createShelfScene(container, tracks, startIndex, control)');
    has(src, 'new THREE.Raycaster()');
    has(src, 'intersectObjects');
    has(src, "addEventListener('pointerdown'");
    has(src, "addEventListener('pointermove'");
    has(src, "addEventListener('pointerup'");
    has(src, "addEventListener('wheel'");
    has(src, 'hitMesh.userData.index');
    has(src, '.lerp(');
  });

  await check('滚动为连续浮点位置：wheel 增量累积、每帧一次、无整数格吸附', () => {
    const src = read(WEBGL);
    has(src, 'let scrollPos =');
    has(src, 'Math.round(scrollPos)');
    has(src, 'const pos = slot - offset');
    has(src, 'wheelAccum += (event.deltaX + event.deltaY) * 0.008');
    has(src, 'if (wheelAccum) {');
    hasNot(src, 'Math.abs(accum) >= 80');
  });

  await check('拖拽跟手 + 按帧率归一化的统一缓动', () => {
    const src = read(WEBGL);
    has(src, 'function easeFactor(lambda, dt)');
    has(src, "easeFactor(dragging && mode === 'shelf' ? 24 : 10, dt)");
    has(src, 'scrollBy(-dx / 90)');
    has(src, 'item.root.position.lerp(item.targetPos, ease)');
    hasNot(src, 'item.root.position.lerp(item.targetPos, 0.11)');
  });

  await check('展开态 180° 开盖：封面镜像补偿 + 盒位右移缩回避免出画', () => {
    const src = read(WEBGL);
    has(src, 'item.lidAngle = -Math.PI');
    has(src, 'item.targetPos.set(2.4, 0, 1.2)');
    has(src, 'item.scale = 1;');
    has(src, 'item.cover.rotation.y = Math.PI * open');
    has(src, 'lidHit.position.set(2.08, 0, 0)');
    has(src, 'targets.push(item.lidHit)');
  });

  await check('展开态左键旋转整盒/双击复位，与滑动和播放自转分离', () => {
    const src = read(WEBGL);
    has(src, 'focusPivot.rotation.y += (caseTargetY');
    has(src, "addEventListener('dblclick', onDoubleClick)");
    has(src, "removeEventListener('dblclick', onDoubleClick)");
    has(src, 'caseTargetX = Math.max(-0.35');
    has(src, 'if (playing) item.vinyl.rotation.z += delta');
  });

  await check('setPlaying 只在 playing 时转光盘，暂停停在当前角度', () => {
    const src = read(WEBGL);
    has(src, 'function setPlaying(value)');
    const raf = slice(src, 'function animate(timestamp)', 'const raycaster');
    has(raf, 'if (playing) item.vinyl.rotation.z += delta');
    hasNot(raf, 'item.vinyl.rotation.z = 0');
    hasNot(raf, 'item.vinyl.rotation.z = delta');
  });

  await check('换绑 case 一次性吸附到新槽，避免跨半格反向瞬移', () => {
    const src = read(WEBGL);
    has(src, 'scale: 1, lidAngle: -0.26, rebound: false');
    const bind = slice(src, 'function bindCase(item, ti)', 'for (let i = 0; i < POOL');
    has(bind, 'item.rebound = true');
    const lay = slice(src, 'function layout()', 'function resize()');
    has(lay, 'if (item.rebound)');
    has(lay, 'item.root.position.copy(item.targetPos)');
    has(lay, 'item.root.rotation.set(item.targetRot.x, item.targetRot.y, item.targetRot.z)');
    has(lay, 'item.root.scale.setScalar(item.scale)');
    has(lay, 'item.lid.rotation.y = item.lidAngle');
    has(lay, 'item.cover.rotation.y = Math.PI * open');
    has(lay, 'item.rebound = false');
  });

  await check('盒池复用 + 封面纹理缓存，dispose 逐项释放', () => {
    const src = read(WEBGL);
    has(src, 'const POOL');
    has(src, 'const textureCache = new Map()');
    has(src, 'function bindCase(item, ti)');
    has(src, 'function getTexture(track)');
    const dispose = slice(src, 'function dispose()', 'function isFocused()');
    has(dispose, 'cancelAnimationFrame(raf)');
    has(dispose, "removeEventListener('wheel', onWheel)");
    has(dispose, "removeEventListener('resize', resize)");
    has(dispose, 'scene.traverse');
    has(dispose, 'textureCache.forEach');
    has(dispose, 'renderer.dispose()');
    has(dispose, 'forceContextLoss');
  });

  await check('全屏 CSS：inset:0 + 深蓝渐变 + 控制条，窄屏与 reduced-motion 保留', () => {
    const css = read(CSS);
    const modal = slice(css, '.music-modal {', '.music-modal__body');
    has(modal, 'position: fixed');
    has(modal, 'inset: 0');
    has(modal, 'radial-gradient');
    has(css, '.music-modal__controls');
    has(css, '.music-modal__stage');
    has(css, '.mp-cover { width: 38px');
    has(css, 'prefers-reduced-motion');
  });

  await check('createCdScene 仍导出且原 dispose 字面量齐全', () => {
    const src = read(WEBGL);
    has(src, '../../vendor/three.module.min.js');
    has(src, 'export function createCdScene(container, coverUrl)');
    const dispose = slice(src, 'function dispose()', '  return { dispose };');
    has(dispose, 'cancelAnimationFrame(raf)');
    has(dispose, "removeEventListener('resize', resize)");
    has(dispose, 'scene.traverse');
    has(dispose, 'renderer.dispose()');
    has(dispose, 'forceContextLoss');
  });
}

/* ================================================================== */
(async function main() {
  console.log('========================================');
  console.log(' QA 独立验证：网站音乐播放器（真实源码 + vm/stub）');
  console.log('========================================');
  await s1();
  await s2();
  await s3();
  await s4();
  await s5();
  await s6();
  await s7();
  await s8();
  await s9();
  await s10();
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
