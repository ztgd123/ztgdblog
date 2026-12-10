'use strict';

const nodemailer = require('nodemailer');
const { URL } = require('url');
const path = require('path');
const fs = require('fs');
const config = require('../config');
const db = require('../db');
const logger = require('../logger');
const mailConstants = require('./mailConstants');
const templates = require('./mailTemplates');
const replyPolicy = require('./replyPolicy');

const KEYS = mailConstants.CONFIG_KEYS;
const PAPER_BG_PATH = path.join(__dirname, '../../assets/img/bg.jpg');










function parseValue(type, raw) {
  if (type === 'boolean') return raw === '1' || raw === true || raw === 'true';
  if (type === 'number') return Number(raw);
  if (type === 'json') {
    try { return JSON.parse(raw); } catch (err) { return null; }
  }
  return raw;
}


async function loadSmtpConfig() {
  const [rows] = await db.query('SELECT cfg_key, value, type FROM config');
  const map = Object.create(null);
  for (let i = 0; i < rows.length; i += 1) {
    map[rows[i].cfg_key] = parseValue(rows[i].type, rows[i].value);
  }

  const user = String(map[KEYS.SMTP_USER] === undefined ? '' : map[KEYS.SMTP_USER]).trim();
  const fromName = String(map[KEYS.MAIL_FROM_NAME] === undefined ? '' : map[KEYS.MAIL_FROM_NAME]).trim()
    || mailConstants.MAIL_SITE_NAME;
  const notifyTo = String(map[KEYS.MAIL_NOTIFY_TO] === undefined ? '' : map[KEYS.MAIL_NOTIFY_TO]).trim() || user;

  return {
    host: String(map[KEYS.SMTP_HOST] === undefined ? '' : map[KEYS.SMTP_HOST]).trim(),
    port: Number(map[KEYS.SMTP_PORT]) || 465,
    
    secure: map[KEYS.SMTP_SECURE] === undefined ? true : Boolean(map[KEYS.SMTP_SECURE]),
    user,
    pass: String(map[KEYS.SMTP_PASS] === undefined ? '' : map[KEYS.SMTP_PASS]),
    fromName,
    notifyTo,
    commentEnabled: map[KEYS.MAIL_COMMENT_NOTIFY_ENABLED] === undefined
      ? true : Boolean(map[KEYS.MAIL_COMMENT_NOTIFY_ENABLED]),
    replyEnabled: map[KEYS.MAIL_REPLY_NOTIFY_ENABLED] === undefined
      ? true : Boolean(map[KEYS.MAIL_REPLY_NOTIFY_ENABLED])
  };
}


function hasSmtp(cfg) {
  return Boolean(cfg && cfg.host && cfg.port && cfg.user && cfg.pass);
}

async function isEnabled() {
  try {
    return hasSmtp(await loadSmtpConfig());
  } catch (err) {
    logger.warn('读取 SMTP 配置失败，邮件功能按未配置处理', err);
    return false;
  }
}

function buildTransport(cfg) {
  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: { user: cfg.user, pass: cfg.pass },
    
    tls: { minVersion: 'TLSv1.2' },
    connectionTimeout: mailConstants.SMTP_TIMEOUT_MS,
    greetingTimeout: mailConstants.SMTP_TIMEOUT_MS,
    socketTimeout: mailConstants.SMTP_TIMEOUT_MS
  });
}





async function sendWithRetry(cfg, mailOptions, label) {
  let transport = null;
  let lastError = null;
  try {
    transport = buildTransport(cfg);
    const fromName = String(cfg.fromName).replace(/"/g, "'");
    const options = Object.assign({
      from: `"${fromName}" <${cfg.user}>`
    }, mailOptions);

    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const info = await transport.sendMail(options);
        logger.info(`邮件已发送 [${label}] to=${options.to || ''} subject=${options.subject || ''} id=${info && info.messageId || ''}`);
        return true;
      } catch (err) {
        lastError = err;
        
        if (attempt === 0) {
          logger.warn(`邮件发送失败，重试一次 [${label}] to=${options.to || ''}: ${err && err.message || err}`);
        }
      }
    }
    logger.warn(`邮件发送失败（已重试）[${label}] to=${mailOptions.to || ''}: ${lastError && lastError.message || lastError}`);
    return false;
  } catch (err) {
    logger.warn(`邮件发送异常 [${label}] to=${mailOptions.to || ''}`, err);
    return false;
  } finally {
    if (transport && typeof transport.close === 'function') {
      try { transport.close(); } catch (err) { logger.debug('关闭 SMTP transport 时忽略异常', err); }
    }
  }
}





function buildTargetUrl(context) {
  const ctx = context || {};
  const base = String(ctx.siteUrl || config.siteUrl || '').trim();
  const targetPath = String(ctx.targetPath || '').trim();
  if (!base || !targetPath || targetPath.charAt(0) !== '/') return '';
  try {
    const parsed = new URL(targetPath, base);
    if (!/^https?:$/i.test(parsed.protocol)) return '';
    return parsed.href;
  } catch (err) {
    return '';
  }
}

