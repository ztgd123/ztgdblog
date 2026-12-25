'use strict';

const db = require('../db');
const errors = require('../errors');
const markdown = require('../markdown');
const slug = require('../slug');
const logger = require('../logger');
const mailConstants = require('./mailConstants');
const replyPolicy = require('./replyPolicy');
const mailService = require('./mailService');






const VALID_TYPES = ['article', 'note'];
const MODERATION_KEY = 'comment_moderation_enabled';

async function isModerationEnabled() {
  const [rows] = await db.query('SELECT value FROM config WHERE cfg_key = ? LIMIT 1', [MODERATION_KEY]);
  if (!rows.length) return false;
  const raw = String(rows[0].value === null || rows[0].value === undefined ? '' : rows[0].value)
    .trim()
    .toLowerCase();
  return raw === '1' || raw === 'true';
}

function tableOf(targetType) {
  if (targetType === 'article') return 'article';
  if (targetType === 'note') return 'note';
  throw errors.badRequest('评论目标类型不合法');
}








function normalizeAvatarUrl(value) {
  const raw = value === null || value === undefined ? '' : String(value);
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) return '';
  return trimmed.slice(0, 500);
}

function toDto(row) {
  return {
    id: Number(row.id),
    parentId: row.parent_id ? Number(row.parent_id) : null,
    authorName: row.author_name,
    authorUrl: row.author_url || '',
    authorAvatar: row.author_avatar || '',
    content: row.content,
    createdAt: db.toIso(row.created_at)
  };
}

async function list(targetType, targetId, page) {
  tableOf(targetType);
  const current = Math.max(1, Number.parseInt(page, 10) || 1);
  const pageSize = 10;
  const params = [targetType, Number(targetId) || 0, 'approved'];
  const fields = 'id, parent_id, author_name, author_url, author_avatar, content, created_at';

  const [countRows] = await db.query(
    'SELECT COUNT(*) AS total FROM comment WHERE target_type = ? AND target_id = ? AND status = ?',
    params
  );
  const total = Number(countRows[0].total) || 0;

  const [rootCountRows] = await db.query(
    'SELECT COUNT(*) AS total FROM comment WHERE target_type = ? AND target_id = ? AND status = ? '
    + 'AND (parent_id IS NULL OR parent_id = 0)',
    params
  );
  const rootTotal = Number(rootCountRows[0].total) || 0;
  const pages = Math.max(1, Math.ceil(rootTotal / pageSize));
  const [rootRows] = await db.query(
    `SELECT ${fields} FROM comment WHERE target_type = ? AND target_id = ? AND status = ? `
    + 'AND (parent_id IS NULL OR parent_id = 0) ORDER BY created_at ASC, id ASC LIMIT ? OFFSET ?',
    params.concat([pageSize, (current - 1) * pageSize])
  );

  const rows = rootRows.slice();
  let parentIds = rootRows.map((row) => Number(row.id)).filter(Boolean);
  while (parentIds.length) {
    const placeholders = parentIds.map(() => '?').join(', ');
    const [children] = await db.query(
      `SELECT ${fields} FROM comment WHERE target_type = ? AND target_id = ? AND status = ? `
      + `AND parent_id IN (${placeholders}) ORDER BY created_at ASC, id ASC`,
      params.concat(parentIds)
    );
    if (!children.length) break;
    rows.push(...children);
    parentIds = children.map((row) => Number(row.id)).filter(Boolean);
  }

  return {
    list: rows.map(toDto),
    total,
    page: current,
    pageSize,
    pages,
    rootTotal
  };
}


function utcNow() {
  return db.utcNow();
}

