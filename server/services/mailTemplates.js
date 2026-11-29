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


function replyBody(replyName, replyHtml, targetTitle) {
  const name = String(replyName === null || replyName === undefined ? '' : replyName).trim() || '匿名访客';
  const title = String(targetTitle === null || targetTitle === undefined ? '' : targetTitle).trim() || '说说';
  return `您在${MAIL_SITE_NAME}《${title}》的评论有新的回复：'${htmlToPlainText(replyHtml)}'——${name}`;
}

module.exports = {
  digestSubject,
  digestBody,
  replySubject,
  replyBody,
  htmlToPlainText,
  beijingTime
};
