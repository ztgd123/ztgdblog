'use strict';

/**
 * scripts/check-notes.js · 说说改造专项验收（Node 16.9、零依赖）
 *
 * 这一轮做的是两件事，脚本逐条钉死、避免"改了 A 误伤 B"：
 *   1) 说说去掉点赞/评论：前台卡片、后台列表、API DTO 都不再输出这两个互动数字；
 *      文章侧的点赞/评论必须原样保留。
 *   2) 说说时间的残留 UTC：只有"分组/归类"字段按北京时间算，publishedAt 本身仍是 UTC ISO。
 *
 * 关键原则：测真实现，不抄一份逻辑到测试里自己玩。
 *   - noteService.js 用 vm 加载真实源码，只把 db 换成一个捕获 SQL 的假对象，
 *     toDto() / list() / stats() 跑的都是线上那份代码。
 *   - 前端是 ESM（直接 require 会因 import/export 报错），按源码字符串 + 上下文切片断言。
 *
 * 输出格式沿用 verify-node16.js：PASS/FAIL 计数 + 退出码。
 */

// 加载配置时会因缺 JWT_SECRET 打日志；验收脚本只关心自己的输出，先静音
process.env.LOG_LEVEL = 'silent';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const P = {
  notes: path.join(ROOT, 'assets/js/views/notes.js'),
  manage: path.join(ROOT, 'assets/js/views/admin/manage.js'),
  noteService: path.join(ROOT, 'server/services/noteService.js'),
  articleService: path.join(ROOT, 'server/services/articleService.js'),
  articleDetail: path.join(ROOT, 'assets/js/views/articleDetail.js'),
  home: path.join(ROOT, 'assets/js/views/home.js'),
  articles: path.join(ROOT, 'assets/js/views/articles.js')
};

let passed = 0;
let failed = 0;

function ok(msg) { passed += 1; console.log(`  [PASS] ${msg}`); }
function bad(msg) { failed += 1; console.error(`  [FAIL] ${msg}`); }
function section(title) { console.log(`\n=== ${title} ===`); }

function read(file) { return fs.readFileSync(file, 'utf8'); }
function mustHave(text, needle, msg) {
  if (text.indexOf(needle) === -1) bad(`${msg}（未找到 ${JSON.stringify(needle)}）`);
  else ok(msg);
}
function mustNotHave(text, needle, msg) {
  if (text.indexOf(needle) !== -1) bad(`${msg}（仍出现 ${JSON.stringify(needle)}）`);
  else ok(msg);
}
/** 取两个标记之间的切片；缺标记直接判 FAIL，避免"切空了所以断言通过"的假阳性 */
function slice(text, startMark, endMark, label) {
  const a = text.indexOf(startMark);
  const b = text.indexOf(endMark, a + startMark.length);
  if (a === -1 || b === -1) {
    bad(`${label}：定位标记缺失（${startMark} / ${endMark}）`);
    return '';
  }
  return text.slice(a, b);
}

/* ---------------------- 1) 前台说说卡片 ---------------------- */
function checkNotesView() {
  section('1) 前台说说卡片 notes.js：只展示阅读，不展示赞/评论');
  const src = read(P.notes);
  // 只扫源码里真正参与渲染的部分：注释里提到这两个词无妨，但本轮注释已刻意避开
  mustNotHave(src, 'likeCount', 'notes.js 不再输出 likeCount');
  mustNotHave(src, 'commentCount', 'notes.js 不再输出 commentCount');
  mustHave(src, 'viewCount', 'notes.js 保留 viewCount（纯浏览统计）');
  mustHave(src, '阅读', 'meta 区保留「X 阅读」');
  // meta 区只剩一个「阅读」span（标签是可选的前置 span），不留互动文字的空 span 或分隔符。
  // 只扫渲染用的 meta 切片，不扫注释——注释里解释"为什么不显示"时提到这些词是正常的。
  const meta = slice(src, "'<div class=\"meta\">'", "'</div>'", 'meta 区切片');
  if (meta) {
    mustNotHave(meta, '赞', 'meta 区没有残留「赞」文字');
    mustNotHave(meta, '评论', 'meta 区没有残留「评论」文字');
  }
  // fmt() 已是北京时间，本轮不动；确认它还在，防止误删导致前台退回 UTC 截断
  mustHave(src, 'beijingParts', 'fmt() 仍走北京时间换算，没被改回 UTC');
}

/* ---------------------- 2) 后台说说列表 ---------------------- */
function checkManageView() {
  section('2) 后台 manage.js：说说表去掉评论列，文章表评论列保留');
  const src = read(P.manage);

  // 用上下文切片，绝不"全文搜 commentCount 然后一刀切"——文章列表必须保留
  const posts = slice(src, 'function postsHtml(data, query) {', '/* ------------------------------ 说说', '文章列表切片');
  const notes = slice(src, 'function notesHtml(data) {', '/* ------------------------------ 评论', '说说列表切片');
  if (!posts || !notes) return;

  mustNotHave(notes, 'commentCount', '说说数据行不再输出 commentCount');
  mustNotHave(notes, '<th>评论</th>', '说说表头删掉「评论」列');
  mustHave(notes, 'emptyRow(4,', '说说空态 emptyRow 列数改为 4（表头/数据/空态三处对齐）');

  mustHave(posts, 'item.commentCount', '文章列表数据行保留 commentCount（未误伤）');
  mustHave(posts, '<th>评论</th>', '文章列表表头保留「评论」列（未误伤）');
  mustHave(posts, 'emptyRow(8,', '文章列表空态仍是 8 列（未误伤）');
}

