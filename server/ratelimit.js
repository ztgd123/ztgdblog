'use strict';

const config = require('./config');
const db = require('./db');
const logger = require('./logger');














const memory = new Map();

const WINDOWS = Object.freeze({
  view: config.rateLimit.viewWindowMs,
  comment: config.rateLimit.commentWindowMs,
  link: config.rateLimit.linkWindowMs,
  like: config.rateLimit.likeWindowMs,
  unlock: 15 * 60 * 1000
});

const UNLOCK_MAX_FAILURES = 5;

const MAX_WINDOW_MS = Math.max(WINDOWS.view, WINDOWS.comment, WINDOWS.like, WINDOWS.unlock);

// 为什么不扩 visit_record 的 ENUM：kind 只有 view/like，扩列要额外迁移；纯内存限流足够。
function allowUnlock(ipHash, articleId) {
  return hit(`unlock:${ipHash}:${articleId}`, WINDOWS.unlock, UNLOCK_MAX_FAILURES);
}

function clearUnlock(ipHash, articleId) {
  unhit(`unlock:${ipHash}:${articleId}`);
}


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


function hit(key, windowMs, limit) {
  const now = Date.now();
  let stamps = memory.get(key);
  if (!stamps) {
    stamps = [];
    memory.set(key, stamps);
  }
  const cutoff = now - windowMs;
  
  let drop = 0;
  while (drop < stamps.length && stamps[drop] <= cutoff) drop += 1;
  if (drop > 0) stamps.splice(0, drop);
  if (stamps.length >= limit) return false;
  stamps.push(now);
  return true;
}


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





async function allowView(ipHash, targetType, targetId) {
  tableOf(targetType); 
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


function allowComment(ipHash) {
  return hit(`comment:${ipHash}`, WINDOWS.comment, 1);
}


function allowLink(ipHash) {
  return hit(`link:${ipHash}`, WINDOWS.link, 1);
}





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


function cleanupMemory(now) {
  const cutoff = now - MAX_WINDOW_MS;
  const stale = [];
  for (const [key, stamps] of memory) {
    let drop = 0;
    while (drop < stamps.length && stamps[drop] <= cutoff) drop += 1;
    if (drop > 0) stamps.splice(0, drop);
    
    if (stamps.length === 0) stale.push(key);
  }
  for (const key of stale) memory.delete(key);
}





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
  cleanup(); 
  janitorTimer = setInterval(() => { cleanup(); }, config.rateLimit.janitorIntervalMs);
  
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
  allowUnlock,
  clearUnlock,
  claimLike,
  cleanup,
  cleanupMemory,
  startJanitor,
  stopJanitor,
  
  _memory: memory
};
