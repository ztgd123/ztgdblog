'use strict';

/**
 * memos 同步服务：把 memos 的公开碎碎念拉成本地 note 表的只读镜像。
 *
 * 设计要点（详见 docs/memos-sync-design.md）：
 * - 零新增依赖、不用 fetch：HTTP 走 Node 内置 http/https，按协议选模块。
 * - PUBLIC 门禁是防泄露核心：请求侧 filter + 代码侧逐条二次校验，双保险。
 * - 按 memo_name upsert，命中唯一键只更新内容类字段，保留本地 id（评论不失效）。
 * - 日志与错误文案不打印令牌、Authorization 头、memo 正文。
 */

const http = require('http');
const https = require('https');

const config = require('../config');
const db = require('../db');
const errors = require('../errors');
const logger = require('../logger');
const markdown = require('../markdown');
const memosConstants = require('./memosConstants');

// 为什么这些常量集中在这里：分页与超时口径统一，避免同一个数字散落在多处、改一处漏一处。
const PAGE_SIZE = 100;
const MAX_PAGES = 100;
const REQUEST_TIMEOUT_MS = config.music.requestTimeoutMs; // 复用既有 HTTP 超时口径，不另立魔法数。
const MAX_BODY_BYTES = 8 * 1024 * 1024; // 单页响应体上限，防止异常上游把内存吃满。
const FILTER = 'parent == null && visibility == "PUBLIC"';
const ORDER_BY = 'create_time desc';

// 命中唯一键时只更新内容类字段：id / view_count / like_count / comment_count / status / created_at
// 一律不碰——id 决定评论归属，互动计数与状态是博客本地语义，created_at 是首次入库时间。
// memo_name 是同步键，值不变，也不放进 UPDATE 列表。
const UPSERT_SQL = 'INSERT INTO note '
  + '(content, content_html, images_json, label, published_at, updated_at, memo_name) '
  + 'VALUES (?, ?, ?, ?, ?, ?, ?) '
  + 'ON DUPLICATE KEY UPDATE '
  + 'content = VALUES(content), '
  + 'content_html = VALUES(content_html), '
  + 'images_json = VALUES(images_json), '
  + 'label = VALUES(label), '
  + 'published_at = VALUES(published_at), '
  + 'updated_at = VALUES(updated_at)';

// 为什么用 INTERNAL 码 + 显式 502 而不是新增公共错误码：errors.js 里 502 只分配给了
// 音乐/AI 专用码，复用会让前端按码分类时误判业务类型；这里直接构造 AppError 指定
// httpStatus，对外只暴露固定中文文案，既不污染公共错误表，也不夹带令牌或上游细节。
function upstreamError(message) {
  return new errors.AppError(errors.ERROR_CODES.INTERNAL, message, 502);
}

/**
 * 读取并校验配置：缺项/非法 URL 立即抛业务错误，保证零网络请求。
 * 返回 { base: '<站点根>/api', siteRoot: '<站点根>', token }。
 */
async function loadConfig() {
  const [rows] = await db.query(
    'SELECT cfg_key, value, type FROM config WHERE cfg_key IN (?, ?)',
    [memosConstants.MEMOS_URL_KEY, memosConstants.MEMOS_TOKEN_KEY]
  );
  const map = Object.create(null);
  const list = Array.isArray(rows) ? rows : [];
  for (let i = 0; i < list.length; i += 1) map[list[i].cfg_key] = list[i];

  const urlRow = map[memosConstants.MEMOS_URL_KEY];
  const tokenRow = map[memosConstants.MEMOS_TOKEN_KEY];
  const rawUrl = urlRow ? String(urlRow.value === null || urlRow.value === undefined ? '' : urlRow.value).trim() : '';
  const token = tokenRow ? String(tokenRow.value === null || tokenRow.value === undefined ? '' : tokenRow.value).trim() : '';

  if (!rawUrl || !token) throw errors.badRequest('请先配置 memos URL 与令牌');

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch (err) {
    throw errors.badRequest('memos URL 格式不正确');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw errors.badRequest('memos URL 格式不正确');
  }

  // 为什么先去尾 '/' 再拼 '/api'：管理员常填 https://x/，直接拼会得到 //api 双斜杠。
  const siteRoot = rawUrl.replace(/\/+$/, '');
  return { base: `${siteRoot}/api`, siteRoot, token };
}

