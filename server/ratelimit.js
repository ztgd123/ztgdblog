'use strict';

const config = require('./config');
const db = require('./db');
const logger = require('./logger');

/**
 * 双层限流（单实例前提，见 ecosystem.config.js）：
 *
 * Layer A 进程内 Map 滑动窗口 —— 优点零 IO、能挡住连续点击；缺点是重启即清零。
 * Layer B MySQL visit_record —— 点赞靠 uk_dedupe 唯一键保证"同 IP 永久唯一"，
 *        浏览量靠 visit_record 留痕做审计；view 的 dedupe_key 故意写 NULL，
 *        因为同 IP 30 分钟后再次阅读应当允许再计一次。
 *
 * 为什么不全用 DB：每次浏览都写两三条 SQL，热点文章下写放大明显；
 * 为什么不全用 Map：进程重启后点赞会重复。两层各补一半，正好够个人站用。
 */

/** Map<key, number[]>：值是命中时间戳数组，滑动窗口判定时裁掉过期的 */
const memory = new Map();

const WINDOWS = Object.freeze({
  view: config.rateLimit.viewWindowMs,
  comment: config.rateLimit.commentWindowMs,
  link: config.rateLimit.linkWindowMs,
  like: config.rateLimit.likeWindowMs
});

/** 最大的窗口决定内存里保留多久的记录 */
const MAX_WINDOW_MS = Math.max(WINDOWS.view, WINDOWS.comment, WINDOWS.like);

/** target_type 是 ENUM，不能参数化到列名位置，这里用白名单映射杜绝拼接注入 */
function tableOf(targetType) {
  if (targetType === 'article') return 'article';
  if (targetType === 'note') return 'note';
  throw new Error(`非法 targetType: ${targetType}`);
}

function columnOf(kind) {
  if (kind === 'view') return 'view_count';
  if (kind === 'like') return 'like_count';
  throw new Error(`非法 kind: ${kind}`);
}

/** 命中一次；窗口内已达 limit 返回 false。同步、O(n)，n 是窗口内请求数（个位数） */
function hit(key, windowMs, limit) {
  const now = Date.now();
  let stamps = memory.get(key);
  if (!stamps) {
    stamps = [];
    memory.set(key, stamps);
  }
  const cutoff = now - windowMs;
  // 数组按时间升序，从头裁到第一个未过期的位置
  let drop = 0;
  while (drop < stamps.length && stamps[drop] <= cutoff) drop += 1;
  if (drop > 0) stamps.splice(0, drop);
  if (stamps.length >= limit) return false;
  stamps.push(now);
  return true;
}

/** DB 短暂失败时把刚刚占的 Map 名额退回去，避免一次抖动永久封禁该 IP */
function unhit(key) {
  memory.delete(key);
}

async function readCount(targetType, targetId, kind) {
  const table = tableOf(targetType);
  const column = columnOf(kind);
  try {
    const [rows] = await db.query(
      `SELECT ${column} AS n FROM ${table} WHERE id = ? LIMIT 1`,
      [targetId]
    );
    return rows.length ? Number(rows[0].n) : 0;
  } catch (err) {
    logger.warn('读取计数失败', err.message);
    return 0;
  }
}

/**
 * 浏览量计一次。成功返回 {counted:true,viewCount}，30 分钟内重复返回 counted:false。
 * 先过 Map 再写库：Map 挡住的重复请求完全不碰 DB。
 */
async function allowView(ipHash, targetType, targetId) {
  tableOf(targetType); // 提前校验，非法类型直接抛错给路由转 400
  const key = `view:${ipHash}:${targetType}:${targetId}`;
  if (!hit(key, WINDOWS.view, 1)) {
    return { counted: false, viewCount: await readCount(targetType, targetId, 'view') };
  }

  try {
    await db.withTransaction(async (conn) => {
      await conn.query(
        'INSERT INTO visit_record (ip_hash, target_type, target_id, kind, dedupe_key) VALUES (?, ?, ?, ?, NULL)',
        [ipHash, targetType, targetId, 'view']
      );
      await conn.query(
        `UPDATE ${tableOf(targetType)} SET view_count = view_count + 1 WHERE id = ?`,
        [targetId]
      );
    });
    return { counted: true, viewCount: await readCount(targetType, targetId, 'view') };
  } catch (err) {
    unhit(key);
    logger.warn('浏览量写入失败，本次不计入', err.message);
    return { counted: false, viewCount: await readCount(targetType, targetId, 'view') };
  }
}