// 纹理图以 cid 内嵌；文件缺失或读取异常时降级为纯色背景，不能因图片导致邮件发送失败
function paperBackgroundAttachments() {
  try {
    if (!fs.existsSync(PAPER_BG_PATH)) return [];
    return [{ filename: 'bg.jpg', path: PAPER_BG_PATH, cid: 'paper-bg' }];
  } catch (err) {
    logger.debug('纸张纹理图不可用，邮件背景降级为纯色', err);
    return [];
  }
}

async function sendReplyNotification(context) {
  try {
    const ctx = context || {};
    const parent = ctx.parent || {};
    const reply = ctx.reply || {};
    const cfg = await loadSmtpConfig();

    if (!hasSmtp(cfg)) {
      logger.debug('SMTP 未配置完整，跳过回复通知');
      return false;
    }
    if (!cfg.replyEnabled) {
      logger.debug('回复通知开关关闭，跳过');
      return false;
    }
    const to = String(parent.author_email || parent.authorEmail || '').trim();
    if (!to) {
      logger.debug('被回复者没有邮箱，跳过回复通知');
      return false;
    }
    
    if (!replyPolicy.shouldNotifyReply(parent, reply)) {
      logger.debug('信息与直接父评论一致（追评），跳过回复通知');
      return false;
    }

    const replyName = reply.author_name || reply.authorName;
    const absoluteUrl = buildTargetUrl(ctx);
    // DB 行是 snake_case，历史调用也会传 camelCase，两种都兜住。
    // 注意：这三个字段是「你留下的话」正文与两处日期的唯一数据来源，
    // 上游 commentService 若没 SELECT 父评论的 content/created_at、或没给 reply 带 created_at，
    // 这里就会全空并渲染出「有标签、无正文」的邮件——加日志让线上能一眼定位到断在哪一环。
    const replyExtra = {
      parentContent: parent.content || parent.content_html || parent.contentHtml || '',
      parentCreatedAt: parent.created_at || parent.createdAt || '',
      replyCreatedAt: reply.created_at || reply.createdAt || ''
    };
    if (!replyExtra.parentContent || !replyExtra.parentCreatedAt || !replyExtra.replyCreatedAt) {
      logger.warn('回复通知：父评论正文/时间或回复时间缺失，本邮件将不显示被回复原文；'
        + '请确认服务器已部署含 content/created_at 的 commentService.js 并重启进程');
    }
    return await sendWithRetry(cfg, {
      to,
      subject: templates.replySubject(),
      text: templates.replyBody(replyName, reply.content, ctx.targetTitle, absoluteUrl),
      html: templates.replyHtml(replyName, reply.content, ctx.targetTitle, absoluteUrl, replyExtra),
      attachments: paperBackgroundAttachments()
    }, 'reply');
  } catch (err) {
    logger.warn('回复通知内部异常（已吞掉，不影响评论提交）', err);
    return false;
  }
}


async function sendDigest(comments) {
  try {
    const list = Array.isArray(comments) ? comments : [];
    if (!list.length) {
      logger.debug('本次汇总没有待审评论，跳过发信');
      return false;
    }
    const cfg = await loadSmtpConfig();
    if (!hasSmtp(cfg)) {
      logger.debug('SMTP 未配置完整，跳过新评论汇总');
      return false;
    }
    if (!cfg.commentEnabled) {
      logger.debug('新评论汇总开关关闭，跳过');
      return false;
    }
    if (!cfg.notifyTo) {
      logger.debug('未配置博主收件邮箱，跳过新评论汇总');
      return false;
    }

    return await sendWithRetry(cfg, {
      to: cfg.notifyTo,
      subject: templates.digestSubject(list.length),
      text: templates.digestBody(list)
    }, 'digest');
  } catch (err) {
    logger.warn('新评论汇总内部异常（已吞掉）', err);
    return false;
  }
}


async function sendTest(to) {
  try {
    const cfg = await loadSmtpConfig();
    if (!hasSmtp(cfg)) {
      logger.warn('测试邮件跳过：SMTP 四项配置未填全');
      return false;
    }
    const target = String(to === null || to === undefined ? '' : to).trim() || cfg.notifyTo;
    if (!target) {
      logger.warn('测试邮件跳过：没有收件人');
      return false;
    }
    return await sendWithRetry(cfg, {
      to: target,
      subject: `【${mailConstants.MAIL_SITE_NAME}】邮件配置测试`,
      text: `这是一封来自${mailConstants.MAIL_SITE_NAME}的测试邮件。\n收到即表示 SMTP 配置可用。`
    }, 'test');
  } catch (err) {
    logger.warn('测试邮件内部异常（已吞掉）', err);
    return false;
  }
}

module.exports = {
  loadSmtpConfig,
  isEnabled,
  sendReplyNotification,
  sendDigest,
  sendTest,
  buildTargetUrl
};