async function create(payload, ipHash, context) {
  const data = payload || {};
  const ctx = context || {};
  const targetType = String(data.targetType || '');
  const targetId = Number(data.targetId) || 0;
  const table = tableOf(targetType);
  if (!targetId) throw errors.badRequest('评论目标不存在');

  const authorName = String(data.authorName || '').trim().slice(0, 64);
  const content = String(data.content || '').trim();
  if (!authorName) throw errors.badRequest('请填写昵称');
  if (!content) throw errors.badRequest('请填写评论内容');
  if (content.length > 2000) throw errors.badRequest('评论内容过长');

  
  const titleColumn = table === 'article' ? 'title' : 'label';
  const [targets] = await db.query(`SELECT id, ${titleColumn} AS target_title FROM ${table} WHERE id = ? LIMIT 1`, [targetId]);
  if (!targets.length) throw errors.notFound('评论目标不存在');
  const targetTitle = table === 'note'
    ? (String(targets[0].target_title || '').trim() || '说说')
    : String(targets[0].target_title || '').trim();

  



  const moderationEnabled = await isModerationEnabled();
  const parentId = data.parentId ? Number(data.parentId) : 0;
  let parent = null;
  let status = 'pending';
  if (!moderationEnabled) status = 'approved';
  if (parentId) {
    // content / created_at 必须一并 SELECT：邮件模板要用它们渲染「你留下的话」正文与「评论于 X月X日」。
    // 早期版本只查身份字段，导致回复邮件只剩空标签——那是上游数据缺失，不是模板 HTML 结构问题，勿删这两列。
    const [parentRows] = await db.query(
      'SELECT id, target_type, target_id, author_name, author_email, status, content, created_at FROM comment '
      + "WHERE id = ? AND status <> 'spam' LIMIT 1",
      [parentId]
    );
    const candidate = parentRows[0];
    if (candidate && candidate.target_type === targetType && Number(candidate.target_id) === targetId) {
      parent = candidate;
      status = 'approved';
    } else {
      logger.debug(`父评论 ${parentId} 不存在/已删除/跨目标，本次按顶层评论待审处理`);
    }
  }

  const authorEmail = String(data.authorEmail || '').trim().slice(0, 128);
  const contentHtml = markdown.sanitize(content.replace(/\n/g, '<br>'));
  // 写入库与回复通知共用同一时间戳，避免两次 utcNow() 跨秒不一致
  const createdAt = utcNow();
  const [result] = await db.query(
    'INSERT INTO comment (target_type, target_id, parent_id, author_name, author_email, '
    + 'author_url, author_avatar, content, status, ip_hash, created_at) '
    + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [
      targetType,
      targetId,
      parent ? parentId : null,
      authorName,
      authorEmail,
      
      /^https?:\/\//i.test(String(data.authorUrl || '')) ? String(data.authorUrl).slice(0, 255) : '',
      
      normalizeAvatarUrl(data.authorAvatar),
      
      contentHtml,
      status,
      String(ipHash || ''),
      createdAt
    ]
  );

  const id = Number(result.insertId);
  const isReply = status === 'approved';

  let targetPath = '/notes';
  if (table === 'article') {
    let urlKey = targets[0].url_key;
    if (!urlKey && parent) {
      const [keyRows] = await db.query('SELECT url_key FROM article WHERE id = ? LIMIT 1', [targetId]);
      urlKey = keyRows.length ? keyRows[0].url_key : '';
    }
    targetPath = slug.publicUrl(urlKey);
  }

  if (isReply) {
    
    try {
      await recount(targetType, targetId);
    } catch (err) {
      logger.warn(`回复 ${id} 已入库但评论数回写失败`, err);
    }

    // created_at 与入库共用同一时间戳：邮件「新的回复」日期直接读它，
    // 漏传会让邮件右侧日期空白（与评论是否入库成功无关）。
    const reply = {
      id,
      author_name: authorName,
      author_email: authorEmail,
      content: contentHtml,
      status,
      created_at: createdAt
    };
    if (parent && replyPolicy.shouldNotifyReply(parent, reply)) {
      
      Promise.resolve(mailService.sendReplyNotification({
        parent,
        reply,
        targetTitle,
        targetPath,
        siteUrl: ctx.siteUrl
      })).catch((err) => logger.warn('回复通知异步触发异常（已吞掉）', err));
    }
  }

  return { id, status, isReply };
}









const PENDING_FOR_DIGEST_SQL = 'SELECT c.id, c.author_name, c.content, c.created_at, '
  + "CASE c.target_type WHEN 'article' THEN a.title "
  + "WHEN 'note' THEN COALESCE(NULLIF(n.label, ''), '说说') ELSE '说说' END AS target_title "
  + 'FROM comment c '
  + "LEFT JOIN article a ON c.target_type = 'article' AND a.id = c.target_id "
  + "LEFT JOIN note n ON c.target_type = 'note' AND n.id = c.target_id "
  + "WHERE c.id > ? AND c.status = 'pending' ORDER BY c.id ASC LIMIT ?";

async function pendingForDigest(lastId, queryFn) {
  const run = typeof queryFn === 'function' ? queryFn : db.query;
  const from = Math.max(0, Number(lastId) || 0);
  const [rows] = await run(PENDING_FOR_DIGEST_SQL, [from, mailConstants.DIGEST_LIMIT]);
  return rows.map((row) => ({
    id: Number(row.id),
    authorName: row.author_name || '',
    content: row.content || '',
    createdAt: db.toIso(row.created_at),
    targetTitle: row.target_title || '说说'
  }));
}







const STATUSES = ['pending', 'approved', 'spam'];

function adminToDto(row) {
  return {
    id: Number(row.id),
    targetType: row.target_type,
    targetId: Number(row.target_id),
    targetTitle: row.target_title || '',
    targetUrl: row.target_url || '',
    parentId: row.parent_id ? Number(row.parent_id) : null,
    authorName: row.author_name,
    authorEmail: row.author_email || '',
    authorUrl: row.author_url || '',
    authorAvatar: row.author_avatar || '',
    content: row.content,
    status: row.status,
    createdAt: db.toIso(row.created_at)
  };
}