/**
 * 底层 GET：返回 { statusCode, body }；网络/超时/体积超限统一 reject 内部标记错误。
 * 为什么不把底层 err 直接抛给上层：它的 message 可能含 URL，统一标记后再映射成固定文案，
 * 保证令牌与请求细节绝不进入对外响应或日志。
 */
function performGet(url, token) {
  return new Promise((resolve, reject) => {
    let target;
    try {
      target = new URL(url);
    } catch (err) {
      reject(new Error('MEMOS_INVALID_URL'));
      return;
    }
    const client = target.protocol === 'https:' ? https : http;
    const options = {
      hostname: target.hostname,
      port: target.port || undefined,
      path: `${target.pathname}${target.search}`,
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        'User-Agent': 'ZTGD-AtBlog-MemosSync/1.0'
      },
      timeout: REQUEST_TIMEOUT_MS
    };

    let settled = false;
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve(value);
    };

    const request = client.request(options, (response) => {
      const chunks = [];
      let size = 0;
      response.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) {
          response.destroy();
          finish(new Error('MEMOS_BODY_TOO_LARGE'));
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => finish(null, {
        statusCode: response.statusCode || 0,
        body: Buffer.concat(chunks).toString('utf8')
      }));
      response.on('error', () => finish(new Error('MEMOS_NETWORK')));
      response.on('aborted', () => finish(new Error('MEMOS_NETWORK')));
    });

    // 为什么 options.timeout 之外还要 setTimeout：前者主要覆盖连接建立，后者覆盖读取空闲，
    // 任一阶段挂起都不能让管理员的同步请求一直占着连接。
    request.setTimeout(REQUEST_TIMEOUT_MS, () => {
      finish(new Error('MEMOS_TIMEOUT'));
      request.destroy();
    });
    request.on('error', () => finish(new Error('MEMOS_NETWORK')));
    request.on('timeout', () => finish(new Error('MEMOS_TIMEOUT')));
    request.end();
  });
}

/**
 * 拉取一页：非 2xx 按设计 §4.2 映射为业务错误；JSON 非法 / memos 非数组视为服务异常，
 * 任一分页请求失败都会整体抛出、不返回统计（避免给出误导性的部分成功数字）。
 */
async function requestPage(base, token, pageToken) {
  // filter 用 encodeURIComponent 显式编码（%20/%3D%3D/%26%26/%22），
  // 与文档给出的 URL 样例完全一致，避免不同 URL 构造器对空格编码差异导致服务端不认。
  let url = `${base}/memos?pageSize=${PAGE_SIZE}`
    + `&filter=${encodeURIComponent(FILTER)}`
    + `&orderBy=${encodeURIComponent(ORDER_BY)}`;
  if (pageToken) url += `&pageToken=${encodeURIComponent(pageToken)}`;

  let response;
  try {
    response = await performGet(url, token);
  } catch (err) {
    throw upstreamError('连接 memos 失败，请稍后重试');
  }

  const status = Number(response.statusCode) || 0;
  if (status === 401 || status === 403) throw errors.unauthorized('memos 鉴权失败，请检查令牌');
  if (status === 404) throw upstreamError('memos 接口不存在，请确认 URL 为站点根地址');
  if (status === 429 || status >= 500) throw upstreamError('memos 服务暂时不可用，请稍后重试');
  if (status < 200 || status >= 300) throw upstreamError('memos 服务暂时不可用，请稍后重试');

  let json;
  try {
    json = JSON.parse(response.body);
  } catch (err) {
    throw upstreamError('memos 服务暂时不可用，请稍后重试');
  }
  if (!json || typeof json !== 'object' || !Array.isArray(json.memos)) {
    throw upstreamError('memos 服务暂时不可用，请稍后重试');
  }
  return {
    memos: json.memos,
    nextPageToken: json.nextPageToken === null || json.nextPageToken === undefined
      ? ''
      : String(json.nextPageToken)
  };
}

