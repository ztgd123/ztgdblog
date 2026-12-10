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

// 邮件里只展示日期，沿用 beijingTime 的北京时间校验；缺值/非法值返回空串，避免脏值漏进模板
function beijingMonthDay(iso) {
  if (!beijingTime(iso)) return '';
  const parts = timezone.beijingParts(iso);
  return `${parts.month}月${parts.day}日`;
}

function beijingDotDate(iso) {
  if (!beijingTime(iso)) return '';
  const parts = timezone.beijingParts(iso);
  return `${parts.year}.${pad2(parts.month)}.${pad2(parts.day)}`;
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

// extra 可选：{ parentContent, parentCreatedAt, replyCreatedAt, bgSrc }。旧四参数调用照常工作，缺字段的块直接不渲染。
// bgSrc 缺省走 cid:paper-bg（线上内嵌附件）；本地预览可传 data URI，单独打开也能看到纹理。
function replyHtml(replyName, replyContent, targetTitle, targetUrl, extra) {
  const info = extra && typeof extra === 'object' ? extra : {};
  const rawName = String(replyName === null || replyName === undefined ? '' : replyName).trim() || '匿名访客';
  const name = escapeHtml(rawName);
  const title = escapeHtml(String(targetTitle === null || targetTitle === undefined ? '' : targetTitle).trim() || '说说');
  const plain = htmlToPlainText(replyContent);
  const body = escapeHtml(plain).replace(/\r\n?/g, '\n').replace(/\n/g, '<br>');
  const parentPlain = htmlToPlainText(info.parentContent);
  const parentBody = escapeHtml(parentPlain).replace(/\r\n?/g, '\n').replace(/\n/g, '<br>');
  const parentDate = beijingMonthDay(info.parentCreatedAt);
  const replyDate = beijingDotDate(info.replyCreatedAt);
  const initial = escapeHtml((Array.from(rawName)[0] || '匿').toUpperCase());
  const url = String(targetUrl === null || targetUrl === undefined ? '' : targetUrl).trim();
  const safeUrl = escapeHtml(url);
  const site = escapeHtml(MAIL_SITE_NAME);
  // 纸张纹理：线上用 cid 内嵌附件，预览用 data URI；无值时仍保留 cid 兜底
  const rawBg = info.bgSrc === null || info.bgSrc === undefined ? '' : String(info.bgSrc).trim();
  const bgSrc = escapeHtml(rawBg || 'cid:paper-bg');
  const font = 'font-family:\'PingFang SC\',\'Microsoft YaHei\',Arial,sans-serif;';
  const serif = 'font-family:Georgia,\'Songti SC\',\'Noto Serif SC\',serif;';
  const en = 'font-family:Georgia,\'Times New Roman\',serif;';
  // Outlook 不认 rgba：先写实色兜底，再写原型的 rgba，现代客户端取后者。
  const lineBottom = 'border-bottom:1px solid #DED5CB;border-bottom:1px solid rgba(120,90,70,.22);';
  const lineTop = 'border-top:1px solid #DED5CB;border-top:1px solid rgba(120,90,70,.22);';

  const cta = url
    ? `<a href="${safeUrl}" target="_blank" style="display:inline-block;padding:13px 30px;background-color:#9C6F5C;color:#FBF8F1;text-decoration:none;border:1px solid #9C6F5C;border-radius:2px;font-size:13px;letter-spacing:1.4px;${serif}">查看原文与回复 <span style="${en}">→</span></a>`
    : `<span style="display:inline-block;padding:13px 30px;color:#7A6A5D;font-size:13px;letter-spacing:1.4px;${serif}">查看原文与回复 <span style="${en}">→</span></span>`;

  // 日期紧跟标签放在同一单元格，避免原型里日期被挤到中间列
  const parentDateText = parentDate
    ? `<span style="padding-left:10px;font-size:11px;white-space:nowrap;color:#7A6A5D;${serif}">评论于 ${escapeHtml(parentDate)}</span>`
    : '';
  // 原评论缺失时整段不渲染，只保留带文章标题的标签行，不显示空引用框
  // 这里只输出 <table>，不能再包 <tr><td>：该片段被拼在标签 table 之后、外层 <td> 之内，
  // 邮件客户端会丢弃 <td> 里的孤立 <tr>，导致原评论（"你留下的话"正文）整段不显示。
  // 实色兜底取原型 rgba(.07) 叠在纸白上的近似色，避免客户端忽略 rgba 后落成灰底；显式清掉其余三边
  const parentQuoteRows = parentBody
    ? '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;border-top:0;border-right:0;border-bottom:0;border-left:2px solid #D9BEAF;background-color:#F6F0E8;background-color:rgba(185,138,118,.07);">'
      + `<tr><td style="padding:15px 18px 15px 20px;font-size:13.5px;line-height:1.9;letter-spacing:0.02em;color:#7A6A5D;word-break:break-word;${font}">${parentBody}</td></tr>`
      + '</table>'
    : '';

  return [
    '<!DOCTYPE html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${site} · 评论有新回复</title>`,
    '</head>',
    '<body style="margin:0;padding:0;background-color:#EAE3D5;color:#4A3B32;">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;background-color:#EAE3D5;">',
    '<tr><td align="center" style="padding:24px 12px;">',
    `<table role="presentation" width="676" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:676px;border-collapse:collapse;background-color:#FBF8F1;background-image:url('${bgSrc}');background-size:520px auto;background-repeat:repeat;border:1px solid #DED5CB;border:1px solid rgba(120,90,70,.22);box-shadow:0 2px 0 rgba(120,90,70,.05),0 22px 60px rgba(74,59,50,.13);">`,
    // 9px 内缩 + 内层细金框，替代原型里被邮件客户端剥离的 ::before
    '<tr><td style="padding:9px;">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;border:1px solid #E9DAC0;border:1px solid rgba(198,162,98,.34);">',
    '<tr><td style="padding:45px 45px 0;">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;">',
    '<tr>',
    '<td valign="middle">',
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">',
    '<tr>',
    // table-cell 不渲染圆角，圆章必须靠 td 内的 inline-block div 才能成圆
    '<td width="52" valign="middle" style="width:52px;padding:0;">',
    `<div style="display:inline-block;width:40px;height:40px;border:1.5px solid #C6A262;border-radius:50%;background-color:#E4CDB6;color:#9C6F5C;font-size:15px;line-height:40px;text-align:center;${serif}">ZT</div>`,
    '</td>',
    '<td valign="middle" style="padding-left:12px;">',
    `<div style="font-size:15px;line-height:1.3;letter-spacing:1px;color:#4A3B32;${serif}">ZTGD の小窝</div>`,
    `<div style="margin-top:3px;font-size:9px;line-height:1.2;letter-spacing:1.2px;color:#7A6A5D;${en}">THE ALCHEMIST'S NOTEBOOK</div>`,
    '</td></tr></table>',
    '</td>',
    '<td align="right" valign="middle">',
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">',
    // 印章严格对齐原型 .seal：td 上圆角无效，样式全部落在 inline-block 的 div 上
    `<tr><td width="46" valign="middle" style="width:46px;padding:0;"><div style="display:inline-block;box-sizing:border-box;width:46px;height:46px;border:1px solid #D9BEAF;border-radius:50%;background-color:#FBF8F1;background-color:rgba(185,138,118,.05);color:#9C6F5C;font-weight:500;font-size:15px;line-height:1.15;letter-spacing:.04em;transform:rotate(-8deg);padding-top:5px;text-align:center;${serif}">回<br>信</div></td></tr>`,
    '</table>',
    '</td></tr></table>',
    '</td></tr>',
    '<tr><td style="padding:24px 45px 0;">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;">',
    '<tr>',
    `<td style="${lineTop}font-size:0;line-height:0;">&nbsp;</td>`,
    `<td width="28" align="center" style="width:28px;font-size:12px;color:#C6A262;${en}">✦</td>`,
    `<td style="${lineTop}font-size:0;line-height:0;">&nbsp;</td>`,
    '</tr></table>',
    '</td></tr>',
    `<tr><td style="padding:28px 45px 0;">`,
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;">',
    '<tr>',
    '<td valign="top">',
    `<div style="margin:0 0 10px;font-size:10px;line-height:1;letter-spacing:2.6px;color:#B98A76;${en}">A NEW REPLY · 新的回音</div>`,
    `<div style="margin:0;font-size:36px;line-height:1.3;letter-spacing:2px;color:#4A3B32;${serif}">展信安，</div>`,
    `<div style="margin:10px 0 0;font-size:15px;line-height:1.85;letter-spacing:1px;color:#7A6A5D;${serif}">你在小窝留下的一段话，<br>有了新的回音。</div>`,
    '</td>',
    // 竖排边字并入标题行右侧单元格，避免独立 tr 撑出页眉与装饰线之间的空白
    '<td width="24" align="right" valign="top" style="width:24px;padding-left:8px;">',
    `<div style="font-size:11px;line-height:1.5;letter-spacing:0.1em;color:#9C8E80;color:rgba(122,106,93,.55);${serif}">纸<br>与<br>墨<br>的<br>炼<br>金<br>工<br>房</div>`,
    '</td>',
    '</tr></table>',
    '</td></tr>',
    '<tr><td style="padding:32px 45px 0;">',
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;${lineBottom}">`,
    '<tr>',
    `<td align="left" style="padding:0 6px 10px 0;font-size:10px;line-height:1.4;letter-spacing:1.8px;color:#9C6F5C;${en}">ORIGINAL NOTE / 你留下的话${parentDateText}</td>`,
    `<td align="right" style="padding:0 0 10px 0;font-size:11px;white-space:nowrap;color:#7A6A5D;${serif}">《${title}》</td>`,
    '</tr></table>',
    parentQuoteRows,
    '</td></tr>',
    '<tr><td style="padding:26px 45px 0;">',
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;${lineBottom}">`,
    '<tr>',
    `<td align="left" style="padding:0 6px 10px 0;font-size:10px;line-height:1.4;letter-spacing:1.8px;color:#9C6F5C;${en}">NEW REPLY / 新的回复</td>`,
    `<td align="right" style="padding:0 0 10px 0;font-size:11px;color:#7A6A5D;${font}">刚刚</td>`,
    '</tr></table>',
    // 独立 table 堆叠时 td 的 padding-bottom 不可靠，用占位行稳定补出标签到回复人的 10px
    '<div style="height:10px;line-height:10px;font-size:0;">&nbsp;</div>',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;">',
    '<tr>',
    `<td width="26" valign="middle" style="width:26px;padding:0;"><div style="display:inline-block;width:26px;height:26px;border:1px solid #C6A262;border-radius:50%;background-color:#F7F1E6;color:#9C6F5C;font-size:11px;line-height:26px;text-align:center;${serif}">${initial}</div></td>`,
    `<td valign="middle" style="padding-left:9px;font-size:13px;letter-spacing:1px;color:#4A3B32;${serif}">${name}</td>`,
    `<td align="right" valign="middle" style="font-size:10px;letter-spacing:1px;color:#7A6A5D;${en}">${escapeHtml(replyDate)}</td>`,
    '</tr></table>',
    `<div style="margin-top:10px;font-size:14px;line-height:1.9;letter-spacing:0.5px;color:#4A3B32;word-break:break-word;${serif}">${body}</div>`,
    '</td></tr>',
    `<tr><td align="center" style="padding:32px 45px 0;">${cta}</td></tr>`,
    '<tr><td style="padding:28px 45px 32px;">',
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;${lineTop}">`,
    '<tr>',
    '<td style="padding-top:14px;font-size:10px;line-height:1.7;color:#7A6A5D;">本邮件由「ZTGD の小窝」自动发出 · 请勿直接回复</td>',
    `<td align="right" style="padding-top:14px;font-size:10px;letter-spacing:1.2px;color:#7A6A5D;${en}">© 2026 ZTGD · INK &amp; PAPER</td>`,
    '</tr></table>',
    '</td></tr>',
    '</table>',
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
