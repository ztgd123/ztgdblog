'use strict';
/**
 * atblog 真库端到端验收脚本（QA 自研测试资产，非业务源码）。
 * 所有请求打真实 Express 服务（默认 3210），所有落库断言用 mysql2 直查真实 MySQL。
 * 不使用任何 mock / 内存假池。Node 16.9 兼容写法（无 fetch/randomUUID/.at 等）。
 *
 * 运行：cd <项目根> && PORT=3210 <node16> docs/qa-e2e.js
 */
require('dotenv').config();
const http = require('http');
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

const PORT = Number.parseInt(process.env.PORT || '3210', 10);
const HOST = '127.0.0.1';
const UPLOAD_DIR = path.resolve(process.cwd(), process.env.UPLOAD_DIR || 'uploads');

let pass = 0;
let fail = 0;
const failures = [];
let COOKIE = '';

function ok(msg) { pass += 1; console.log('  [PASS] ' + msg); }
function bad(msg) { failures.push(msg); fail += 1; console.error('  [FAIL] ' + msg); }
function check(cond, msg, detail) { if (cond) ok(msg); else bad(msg + (detail ? ' | ' + detail : '')); }
function section(t) { console.log('\n=== ' + t + ' ==='); }
function cut(obj, n) {
  const s = typeof obj === 'string' ? obj : JSON.stringify(obj);
  const lim = n || 220;
  return s.length > lim ? s.slice(0, lim) + '…' : s;
}

function rawRequest(method, reqPath, body, headers) {
  return new Promise((resolve) => {
    const h = Object.assign({}, headers || {});
    let payload = null;
    if (body !== undefined && body !== null) {
      if (Buffer.isBuffer(body)) {
        payload = body;
      } else {
        payload = Buffer.from(JSON.stringify(body), 'utf8');
        h['Content-Type'] = 'application/json';
      }
      h['Content-Length'] = payload.length;
    }
    if (COOKIE) h['Cookie'] = COOKIE;
    const req = http.request({
      hostname: HOST, port: PORT, path: reqPath, method: method,
      headers: h, timeout: 8000
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        let json = null;
        try { json = JSON.parse(buf.toString('utf8')); } catch (e) { /* not json */ }
        resolve({ status: res.statusCode, headers: res.headers, json, text: buf.toString('utf8'), raw: buf });
      });
    });
    req.on('timeout', () => { req.destroy(); resolve({ status: 0, error: 'timeout' }); });
    req.on('error', (e) => resolve({ status: 0, error: e.message }));
    if (payload) req.write(payload);
    req.end();
  });
}

function multipart(fields, filePart) {
  const boundary = '----AtblogQaBoundary' + Date.now();
  const bufs = [];
  for (const k of Object.keys(fields || {})) {
    bufs.push(Buffer.from('--' + boundary + '\r\nContent-Disposition: form-data; name="'
      + k + '"\r\n\r\n' + fields[k] + '\r\n'));
  }
  bufs.push(Buffer.from('--' + boundary + '\r\nContent-Disposition: form-data; name="'
    + filePart.name + '"; filename="' + filePart.filename + '"\r\nContent-Type: '
    + filePart.contentType + '\r\n\r\n'));
  bufs.push(filePart.buffer);
  bufs.push(Buffer.from('\r\n--' + boundary + '--\r\n'));
  return {
    body: Buffer.concat(bufs),
    headers: { 'Content-Type': 'multipart/form-data; boundary=' + boundary }
  };
}