/**
 * 转 UTC 的 'YYYY-MM-DD HH:mm:ss'。为什么用 toISOString 而不是本地时间方法：
 * memos 的 createTime/updateTime 是 RFC3339 UTC，db.js 会话时区也设为 UTC，
 * 全链路统一 UTC、只在展示层做 +8，避免时区被叠加两次。
 * Invalid Date 时 toISOString 抛 RangeError，由调用方按单条 skipped 处理。
 */
function formatUtc(value) {
  if (value === null || value === undefined || value === '') throw new Error('时间字段缺失');
  return new Date(value).toISOString().slice(0, 19).replace('T', ' ');
}

/**
 * 生成图片代理地址（全站唯一口径，供 images_json 与 content_html 两处复用）。
 * 为什么用代理而不是直连 memos：/file/attachments/xxx 需要 Bearer 令牌，访客浏览器没有令牌、
 * 直连必然 401；而且 content 里的相对地址 /file/... 会被浏览器解析到博客域名下（同样失败）。
 * 代理在服务端带令牌取流，令牌只存在于 config，不进 URL、不进前端、不进日志。
 */
function imageUrl(name) {
  return `/api/memos/image?name=${encodeURIComponent(name)}`;
}

/**
 * 改写 content_html 里的 memos 相对图片地址。
 * markdown.render 后，![x](/file/attachments/xxx) 会变成 <img src="/file/attachments/xxx">，
 * 而 notes.js 把 contentHtml 直接插入 innerHTML，浏览器会把这个根相对地址解析到博客域名，
 * 请求必然失败。为什么放在 render + sanitize 之后：保留 sanitize 的 XSS 防护结果；
 * 这里只把 src 属性值替换为由白名单字符和代理地址组成的安全串，不新增属性、不引入可执行内容。
 */
function rewriteMemosImages(contentHtml) {
  return String(contentHtml || '').replace(
    /src="\/file\/attachments\/([A-Za-z0-9_-]+)"/g,
    (whole, file) => `src="${imageUrl(`attachments/${file}`)}"`
  );
}

/**
 * 从 attachments 生成图片地址数组。externalLink 非空优先用它（外链可直接用）；
 * 否则统一走代理地址。为什么保留 attachments/ 前缀：memos 的真实文件 URL 是
 * /file/attachments/xxx，去掉前缀拼成 /file/xxx 实测 404，前缀是路径的一部分，不能删。
 * content 内的 markdown 图片由 markdown.render + rewriteMemosImages 处理，不重复加入。
 */
function buildImages(attachments) {
  const list = Array.isArray(attachments) ? attachments : [];
  const out = [];
  for (let i = 0; i < list.length; i += 1) {
    const att = list[i];
    if (!att || typeof att !== 'object') continue;
    const external = String(att.externalLink === null || att.externalLink === undefined ? '' : att.externalLink).trim();
    if (external) {
      out.push(external);
      continue;
    }
    const rawName = String(att.name === null || att.name === undefined ? '' : att.name).trim();
    if (!rawName) continue;
    // 原样把完整 name（含 attachments/）交给 imageUrl，不再去掉前缀、不再拼站点根 /file/。
    out.push(imageUrl(rawName));
  }
  return JSON.stringify(out);
}

function buildLabel(tags) {
  if (!Array.isArray(tags) || !tags.length) return '';
  return tags
    .map((tag) => String(tag === null || tag === undefined ? '' : tag))
    .filter(Boolean)
    .join('、')
    .slice(0, 64);
}

