'use strict';

const db = require('../db');
const errors = require('../errors');
const markdown = require('../markdown');
const slug = require('../slug');

/**
 * 评论读写服务（前台部分）。
 * 审核只在后台做（T05），前台提交一律 pending，审核通过后才进 list。
 */
const VALID_TYPES = ['article', 'note'];

function tableOf(targetType) {
  if (targetType === 'article') return 'article';
  if (targetType === 'note') return 'note';
  throw errors.badRequest('评论目标类型不合法');
}

/**
 * 头像地址归一化：只接受 http/https，避免 javascript: 之类的协议
 * 被拼进 <img src> 变成 XSS 入口；非法的统一存空串，前台退回首字母占位。
 * 长度上限与 DB 的 author_avatar VARCHAR(500) 保持一致。
 * @param {*} value 原始输入（可能来自 req.body，类型不可信）
 * @returns {string} 归一化后的 URL，或空串
 */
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

  const [countRows] = await db.query(
    'SELECT COUNT(*) AS total FROM comment WHERE target_type = ? AND target_id = ? AND status = ?',
    params
  );
  const total = Number(countRows[0].total) || 0;

  const [rows] = await db.query(
    'SELECT id, parent_id, author_name, author_url, author_avatar, content, created_at FROM comment '
    + 'WHERE target_type = ? AND target_id = ? AND status = ? '
    + 'ORDER BY created_at ASC, id ASC LIMIT ? OFFSET ?',
    params.concat([pageSize, (current - 1) * pageSize])
  );
  return {
    list: rows.map(toDto),
    total,
    page: current,
    pageSize,
    pages: Math.max(1, Math.ceil(total / pageSize))
  };
}

/** UTC 字符串，供 MySQL DATETIME 直接写入；实现收敛在 db.utcNow，避免多处口径漂移 */
function utcNow() {
  return db.utcNow();
}

async function create(payload, ipHash) {
  const data = payload || {};
  const targetType = String(data.targetType || '');
  const targetId = Number(data.targetId) || 0;
  const table = tableOf(targetType);
  if (!targetId) throw errors.badRequest('评论目标不存在');

  const authorName = String(data.authorName || '').trim().slice(0, 64);
  const content = String(data.content || '').trim();
  if (!authorName) throw errors.badRequest('请填写昵称');
  if (!content) throw errors.badRequest('请填写评论内容');
  if (content.length > 2000) throw errors.badRequest('评论内容过长');

  const [targets] = await db.query(`SELECT id FROM ${table} WHERE id = ? LIMIT 1`, [targetId]);
  if (!targets.length) throw errors.notFound('评论目标不存在');

  const [result] = await db.query(
    'INSERT INTO comment (target_type, target_id, parent_id, author_name, author_email, '
    + 'author_url, author_avatar, content, status, ip_hash, created_at) '
    + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [
      targetType,
      targetId,
      data.parentId ? Number(data.parentId) : null,
      authorName,
      String(data.authorEmail || '').trim().slice(0, 128),
      // 只接受 http/https，避免 javascript: 变成可点链接
      /^https?:\/\//i.test(String(data.authorUrl || '')) ? String(data.authorUrl).slice(0, 255) : '',
      // 头像同样只收 http/https，非法值直接存空串，由前台兜底首字母
      normalizeAvatarUrl(data.authorAvatar),
      // 二次防线：即便前端已转义，入库前仍走白名单清洗
      markdown.sanitize(content.replace(/\n/g, '<br>')),
      'pending',
      String(ipHash || ''),
      utcNow()
    ]
  );

  return { id: Number(result.insertId), status: 'pending' };
}

/* ============================================================
 * 后台审核侧（T05）
 * 审核动作必须连带回写 article/note 的 comment_count，
 * 否则前台卡片上的评论数会永远停在 0（计数是冗余列，没有触发器）。
 * ============================================================ */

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

/** 后台评论列表：默认按待审优先、时间倒序，支持按状态与目标类型筛选 */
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

  // 目标标题用两个 LEFT JOIN 取：评论表只存 target_type/target_id，没有多态外键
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

/**
 * 审核：pending -> approved / spam。
 * 更新后立刻回写目标表的 comment_count（只统计 approved），
 * 这样前台"审核通过后计数 +1"是一次请求内完成的，不需要额外定时任务。
 */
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

  // 子回复一并删掉，否则会留下 parent_id 指向已删评论的孤儿行
  await db.query('DELETE FROM comment WHERE id = ? OR parent_id = ?', [commentId, commentId]);
  const count = await recount(rows[0].target_type, Number(rows[0].target_id));
  return { id: commentId, commentCount: count };
}

/**
 * 重算某目标的已审核评论数并写回。
 * 先 COUNT 再 UPDATE，而不是一条 UPDATE ... SET x = (SELECT ...)：
 * MySQL 不允许在 UPDATE 的子查询里引用被更新的同一张表（错误 1093）。
 */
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

module.exports = {
  list,
  create,
  toDto,
  adminToDto,
  normalizeAvatarUrl,
  utcNow,
  VALID_TYPES,
  adminList,
  moderate,
  remove,
  recount
};