(async function main() {
  console.log('========================================');
  console.log(' atblog 真库端到端验收（真实 MySQL，无 mock）');
  console.log('========================================');

  const mysqlConfig = require('../server/config').db;
  const conn = await mysql.createConnection({
    host: mysqlConfig.host, port: mysqlConfig.port, user: mysqlConfig.user,
    password: mysqlConfig.password, database: mysqlConfig.name, connectTimeout: 5000
  });

  // ---------- 0) 起手清理测试残留，保证可重复 ----------
  section('0) 测试前置');
  const TEST_TITLE = 'QA真库端到端验收费文';
  const TEST_SLUG = '炼金术士的验收费文';
  await conn.query("DELETE FROM comment WHERE author_name = 'QA评论机器人'");
  await conn.query("DELETE FROM article_tag WHERE article_id IN (SELECT id FROM article WHERE title = ?)", [TEST_TITLE]);
  await conn.query("DELETE FROM article WHERE title = ?", [TEST_TITLE]);
  await conn.query("DELETE FROM note WHERE label = 'QA说说测试'");
  await conn.query("DELETE FROM link WHERE name = 'QA友情链接'");
  await conn.query("DELETE FROM category WHERE name = 'QA测试分类'");
  await conn.query("DELETE FROM tag WHERE name = 'QA测试标签'");
  await conn.query("DELETE FROM visit_record WHERE target_id IN (SELECT id FROM article WHERE title = ?) AND target_type='article'", [TEST_TITLE]);
  ok('测试残留数据已清理（幂等前置）');

  // ---------- 1) 登录 / me ----------
  section('1) 登录 / 鉴权');
  const login = await rawRequest('POST', '/api/auth/login', {
    username: 'admin', password: 'Ztgd@Qa2026!Admin'
  });
  check(login.status === 200 && login.json && login.json.code === 0
    && login.json.data && login.json.data.user && login.json.data.user.username === 'admin',
  'POST /api/auth/login 真实 bcrypt 校验 + JWT 签发成功', cut(login));
  const setCookie = login.headers['set-cookie'] || [];
  const cookieLine = setCookie.find((c) => /^atblog_token=/.test(c)) || '';
  check(/HttpOnly/i.test(cookieLine) && /SameSite=lax/i.test(cookieLine) && !/^.*Secure(;|$)/i.test(cookieLine),
    '登录 Cookie 为 HttpOnly + SameSite=Lax + 本地无 Secure', cut(cookieLine));
  COOKIE = cookieLine.split(';')[0];

  const me = await rawRequest('GET', '/api/auth/me');
  check(me.status === 200 && me.json && me.json.data && me.json.data.user
    && me.json.data.user.username === 'admin',
  'GET /api/auth/me 带 Cookie 返回当前用户', cut(me.json));

  const guarded = await rawRequest('GET', '/api/admin/stats');
  check(guarded.status === 200 && guarded.json && guarded.json.code === 0,
  '带 Cookie 访问 /api/admin/stats 由 401 变 200', cut(guarded.json));

  // ---------- 2) 预览 ----------
  section('2) Markdown 预览（marked + sanitize-html）');
  const MD = '# 一级标题\n\n## 小标题甲\n\n这是第一段中文正文，用于核对字数与阅读时长。\n\n<script>alert(1)</script>\n\n### 三级标题乙\n\n- 列表项一\n- 列表项二';
  const preview = await rawRequest('POST', '/api/admin/preview', { contentMd: MD });
  const p = preview.json && preview.json.data;
  check(preview.status === 200 && p && /<h1/.test(p.contentHtml) && /<h2/.test(p.contentHtml)
    && p.wordCount > 0 && p.readingMinutes >= 1 && Array.isArray(p.toc) && p.toc.length >= 2,
  '预览返回 contentHtml/toc/wordCount/readingMinutes', cut(p, 300));
  check(p && !/<script/i.test(p.contentHtml),
    '预览已 sanitize：<script> 被过滤', cut(p && p.contentHtml));

  // ---------- 3) 建文章 + 查库 ----------
  section('3) 文章创建落库 + 前台读回');
  const created = await rawRequest('POST', '/api/admin/articles', {
    title: TEST_TITLE,
    slug: TEST_SLUG,
    contentMd: MD,
    publishedAt: '2024-01-01T00:00:00Z',
    categorySlug: 'life',
    tags: ['日常', 'QA测试标签'],
    status: 'published',
    allowComment: true
  });
  const c = created.json && created.json.data;
  check(created.status === 201 && c && c.id > 0 && c.status === 'published' && c.wordCount > 0
    && c.readingMinutes >= 1 && Array.isArray(c.toc) && c.toc.length >= 2,
  'POST /api/admin/articles 创建成功并回吐派生字段', cut(c));
  const articleId = c && c.id;
  const expectUrl = '/2024/01/01/' + encodeURIComponent(TEST_SLUG);
  check(c && c.url === expectUrl, 'url_key 由服务端算成中文规范路径',
    '期望 ' + expectUrl + ' 实际 ' + (c && c.url));

  const [dbRows] = await conn.query(
    'SELECT id,title,slug,url_key,content_html,toc_json,word_count,reading_minutes,status,category_id '
    + 'FROM article WHERE id = ?', [articleId]
  );
  const row = dbRows[0];
  check(row && row.url_key === '2024/01/01/' + TEST_SLUG && row.slug === TEST_SLUG,
    '真实库 url_key/slug 中文落库正确', row && (row.url_key + ' / ' + row.slug));
  check(row && /<h2/.test(row.content_html) && !/<script/i.test(row.content_html),
    '真实库 content_html 已渲染且已过滤 script');
  check(row && row.toc_json && (typeof row.toc_json === 'string' ? JSON.parse(row.toc_json) : row.toc_json).length >= 2,
    '真实库 toc_json 落库为合法数组', cut(row && row.toc_json));
  check(row && row.word_count === c.wordCount && row.reading_minutes === c.readingMinutes,
    '真实库 word_count/reading_minutes 与接口回吐一致',
    row && (row.word_count + '/' + row.reading_minutes));
  check(row && row.category_id > 0, '分类 slug=life 解析为真实 category_id', row && row.category_id);

  const [tagRows] = await conn.query(
    'SELECT t.name FROM tag t JOIN article_tag at ON at.tag_id=t.id WHERE at.article_id=?', [articleId]
  );
  check(tagRows.length === 2, '文章-标签关联落库 2 条', cut(tagRows));

  const list = await rawRequest('GET', '/api/articles?pageSize=50');
  const inList = list.json && list.json.data && list.json.data.list
    && list.json.data.list.some((x) => x.id === articleId);
  check(inList, '前台文章列表读回刚写的文章', 'total=' + (list.json && list.json.data && list.json.data.total));

  const q = 'year=2024&month=01&day=01&slug=' + encodeURIComponent(TEST_SLUG);
  const detail = await rawRequest('GET', '/api/articles/by-path?' + q);
  check(detail.status === 200 && detail.json && detail.json.data && detail.json.data.id === articleId
    && detail.json.data.tocJson && detail.json.data.tocJson.length >= 2,
  '前台详情按中文路径读回，含 TOC', cut(detail.json && detail.json.data, 260));

  // ---------- 4) 说说 ----------
  section('4) 说说发布 + 前台可见');
  const note = await rawRequest('POST', '/api/admin/notes', {
    content: '这是一条 QA 真库说说，含 **加粗**。',
    label: 'QA说说测试',
    status: 'published',
    publishedAt: '2024-02-02T00:00:00Z'
  });
  const n = note.json && note.json.data;
  check(note.status === 201 && n && n.id > 0 && n.status === 'published', 'POST /api/admin/notes 发布成功', cut(n));
  const noteList = await rawRequest('GET', '/api/notes?pageSize=50');
  const noteVisible = noteList.json && noteList.json.data && noteList.json.data.list
    && noteList.json.data.list.some((x) => x.id === n.id && /<strong>/.test(x.contentHtml));
  check(noteVisible, '前台说说列表可见且 contentHtml 已渲染', cut(noteList.json && noteList.json.data && noteList.json.data.total));

  // ---------- 5) 评论：pending -> 审核 -> 可见 -> 计数回写 ----------
  section('5) 评论全链路 + comment_count 回写');
  const cm = await rawRequest('POST', '/api/comments', {
    targetType: 'article', targetId: articleId,
    authorName: 'QA评论机器人', authorUrl: 'https://example.com',
    content: '这是一条 <script>alert(1)</script> 测试评论，应被清洗。'
  });
  const cmId = cm.json && cm.json.data && cm.json.data.id;
  check(cm.status === 201 && cmId > 0 && cm.json.data.status === 'pending',
    '提交评论落 pending', cut(cm.json));
  await new Promise((r) => setTimeout(r, 100)); // 评论限流 30s，避免下一条被挡；这里只发一条

  const beforeAudit = await rawRequest('GET', '/api/comments?targetType=article&targetId=' + articleId);
  check(beforeAudit.json && beforeAudit.json.data && beforeAudit.json.data.total === 0,
    '审核前前台不可见 pending 评论', cut(beforeAudit.json && beforeAudit.json.data));

  const adminComments = await rawRequest('GET', '/api/admin/comments?status=pending');
  const foundPending = adminComments.json && adminComments.json.data && adminComments.json.data.list
    && adminComments.json.data.list.some((x) => x.id === cmId);
  check(foundPending, '后台可见 pending 评论', cut(adminComments.json && adminComments.json.data && adminComments.json.data.total));

  const moderate = await rawRequest('PUT', '/api/admin/comments/' + cmId, { status: 'approved' });
  check(moderate.status === 200 && moderate.json && moderate.json.data
    && moderate.json.data.status === 'approved' && moderate.json.data.commentCount === 1,
  '审核通过并回写 commentCount=1', cut(moderate.json));

  const afterAudit = await rawRequest('GET', '/api/comments?targetType=article&targetId=' + articleId);
  const cmRow = afterAudit.json && afterAudit.json.data && afterAudit.json.data.list
    && afterAudit.json.data.list.find((x) => x.id === cmId);
  check(afterAudit.json && afterAudit.json.data && afterAudit.json.data.total === 1 && cmRow,
    '审核后前台可见', cut(afterAudit.json && afterAudit.json.data));
  check(cmRow && !/<script/i.test(cmRow.content), '评论正文已 sanitize，script 被过滤', cmRow && cmRow.content);

  const [ccRows] = await conn.query('SELECT comment_count FROM article WHERE id=?', [articleId]);
  check(ccRows[0] && Number(ccRows[0].comment_count) === 1, '真实库 article.comment_count 回写为 1', ccRows[0]);

  // ---------- 6) 分类 / 标签 / 友链 / 站点设置写接口 ----------
  section('6) 分类 / 标签 / 友链 / 配置写接口');
  const cat = await rawRequest('POST', '/api/admin/categories', {
    name: 'QA测试分类', slug: 'qa-cat', description: 'QA', sortOrder: 99
  });
  check(cat.status === 201 && cat.json && cat.json.data && cat.json.data.id > 0,
    'POST /api/admin/categories 写成功', cut(cat.json));
  const tag = await rawRequest('POST', '/api/admin/tags', { name: 'QA独立标签', slug: 'qa-tag' });
  check(tag.status === 201 && tag.json && tag.json.data && tag.json.data.id > 0,
    'POST /api/admin/tags 写成功', cut(tag.json));
  const link = await rawRequest('POST', '/api/admin/links', {
    name: 'QA友情链接', url: 'https://example.org', description: 'test'
  });
  check(link.status === 201 && link.json && link.json.data && link.json.data.id > 0,
    'POST /api/admin/links 写成功（http(s) 白名单通过）', cut(link.json));
  const badLink = await rawRequest('POST', '/api/admin/links', {
    name: 'QA坏友链', url: 'javascript:alert(1)'
  });
  check(badLink.status === 400, 'javascript: 友链被 400 拒绝', cut(badLink.json));
  const cfg = await rawRequest('PUT', '/api/admin/config', { items: { notice: 'QA站点公告已写入' } });
  check(cfg.status === 200 && cfg.json && cfg.json.data && cfg.json.data.saved.indexOf('notice') >= 0,
    'PUT /api/admin/config 写成功', cut(cfg.json));
  const [cfgRows] = await conn.query("SELECT value FROM config WHERE cfg_key='notice'");
  check(cfgRows[0] && cfgRows[0].value === 'QA站点公告已写入', '真实库 config.notice 已更新', cfgRows[0]);

  // ---------- 7) 图片上传：落盘 + 魔数校验 ----------
  section('7) 图片上传落盘 + 双重白名单');
  const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
  const png = Buffer.from(PNG_B64, 'base64');
  check(png.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    '构造的测试 PNG 魔数正确（8 字节）');
  const up = multipart({ dir: 'images' }, { name: 'file', filename: 'qa-test.png', contentType: 'image/png', buffer: png });
  const uploadResp = await rawRequest('POST', '/api/admin/upload/image', up.body, up.headers);
  const u = uploadResp.json && uploadResp.json.data;
  check(uploadResp.status === 201 && u && /^\/uploads\/images\/[a-f0-9]{32}\.png$/.test(u.url),
    '真实 PNG 上传成功，随机文件名落盘', cut(u));
  if (u) {
    const diskPath = path.join(UPLOAD_DIR, u.url.replace('/uploads/', ''));
    check(fs.existsSync(diskPath) && fs.readFileSync(diskPath).equals(png),
      '文件真实落在 uploads/images 且字节一致', diskPath);
    const served = await rawRequest('GET', u.url);
    check(served.status === 200 && /image\/png/.test(served.headers['content-type'] || ''),
      '上传图片可通过 /uploads 访问', served.status + ' ' + (served.headers['content-type'] || ''));
  }
  const badExt = multipart({}, { name: 'file', filename: 'evil.txt', contentType: 'text/plain', buffer: Buffer.from('not an image') });
  const badExtResp = await rawRequest('POST', '/api/admin/upload/image', badExt.body, badExt.headers);
  check(badExtResp.status >= 400 && badExtResp.status < 500, '非图片扩展名 .txt 被拒', cut(badExtResp.json));
  const fakePng = multipart({}, { name: 'file', filename: 'fake.png', contentType: 'image/png', buffer: Buffer.from('this is definitely not a png') });
  const fakeResp = await rawRequest('POST', '/api/admin/upload/image', fakePng.body, fakePng.headers);
  check(fakeResp.status >= 400 && fakeResp.status < 500, '伪装成 .png 的非图片内容被魔数校验拒绝', cut(fakeResp.json));

  // ---------- 8) 备份导出 ----------
  section('8) 备份导出（真实库，排除 admin_user）');
  const backup = await rawRequest('GET', '/api/admin/backup');
  const b = backup.json && backup.json.data;
  check(backup.status === 200 && b && b.tables && b.counts && b.excluded
    && b.excluded.indexOf('admin_user') >= 0, 'GET /api/admin/backup 返回 JSON 且 excluded 含 admin_user', cut(b && b.excluded));
  check(b && b.tables && !Object.prototype.hasOwnProperty.call(b.tables, 'admin_user')
    && Object.keys(b.tables).length === 8,
  '备份 8 张表，绝不含 admin_user 口令哈希', b && Object.keys(b.tables));
  check(b && b.tables.article && b.tables.article.some((x) => x.id === articleId),
    '备份含刚写的文章真实数据');

  // ---------- 9) 浏览去重 / 点赞唯一（真实库 visit_record + 唯一键）----------
  section('9) 浏览去重 / 点赞唯一');
  const view1 = await rawRequest('POST', '/api/stats/view', { targetType: 'article', targetId: articleId });
  const view2 = await rawRequest('POST', '/api/stats/view', { targetType: 'article', targetId: articleId });
  check(view1.json && view1.json.data && view1.json.data.counted === true
    && view2.json && view2.json.data && view2.json.data.counted === false,
  '同目标连续两次浏览：第一次计数、第二次去重', cut(view1.json && view1.json.data) + ' / ' + cut(view2.json && view2.json.data));
  const [vr] = await conn.query("SELECT COUNT(*) AS n FROM visit_record WHERE target_type='article' AND target_id=? AND kind='view'", [articleId]);
  check(vr[0] && Number(vr[0].n) === 1, '真实库 visit_record 仅 1 条 view 留痕', vr[0]);

  const like1 = await rawRequest('POST', '/api/stats/like', { targetType: 'article', targetId: articleId });
  const like2 = await rawRequest('POST', '/api/stats/like', { targetType: 'article', targetId: articleId });
  check(like1.json && like1.json.data && like1.json.data.counted === true
    && like2.json && like2.json.data && like2.json.data.counted === false && like2.json.data.likeCount === 1,
  '同目标连续两次点赞：仅计一次（唯一键生效）', cut(like1.json && like1.json.data) + ' / ' + cut(like2.json && like2.json.data));
  const [lr] = await conn.query("SELECT dedupe_key FROM visit_record WHERE target_type='article' AND target_id=? AND kind='like'", [articleId]);
  check(lr.length === 1 && /^like:/.test(lr[0].dedupe_key), '真实库 like 记录仅 1 条，dedupe_key 唯一键生效', cut(lr));

  // 直插重复 dedupe_key 应触发唯一键错误（证明是 DB 约束而非纯 Map 去重）
  let dupRejected = false;
  try {
    await conn.query('INSERT INTO visit_record (ip_hash,target_type,target_id,kind,dedupe_key) VALUES (?,?,?,?,?)',
      ['x', 'article', articleId, 'like', lr[0].dedupe_key]);
  } catch (e) { dupRejected = /ER_DUP_ENTRY/.test(e.code || ''); }
  check(dupRejected, '直接插入重复 dedupe_key 被 MySQL uk_dedupe 唯一键拒绝', dupRejected ? 'ER_DUP_ENTRY' : '未被拒绝');

  // ---------- 10) 文章浏览计数回写 ----------
  const [vc] = await conn.query('SELECT view_count FROM article WHERE id=?', [articleId]);
  check(vc[0] && Number(vc[0].view_count) === 1, '真实库 article.view_count 回写为 1', vc[0]);

  await conn.end();

  console.log('\n=== 结果 ===');
  console.log('  PASS=' + pass + '  FAIL=' + fail);
  if (failures.length) {
    console.error('  失败明细:');
    failures.forEach((f) => console.error('   - ' + f));
  }
  if (fail > 0) process.exitCode = 1;
})().catch((e) => {
  console.error('端到端脚本异常:', e && e.stack ? e.stack : e);
  process.exitCode = 1;
});
