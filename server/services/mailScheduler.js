'use strict';

const db = require('../db');
const logger = require('../logger');
const timezone = require('../../assets/js/timezone');
const mailConstants = require('./mailConstants');
const mailService = require('./mailService');
const commentService = require('./commentService');

const KEYS = mailConstants.CONFIG_KEYS;












let timer = null;
let running = false;


function nextSlotDelayMs(now) {
  const current = now instanceof Date ? now : new Date();
  const hours = mailConstants.SLOT_UTC_HOURS;
  let target = null;
  for (let i = 0; i < hours.length; i += 1) {
    if (hours[i] > current.getUTCHours()) { target = hours[i]; break; }
  }

  const next = new Date(current.getTime());
  if (target === null) {
    next.setUTCDate(next.getUTCDate() + 1);
    next.setUTCHours(hours[0], 0, 0, 0);
  } else {
    next.setUTCHours(target, 0, 0, 0);
  }
  return Math.max(1000, next.getTime() - current.getTime());
}


function slotKeyOf(now) {
  const parts = timezone.beijingParts(now instanceof Date ? now : new Date());
  if (!parts) return 'unknown';
  return `${parts.year}_${mailConstants.pad2(parts.month)}_${mailConstants.pad2(parts.day)}`
    + `_${mailConstants.pad2(parts.hour)}`;
}

function scheduleNext() {
  if (!running) return;
  const delay = nextSlotDelayMs(new Date());
  timer = setTimeout(() => {
    timer = null;
    if (!running) return;
    
    Promise.resolve()
      .then(() => runSlotOnce())
      .catch((err) => logger.warn('定时汇总执行异常', err))
      .then(() => { if (running) scheduleNext(); });
  }, delay);
  
  if (typeof timer.unref === 'function') timer.unref();
  logger.debug(`下一次邮件汇总约 ${Math.round(delay / 60000)} 分钟后触发`);
}

function start() {
  if (running) return;
  running = true;
  scheduleNext();
  logger.info('邮件汇总调度器已启动（北京 08:00 / 20:00）');
}

function stop() {
  running = false;
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  logger.info('邮件汇总调度器已停止');
}


async function runSlotOnce(now) {
  const at = now instanceof Date ? now : new Date();
  const slotKey = slotKeyOf(at);
  let outcome = null;

  try {
    outcome = await db.withTransaction(async (conn) => {
      const claim = mailConstants.claimKey(slotKey);
      try {
        
        await conn.query(
          'INSERT INTO config (cfg_key, value, type) VALUES (?, ?, ?)',
          [claim, at.toISOString(), 'string']
        );
      } catch (err) {
        if (err && (err.code === 'ER_DUP_ENTRY' || err.errno === 1062)) {
          return { slotKey, claimed: false, count: 0, comments: [], reason: 'claimed' };
        }
        throw err;
      }

      const [lastRows] = await conn.query(
        'SELECT value FROM config WHERE cfg_key = ? LIMIT 1',
        [KEYS.MAIL_STATE_LAST_ID]
      );
      const lastId = lastRows.length ? (Number(lastRows[0].value) || 0) : 0;
      
      const comments = await commentService.pendingForDigest(lastId, conn.query.bind(conn));
      const maxId = comments.reduce((max, item) => Math.max(max, Number(item.id) || 0), lastId);

      if (comments.length) {
        if (lastRows.length) {
          await conn.query('UPDATE config SET value = ? WHERE cfg_key = ?', [String(maxId), KEYS.MAIL_STATE_LAST_ID]);
        } else {
          await conn.query(
            'INSERT INTO config (cfg_key, value, type) VALUES (?, ?, ?)',
            [KEYS.MAIL_STATE_LAST_ID, String(maxId), 'number']
          );
        }
      }
      return { slotKey, claimed: true, count: comments.length, comments, reason: '' };
    });
  } catch (err) {
    logger.warn('邮件槽位领取或水位推进失败', err);
    return { slotKey, claimed: false, count: 0, sent: false, reason: 'error' };
  }

  if (!outcome.claimed) {
    logger.info(`邮件槽位 ${slotKey} 已被领取，跳过（幂等）`);
    return { slotKey, claimed: false, count: 0, sent: false, reason: 'claimed' };
  }
  if (!outcome.count) {
    logger.debug(`邮件槽位 ${slotKey} 没有待审评论`);
    return { slotKey, claimed: true, count: 0, sent: false, reason: 'empty' };
  }

  
  const sent = await mailService.sendDigest(outcome.comments);
  return {
    slotKey,
    claimed: true,
    count: outcome.count,
    sent,
    reason: sent ? 'sent' : 'send_failed'
  };
}

module.exports = { start, stop, runSlotOnce, nextSlotDelayMs, slotKeyOf };