async function sync() {
  const startedAt = Date.now();
  logger.info('[memos] 同步开始');

  const { base, token } = await loadConfig();

  // 分页拉取：fetched 统计所有拉到的 memo（包括随后被门禁拦下的非 PUBLIC 条），
  // 这样最终必满足 fetched = created + updated + skipped + skippedPrivate + failed。
  const allMemos = [];
  let fetched = 0;
  let pageToken = '';
  let pages = 0;
  const seenTokens = Object.create(null);
  for (;;) {
    if (pageToken) {
      // 为什么用 seenTokens：上游若持续返回同一个 nextPageToken，不拦截就会无限请求。
      if (seenTokens[pageToken]) {
        logger.warn('[memos] 分页 token 重复，停止拉取');
        break;
      }
      seenTokens[pageToken] = true;
    }
    if (pages >= MAX_PAGES) {
      // 为什么只记日志不抛错：页数上限是防御性保护，已拉到的部分仍是有价值的正常结果。
      logger.warn(`[memos] 达到最大页数 ${MAX_PAGES}，停止拉取`);
      break;
    }

    const page = await requestPage(base, token, pageToken);
    pages += 1;
    fetched += page.memos.length;
    for (let i = 0; i < page.memos.length; i += 1) allMemos.push(page.memos[i]);
    if (!page.nextPageToken) break;
    pageToken = page.nextPageToken;
  }
  logger.info(`[memos] 拉取完成：${pages} 页 / ${fetched} 条`);

  const stats = {
    fetched,
    created: 0,
    updated: 0,
    skipped: 0,
    skippedPrivate: 0,
    failed: 0
  };
  const pending = [];

  for (let i = 0; i < allMemos.length; i += 1) {
    const memo = allMemos[i];

    // PUBLIC 门禁（防泄露核心）：优先级高于其他一切校验，且不信任服务端 filter。
    // 非 PUBLIC（PRIVATE / PROTECTED / SPACE）或 visibility 缺失一律短路跳过：
    // 不写库、不做字段校验、不记正文日志，只计入 skippedPrivate 供管理员核对。
    if (!memo || typeof memo !== 'object' || memo.visibility !== 'PUBLIC') {
      stats.skippedPrivate += 1;
      continue;
    }

    try {
      const name = memo.name === null || memo.name === undefined ? '' : String(memo.name);
      const content = memo.content === null || memo.content === undefined ? '' : String(memo.content);
      // 不得写入 memo_name='' 的行：它会与历史空值行语义混淆，并触发唯一索引陷阱。
      if (!name.trim() || !content.trim()) {
        stats.skipped += 1;
        continue;
      }
      const publishedAt = formatUtc(memo.createTime);
      const updatedAt = formatUtc(memo.updateTime);
      // 先 render + sanitize（memos 内容视为不可信），再把相对图片地址改写成代理地址。
      // content 原文保持原样（后台展示用），只改 content_html 与 images_json。
      const contentHtml = rewriteMemosImages(markdown.render(content).contentHtml);
      pending.push({
        content,
        contentHtml,
        imagesJson: buildImages(memo.attachments),
        label: buildLabel(memo.tags),
        publishedAt,
        updatedAt,
        memoName: name
      });
    } catch (err) {
      // 单条转换失败（时间解析 / markdown 渲染异常）计入 skipped，不中断整批、不记正文。
      stats.skipped += 1;
    }
  }

  if (pending.length) {
    // ROW_COUNT() 是会话级的：必须在同一连接上紧接 upsert 读取，跨连接会读到别的语句的值。
    const conn = await db.getConnection();
    try {
      for (let i = 0; i < pending.length; i += 1) {
        const item = pending[i];
        try {
          await conn.query(UPSERT_SQL, [
            item.content,
            item.contentHtml,
            item.imagesJson,
            item.label,
            item.publishedAt,
            item.updatedAt,
            item.memoName
          ]);
          const [rcRows] = await conn.query('SELECT ROW_COUNT() AS rc');
          const rc = Number(rcRows && rcRows[0] && rcRows[0].rc) || 0;
          // 为什么 0 也算更新：INSERT ... ON DUPLICATE KEY UPDATE 中 1=新插入，
          // 2=命中且有变化，0=命中但所有赋值列值都相同；只看 rc===2 会漏掉「无变化更新」。
          if (rc === 1) stats.created += 1;
          else stats.updated += 1;
        } catch (err) {
          // 单条写库异常计入 failed 继续，保证部分成功。
          stats.failed += 1;
        }
      }
    } finally {
      conn.release();
    }
  }

  // 只记录元信息：耗时、页数、统计；不打印令牌、Authorization 头与任何 memo 正文。
  logger.info(`[memos] 同步结束：${Date.now() - startedAt}ms，统计 ${JSON.stringify(stats)}`);
  return stats;
}

module.exports = {
  sync,
  loadConfig,
  requestPage,
  performGet,
  formatUtc,
  imageUrl,
  rewriteMemosImages,
  buildImages,
  buildLabel,
  UPSERT_SQL,
  PAGE_SIZE,
  MAX_PAGES
};
