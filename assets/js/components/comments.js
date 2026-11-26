/* components/comments.js · 评论列表（仅 approved）+ 提交（pending，不自见） */
import api from '../api.js';
import { escapeHtml, formatDotDate } from '../dom.js';

/** 访客身份的本地缓存键；刻意不缓存评论正文，避免下次带着旧内容误提交 */
const GUEST_KEY = 'atblog_comment_guest';
const GUEST_FIELDS = ['authorName', 'authorEmail', 'authorUrl', 'authorAvatar'];

/**
 * 读取上次填过的身份信息。
 * localStorage 在隐私模式/配额满时会抛异常，脏 JSON 也会让 parse 抛异常——
 * 统一按「没有缓存」处理，绝不能让缓存逻辑挡住评论表单。
 */
function readGuest() {
  const guest = { authorName: '', authorEmail: '', authorUrl: '', authorAvatar: '' };
  try {
    const parsed = JSON.parse(window.localStorage.getItem(GUEST_KEY) || 'null');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return guest;
    // 手工改过 localStorage 时值可能不是字符串，脏数据一律当空
    GUEST_FIELDS.forEach((key) => {
      guest[key] = typeof parsed[key] === 'string' ? parsed[key] : '';
    });
  } catch (err) {
    // 静默降级：读不到就让用户现填
  }
  return guest;
}

/** 保存 4 个身份字段；用户故意清空的空值也要写回去，否则刷新后又冒出旧值 */
function saveGuest(guest) {
  try {
    const data = {};
    GUEST_FIELDS.forEach((key) => {
      data[key] = typeof guest[key] === 'string' ? guest[key] : '';
    });
    window.localStorage.setItem(GUEST_KEY, JSON.stringify(data));
  } catch (err) {
    // 存不进去只是下次要重填，评论已经提交成功，不能在这里报错
  }
}

function avatarHtml(comment) {
  const initial = escapeHtml(String(comment.authorName || '?').slice(0, 1).toUpperCase());
  const url = typeof comment.authorAvatar === 'string' ? comment.authorAvatar.trim() : '';
  if (!url) return `<div class="cmt-avatar">${initial}</div>`;
  // 图片加载失败就隐藏 img、露出首字母。onerror 里不拼接任何动态字符串：
  // src 已过 escapeHtml，initial 也是转义后的静态文本，堵住 attribute 注入。
  return '<div class="cmt-avatar">'
    + `<img class="cmt-avatar__img" src="${escapeHtml(url)}" alt="${initial}" loading="lazy" `
    + 'onerror="this.style.display=\'none\';this.nextElementSibling.hidden=false">'
    + `<span class="cmt-avatar__initial" hidden>${initial}</span>`
    + '</div>';
}

function itemHtml(comment) {
  const name = comment.authorUrl
    ? `<a href="${escapeHtml(comment.authorUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(comment.authorName)}</a>`
    : escapeHtml(comment.authorName);
  return '<div class="comment">'
    + avatarHtml(comment)
    + '<div class="cmt-body">'
    // 评论时间按北京时间显示；formatter 内部已做 UTC 截断降级，不会因为缺脚本抛错
    + `<b>${name}</b><small>${escapeHtml(formatDotDate(comment.createdAt))}</small>`
    + `<p>${comment.content}</p>` // content 已由服务端 sanitize-html 白名单清洗
    + '</div></div>';
}

export function mount(options) {
  const opts = options || {};
  const host = opts.host;
  if (!host) return { destroy() {} };
  const base = { targetType: opts.targetType, targetId: opts.targetId };
  let destroyed = false;
  let cleanups = [];

  host.innerHTML = '<h4 class="comments-title">COMMENTS</h4>'
    + '<div class="comment-list" id="commentList"><p class="muted">评论载入中…</p></div>'
    + '<form class="comment-form" id="commentForm">'
    + '<div class="comment-fields">'
    + '<input name="authorName" placeholder="昵称 *" maxlength="64" required>'
    + '<input name="authorEmail" type="email" placeholder="邮箱（不公开）" maxlength="128">'
    + '<input name="authorUrl" placeholder="网站（选填）" maxlength="255">'
    + '<input class="cmt-field-avatar" name="authorAvatar" placeholder="头像地址（选填，http/https）" maxlength="500">'
    + '</div>'
    + '<textarea name="content" rows="4" placeholder="留下你的想法…" maxlength="2000" required></textarea>'
    + '<div class="comment-actions"><button class="btn-primary" type="submit">提交评论</button>'
    + '<span class="comment-tip" id="commentTip"></span></div>'
    + '</form>';

  const listNode = host.querySelector('#commentList');
  const form = host.querySelector('#commentForm');
  const tip = host.querySelector('#commentTip');

  // 回填上次填过的身份信息；正文永远不回填
  const guest = readGuest();
  GUEST_FIELDS.forEach((key) => {
    if (form.elements[key]) form.elements[key].value = guest[key];
  });

  async function load() {
    try {
      const data = await api.get('/api/comments', Object.assign({}, base, { page: 1 }));
      if (destroyed) return;
      host.querySelector('.comments-title').textContent = `COMMENTS (${data.total})`;
      listNode.innerHTML = data.list.length
        ? data.list.map(itemHtml).join('')
        : '<p class="muted">还没有评论，来留下第一条吧。</p>';
    } catch (err) {
      if (!destroyed) listNode.innerHTML = `<p class="muted">${escapeHtml(err.message)}</p>`;
    }
  }

  const onSubmit = (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const payload = {
      targetType: base.targetType,
      targetId: base.targetId,
      authorName: String(data.get('authorName') || '').trim(),
      authorEmail: String(data.get('authorEmail') || '').trim(),
      authorUrl: String(data.get('authorUrl') || '').trim(),
      authorAvatar: String(data.get('authorAvatar') || '').trim(),
      content: String(data.get('content') || '').trim()
    };
    tip.textContent = '提交中…';
    api.post('/api/comments', payload)
      .then(() => {
        if (destroyed) return;
        // 审核前绝不加进列表：前台不自见是 R14 的硬要求
        saveGuest(payload);
        // 只清正文：form.reset() 会连身份字段一起清空，刷新后访客还得重填；
        // 正文不进缓存，也就不会在下次打开时带着旧评论误提交。
        form.elements.content.value = '';
        tip.textContent = '已提交，审核通过后显示。';
      })
      .catch((err) => {
        if (!destroyed) tip.textContent = err.message;
      });
  };

  form.addEventListener('submit', onSubmit);
  cleanups.push(() => form.removeEventListener('submit', onSubmit));
  load();

  return {
    destroy() {
      destroyed = true;
      cleanups.forEach((fn) => fn());
      cleanups = [];
    },
    reload: load
  };
}

export default { mount };