/* ---------------------- 3) 文章侧未误伤 ---------------------- */
function checkArticleSide() {
  section('3) 文章侧点赞/评论未误伤');
  const pairs = [
    ['articleService.js', P.articleService, ['likeCount', 'commentCount', 'like_count', 'comment_count']],
    ['articleDetail.js', P.articleDetail, ['likeCount', 'commentCount', 'id="likeBtn"']],
    ['home.js', P.home, ['commentCount']],
    ['articles.js', P.articles, ['commentCount']]
  ];
  pairs.forEach(([name, file, tokens]) => {
    const src = read(file);
    let all = true;
    tokens.forEach((t) => { if (src.indexOf(t) === -1) all = false; });
    if (all) ok(`${name} 的点赞/评论字段完好（${tokens.join(' / ')}）`);
    else bad(`${name} 少了对文章互动字段（${tokens.filter((t) => src.indexOf(t) === -1).join(' / ')}）`);
  });
}

/* ---------------------- 4) noteService 运行时行为 ---------------------- */
function loadNoteServiceWithFakeDb() {
  // vm 跑真实源码；只替换 ../db 的 query 用于捕获 SQL，其余依赖（含 timezone）用真模块
  const realDb = require(path.join(ROOT, 'server/db.js'));
  const captured = [];
  const fakeDb = {
    toIso: realDb.toIso,
    utcNow: realDb.utcNow,
    query(sql) {
      captured.push(String(sql));
      if (/COUNT\(\*\)/.test(sql)) return Promise.resolve([[{ total: 1 }], []]);
      if (/YEAR\(/.test(sql)) return Promise.resolve([[{ year: 2027, count: 1 }], []]);
      // 故意喂进互动计数字段：若 toDto 仍透传，下面断言就会抓到
      return Promise.resolve([[
        { id: 1, published_at: '2026-12-31 16:30:00', view_count: 5, like_count: 9, comment_count: 8 }
      ], []]);
    }
  };

  const file = P.noteService;
  const source = read(file);
  const dir = path.dirname(file);
  function localRequire(request) {
    if (request === '../db') return fakeDb;
    return require(path.resolve(dir, request));
  }
  const sandbox = { require: localRequire, module: { exports: {} }, exports: {}, console };
  sandbox.exports = sandbox.module.exports;
  vm.runInNewContext(source, sandbox, { filename: file });
  return { service: sandbox.module.exports, captured, source };
}

async function checkNoteService() {
  section('4) noteService.js：DTO 去互动字段 + 北京时间归类');
  const { service, captured, source } = loadNoteServiceWithFakeDb();

  const dto = service.toDto({
    id: 7,
    published_at: '2026-12-31 16:30:00',
    view_count: 5,
    like_count: 9,
    comment_count: 8
  });
  mustNotHave(JSON.stringify(dto), '"likeCount"', 'toDto 输出不含 likeCount');
  mustNotHave(JSON.stringify(dto), '"commentCount"', 'toDto 输出不含 commentCount');
  mustHave(JSON.stringify(dto), '"viewCount":5', 'toDto 输出保留 viewCount');
  mustHave(dto.publishedAt, '2026-12-31T16:30:00Z', 'publishedAt 仍是 UTC ISO（没被改成北京时间）');
  if (dto.year === '2027') ok('跨年边界：UTC 2026-12-31 16:30 的说说 year=2027（北京时间 2027-01-01）');
  else bad(`跨年边界 year 错：期望 '2027'，实际 ${JSON.stringify(dto.year)}`);

  // list/stats 都跑真实函数，SQL 被假 db 捕获，确认用的是北京时间表达式
  await service.list({ year: '2027' });
  await service.stats();
  const allSql = captured.join('\n');
  if (allSql.indexOf('YEAR(DATE_ADD(published_at, INTERVAL 8 HOUR))') !== -1) {
    ok('list/stats 的实际 SQL 使用 YEAR(DATE_ADD(published_at, INTERVAL 8 HOUR))');
  } else {
    bad('list/stats 的实际 SQL 未使用北京时间 +8 小时表达式');
  }
  mustNotHave(allSql, 'YEAR(published_at)', '实际 SQL 没有残留 UTC 的 YEAR(published_at)');

  mustNotHave(source, 'YEAR(published_at)', 'noteService.js 源码无残留 YEAR(published_at)');
  mustHave(source, 'INTERVAL 8 HOUR', 'noteService.js 源码含 INTERVAL 8 HOUR');
  mustHave(source, 'beijingParts', 'toDto 的 year 走 beijingParts');
  // delete 时清理历史 note 评论是数据完整性，不是新互动入口，不能被顺手删掉
  mustHave(source, "DELETE FROM comment WHERE target_type = 'note'", '删除说说仍清理历史 note 评论（数据兼容保留）');
}

(async function main() {
  console.log('========================================');
  console.log(' ZTGD 的小窝 · 说说改造专项验收');
  console.log('========================================');

  checkNotesView();
  checkManageView();
  checkArticleSide();
  await checkNoteService();

  section('结果');
  console.log(`  PASS=${passed}  FAIL=${failed}`);
  if (failed > 0) {
    console.error('说说专项验收未通过');
    process.exitCode = 1;
  } else {
    console.log('说说专项验收通过');
  }
})().catch((err) => {
  bad(`验收脚本自身异常: ${err && err.stack ? err.stack : err}`);
  process.exitCode = 1;
});