/** 评论限流：同步布尔即可，不需要回写目标计数（计数由评论审核流程负责） */
function allowComment(ipHash) {
  return hit(`comment:${ipHash}`, WINDOWS.comment, 1);
}

/** 友链申请限流：独立 key，不跟评论共用窗口，避免提交评论后立刻申请被误伤 */
function allowLink(ipHash) {
  return hit(`link:${ipHash}`, WINDOWS.link, 1);
}

/**
 * 点赞：同 IP 同目标永久唯一。
 * INSERT IGNORE + uk_dedupe 唯一键是最终裁判；Map 只负责挡住绝大多数重复点击，少一次 DB 往返。
 */
async function claimLike(ipHash, targetType, targetId) {
  tableOf(targetType);
  const dedupeKey = `like:${ipHash}:${targetType}:${targetId}`;
  if (!hit(`like-mem:${dedupeKey}`, WINDOWS.like, 1)) {
    return { counted: false, likeCount: await readCount(targetType, targetId, 'like') };
  }

  try {
    const inserted = await db.withTransaction(async (conn) => {
      const [result] = await conn.query(
        'INSERT IGNORE INTO visit_record (ip_hash, target_type, target_id, kind, dedupe_key) VALUES (?, ?, ?, ?, ?)',
        [ipHash, targetType, targetId, 'like', dedupeKey]
      );
      // 进程重启后 Map 已清零，但 DB 唯一键仍在：affectedRows=0 说明历史上点过
      if (!result.affectedRows) return false;
      await conn.query(
        `UPDATE ${tableOf(targetType)} SET like_count = like_count + 1 WHERE id = ?`,
        [targetId]
      );
      return true;
    });

    return {
      counted: inserted,
      likeCount: await readCount(targetType, targetId, 'like')
    };
  } catch (err) {
    unhit(`like-mem:${dedupeKey}`);
    logger.warn('点赞写入失败', err.message);
    return { counted: false, likeCount: await readCount(targetType, targetId, 'like') };
  }
}

/** 清理过期 Map 键。遍历时删除是安全的，JS Map 支持迭代中删除当前项 */
function cleanupMemory(now) {
  const cutoff = now - MAX_WINDOW_MS;
  const stale = [];
  for (const [key, stamps] of memory) {
    let drop = 0;
    while (drop < stamps.length && stamps[drop] <= cutoff) drop += 1;
    if (drop > 0) stamps.splice(0, drop);
    // 时间戳全部过期 -> 整键删除，防止长期运行后 Map 无限膨胀
    if (stamps.length === 0) stale.push(key);
  }
  for (const key of stale) memory.delete(key);
}

/**
 * 分批清理 30 天前的 visit_record。
 * 一次 DELETE 上限 1000 行、最多循环 100 批：避免长事务锁表拖慢前台写入。
 */
async function cleanupDb() {
  let removed = 0;
  const batch = config.rateLimit.cleanupBatch;
  for (let i = 0; i < 100; i += 1) {
    const [result] = await db.query(
      'DELETE FROM visit_record WHERE created_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? DAY) LIMIT ?',
      [config.rateLimit.visitRetentionDays, batch]
    );
    removed += result.affectedRows;
    if (result.affectedRows < batch) break;
  }
  return removed;
}

async function cleanup() {
  cleanupMemory(Date.now());
  if (!db || !db.query) return { memoryKeys: memory.size, dbRows: 0 };
  try {
    const dbRows = await cleanupDb();
    return { memoryKeys: memory.size, dbRows };
  } catch (err) {
    logger.warn('visit_record 清理失败（不影响服务）', err.message);
    return { memoryKeys: memory.size, dbRows: 0 };
  }
}

let janitorTimer = null;

function startJanitor() {
  if (janitorTimer) return;
  cleanup(); // 启动即清一次，不 await：不能用 DB 可用性阻塞 HTTP 监听
  janitorTimer = setInterval(() => { cleanup(); }, config.rateLimit.janitorIntervalMs);
  // unref 让定时器不阻止进程退出，PM2 停止时不会卡住
  if (typeof janitorTimer.unref === 'function') janitorTimer.unref();
}

function stopJanitor() {
  if (janitorTimer) {
    clearInterval(janitorTimer);
    janitorTimer = null;
  }
}

module.exports = {
  allowView,
  allowComment,
  allowLink,
  claimLike,
  cleanup,
  cleanupMemory,
  startJanitor,
  stopJanitor,
  // 暴露给单测：直接观察/重置 Map，避免测试等待真实 30 分钟
  _memory: memory
};