async function adminList(query) {
  const q = query || {};
  const page = Math.max(1, Number.parseInt(q.page, 10) || 1);
  const pageSize = Math.min(100, Math.max(1, Number.parseInt(q.pageSize, 10) || 20));
  const where = ['1 = 1'];
  const params = [];

  const status = String(q.status || '').trim();
  if (status && STATUSES.indexOf(status) !== -1) {
    where.push('c.status = ?');
    params.push(status);
  }
  const targetType = String(q.targetType || '').trim();
  if (targetType && VALID_TYPES.indexOf(targetType) !== -1) {
    where.push('c.target_type = ?');
    params.push(targetType);
  }
  if (q.keyword) {
    where.push('(c.author_name LIKE ? OR c.content LIKE ?)');
    const escaped = String(q.keyword).replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
    params.push(`%${escaped}%`, `%${escaped}%`);
  }

  const clause = `WHERE ${where.join(' AND ')}`;
  const [countRows] = await db.query(`SELECT COUNT(*) AS total FROM comment c ${clause}`, params);
  const total = Number(countRows[0].total) || 0;

  
  const [rows] = await db.query(
    'SELECT c.*, a.title AS article_title, a.url_key AS article_url_key, n.label AS note_label '
    + 'FROM comment c '
    + 'LEFT JOIN article a ON c.target_type = \'article\' AND a.id = c.target_id '
    + 'LEFT JOIN note n ON c.target_type = \'note\' AND n.id = c.target_id '
    + `${clause} ORDER BY FIELD(c.status, 'pending', 'approved', 'spam'), c.created_at DESC, c.id DESC `
    + 'LIMIT ? OFFSET ?',
    params.concat([pageSize, (page - 1) * pageSize])
  );

  const list = rows.map((row) => {
    const dto = adminToDto(row);
    if (row.article_title) {
      dto.targetTitle = row.article_title;
      dto.targetUrl = slug.publicUrl(row.article_url_key);
    } else if (row.note_label) {
      dto.targetTitle = row.note_label;
      dto.targetUrl = '/notes';
    } else if (row.target_type === 'note') {
      dto.targetTitle = '说说';
      dto.targetUrl = '/notes';
    }
    return dto;
  });

  return {
    list,
    total,
    page,
    pageSize,
    pages: Math.max(1, Math.ceil(total / pageSize))
  };
}






async function moderate(id, status) {
  const commentId = Number(id) || 0;
  if (!commentId) throw errors.badRequest('评论 id 不合法');
  const next = String(status || '').trim();
  if (STATUSES.indexOf(next) === -1) throw errors.badRequest('评论状态不合法');

  const [rows] = await db.query(
    'SELECT id, target_type, target_id FROM comment WHERE id = ? LIMIT 1',
    [commentId]
  );
  if (!rows.length) throw errors.notFound('评论不存在');

  await db.query('UPDATE comment SET status = ?, updated_at = ? WHERE id = ?', [next, db.utcNow(), commentId]);
  const count = await recount(rows[0].target_type, Number(rows[0].target_id));
  return { id: commentId, status: next, commentCount: count };
}

async function remove(id) {
  const commentId = Number(id) || 0;
  if (!commentId) throw errors.badRequest('评论 id 不合法');
  const [rows] = await db.query(
    'SELECT id, target_type, target_id FROM comment WHERE id = ? LIMIT 1',
    [commentId]
  );
  if (!rows.length) throw errors.notFound('评论不存在');

  
  await db.query('DELETE FROM comment WHERE id = ? OR parent_id = ?', [commentId, commentId]);
  const count = await recount(rows[0].target_type, Number(rows[0].target_id));
  return { id: commentId, commentCount: count };
}






async function recount(targetType, targetId) {
  const table = tableOf(targetType);
  const id = Number(targetId) || 0;
  if (!id) return 0;
  const [rows] = await db.query(
    'SELECT COUNT(*) AS total FROM comment WHERE target_type = ? AND target_id = ? AND status = ?',
    [targetType, id, 'approved']
  );
  const total = Number(rows[0].total) || 0;
  await db.query(`UPDATE ${table} SET comment_count = ? WHERE id = ?`, [total, id]);
  return total;
}

async function approveAllPending() {
  const [targets] = await db.query(
    "SELECT DISTINCT target_type, target_id FROM comment WHERE status = 'pending'"
  );
  if (!targets.length) return { approved: 0 };

  const [result] = await db.query(
    "UPDATE comment SET status = 'approved', updated_at = ? WHERE status = 'pending'",
    [db.utcNow()]
  );

  for (let i = 0; i < targets.length; i += 1) {
    const row = targets[i];
    try {
      await recount(row.target_type, Number(row.target_id));
    } catch (err) {
      logger.warn(`自动通过待审核评论后回写评论数失败 (${row.target_type}#${row.target_id})`, err);
    }
  }

  return { approved: Number(result.affectedRows) || 0 };
}

async function syncPendingIfModerationOff() {
  if (await isModerationEnabled()) return { approved: 0, skipped: true };
  return approveAllPending();
}

module.exports = {
  list,
  create,
  pendingForDigest,
  toDto,
  adminToDto,
  normalizeAvatarUrl,
  utcNow,
  VALID_TYPES,
  adminList,
  moderate,
  remove,
  recount,
  isModerationEnabled,
  approveAllPending,
  syncPendingIfModerationOff
};
