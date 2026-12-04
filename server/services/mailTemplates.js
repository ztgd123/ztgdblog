'use strict';

const timezone = require('../../assets/js/timezone');
const mailConstants = require('./mailConstants');







const MAIL_SITE_NAME = mailConstants.MAIL_SITE_NAME;

function pad2(value) {
  return mailConstants.pad2(value);
}


function htmlToPlainText(html) {
  let text = html === null || html === undefined ? '' : String(html);
  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<\/(?:p|div|li|h[1-6]|blockquote|pre)>/gi, '\n');
  text = text.replace(/<li[^>]*>/gi, '· ');
  text = text.replace(/<[^>]*>/g, '');
  text = text.replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#(?:39|x27);/gi, "'")
    
    .replace(/&amp;/gi, '&');
  
  text = text.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{2,}/g, '\n');
  return text.trim();
}


function beijingTime(iso) {
  const parts = timezone.beijingParts(iso);
  if (!parts) return '';
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)} `
    + `${pad2(parts.hour)}:${pad2(parts.minute)}`;
}

function digestSubject(count) {
  const total = Math.max(0, Number(count) || 0);
  return total > 1
    ? `【${MAIL_SITE_NAME}】站点有新的评论（${total} 条）`
    : `【${MAIL_SITE_NAME}】站点有新的评论`;
}

function digestBody(comments) {
  const list = Array.isArray(comments) ? comments : [];
  const lines = ['站点有新的评论', ''];
  list.forEach((item, index) => {
    const comment = item || {};
    lines.push(`【${index + 1}】${comment.authorName || '匿名访客'}`);
    lines.push(`时间：${beijingTime(comment.createdAt)}`);
    lines.push(`目标：${comment.targetTitle || '说说'}`);
    lines.push(`内容：${htmlToPlainText(comment.content)}`);
    lines.push('');
  });
  return lines.join('\n').trim();
}

function replySubject() {
  return `您在${MAIL_SITE_NAME}的评论有新的回复`;
}

function escapeHtml(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function replyHtml(replyName, replyContent, targetTitle, targetUrl) {
  const name = escapeHtml(String(replyName === null || replyName === undefined ? '' : replyName).trim() || '匿名访客');
  const title = escapeHtml(String(targetTitle === null || targetTitle === undefined ? '' : targetTitle).trim() || '说说');
  const plain = htmlToPlainText(replyContent);
  const body = escapeHtml(plain).replace(/\r\n?/g, '\n').replace(/\n/g, '<br>');
  const url = String(targetUrl === null || targetUrl === undefined ? '' : targetUrl).trim();
  const safeUrl = escapeHtml(url);
  const site = escapeHtml(MAIL_SITE_NAME);
  const font = 'font-family:\'PingFang SC\',\'Microsoft YaHei\',Arial,sans-serif;';
  const serif = 'font-family:Georgia,\'Songti SC\',\'Noto Serif SC\',serif;';
  const cta = url
    ? `<a href="${safeUrl}" target="_blank" style="display:inline-block;padding:11px 28px;background-color:#9C6F5C;color:#FBF8F1;text-decoration:none;border:1px solid #9C6F5C;border-radius:2px;font-size:14px;font-weight:600;letter-spacing:1px;${font}">查看原文与回复</a>`
    : `<span style="display:inline-block;padding:11px 28px;color:#7A6A5D;font-size:14px;letter-spacing:1px;${font}">查看原文与回复</span>`;

  return [
    '<!DOCTYPE html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${site} · 评论有新回复</title>`,
    '</head>',
    '<body style="margin:0;padding:0;background-color:#F3EFE6;color:#4A3B32;">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;background-color:#F3EFE6;">',
    '<tr><td align="center" style="padding:24px 12px;">',
    '<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;border-collapse:collapse;background-color:#FBF8F1;border:1px solid #D9BEAF;">',
    `<tr><td style="padding:16px 26px;background-color:#EAE3D5;border-bottom:1px solid #D9BEAF;${serif}">`,
    `<span style="font-size:16px;letter-spacing:2px;color:#9C6F5C;">${site}</span>`,
    `<span style="float:right;font-size:12px;letter-spacing:2px;color:#7A6A5D;">评论回复</span>`,
    '</td></tr>',
    `<tr><td style="padding:28px 26px 6px;${font}">`,
    `<div style="margin:0 0 10px;font-size:20px;line-height:1.5;font-weight:600;color:#4A3B32;${serif}">您在${site}的评论有新回复</div>`,
    `<div style="margin:0;font-size:13px;line-height:1.7;color:#7A6A5D;">有人在您留下的评论后写了新的回应。</div>`,
    '</td></tr>',
    '<tr><td style="padding:18px 26px 4px;">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;">',
    `<tr><td width="64" valign="top" style="width:64px;padding:6px 0;font-size:12px;letter-spacing:2px;color:#9C6F5C;${font}">原文</td>`,
    `<td valign="top" style="padding:6px 0;font-size:15px;line-height:1.6;color:#4A3B32;${serif}">《${title}》</td></tr>`,
    `<tr><td width="64" valign="top" style="width:64px;padding:6px 0;font-size:12px;letter-spacing:2px;color:#9C6F5C;${font}">回复者</td>`,
    `<td valign="top" style="padding:6px 0;font-size:15px;line-height:1.6;color:#4A3B32;${font}">${name}</td></tr>`,
    '</table>',
    '</td></tr>',
    '<tr><td style="padding:16px 26px 4px;">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;background-color:#F3EFE6;border-left:3px solid #9C6F5C;">',
    `<tr><td style="padding:14px 18px;font-size:14px;line-height:1.9;color:#4A3B32;word-break:break-word;${font}">${body}</td></tr>`,
    '</table>',
    '</td></tr>',
    `<tr><td align="center" style="padding:22px 26px 28px;${font}">${cta}</td></tr>`,
    `<tr><td align="center" style="padding:14px 26px;background-color:#EAE3D5;border-top:1px solid #D9BEAF;font-size:11px;line-height:1.7;color:#7A6A5D;${font}">`,
    `本邮件由${site}自动发出，请勿直接回复。`,
    '</td></tr>',
    '</table>',
    '</td></tr>',
    '</table>',
    '</body>',
    '</html>',
    ''
  ].join('\n');
}

function replyBody(replyName, replyHtml, targetTitle, targetUrl) {
  const name = String(replyName === null || replyName === undefined ? '' : replyName).trim() || '匿名访客';
  const title = String(targetTitle === null || targetTitle === undefined ? '' : targetTitle).trim() || '说说';
  const base = `您在${MAIL_SITE_NAME}《${title}》的评论有新的回复：'${htmlToPlainText(replyHtml)}'——${name}`;
  const url = String(targetUrl === null || targetUrl === undefined ? '' : targetUrl).trim();
  return url ? `${base}\n\n查看原文与回复：${url}` : base;
}

module.exports = {
  digestSubject,
  digestBody,
  replySubject,
  replyBody,
  replyHtml,
  escapeHtml,
  htmlToPlainText,
  beijingTime
};
