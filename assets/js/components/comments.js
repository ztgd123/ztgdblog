/* components/comments.js · 评论列表与提交 */
import api from '../api.js';
import { escapeHtml, formatDotDate } from '../dom.js';

const GUEST_KEY = 'atblog_comment_guest';
const GUEST_FIELDS = ['authorName', 'authorEmail', 'authorUrl', 'authorAvatar'];

function readGuest() {
  const guest = { authorName: '', authorEmail: '', authorUrl: '', authorAvatar: '' };
  try {
    const parsed = JSON.parse(window.localStorage.getItem(GUEST_KEY) || 'null');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return guest;

    GUEST_FIELDS.forEach((key) => {
      guest[key] = typeof parsed[key] === 'string' ? parsed[key] : '';
    });
  } catch (err) {

  }
  return guest;
}

function saveGuest(guest) {
  try {
    const data = {};
    GUEST_FIELDS.forEach((key) => {
      data[key] = typeof guest[key] === 'string' ? guest[key] : '';
    });
    window.localStorage.setItem(GUEST_KEY, JSON.stringify(data));
  } catch (err) {

  }
}

function avatarHtml(comment) {
  const initial = escapeHtml(String(comment.authorName || '?').slice(0, 1).toUpperCase());
  const url = typeof comment.authorAvatar === 'string' ? comment.authorAvatar.trim() : '';
  if (!url) return `<div class="cmt-avatar">${initial}</div>`;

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

    + `<b>${name}</b><small>${escapeHtml(formatDotDate(comment.createdAt))}</small>`
    + `<p>${comment.content}</p>`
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

        saveGuest(payload);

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
