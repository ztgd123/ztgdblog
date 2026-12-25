
import api from '../api.js';
import { pagerHtml } from '../pagination.js';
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






function buildTree(list) {
  const nodes = (Array.isArray(list) ? list : []).map((item) => Object.assign({}, item, { children: [] }));
  const byId = new Map();
  nodes.forEach((node) => { byId.set(node.id, node); });

  const roots = [];
  nodes.forEach((node) => {
    const parentId = Number(node.parentId) || 0;
    const parent = parentId ? byId.get(parentId) : null;
    if (parent && parent !== node) parent.children.push(node);
    else roots.push(node);
  });
  return roots;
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


function itemHtml(comment, depth) {
  const level = Math.min(Math.max(Number(depth) || 0, 0), 4);
  const children = (comment.children || []).map((child) => itemHtml(child, level + 1)).join('');
  const name = comment.authorUrl
    ? `<a href="${escapeHtml(comment.authorUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(comment.authorName)}</a>`
    : escapeHtml(comment.authorName);
  const item = '<div class="comment' + (level > 0 ? ' comment--child' : '') + `" data-depth="${level}">`
    + avatarHtml(comment)
    + '<div class="cmt-body">'
    + `<b>${name}</b><small>${escapeHtml(formatDotDate(comment.createdAt))}</small>`
    + `<p>${comment.content}</p>`
    + `<button type="button" class="cmt-reply" data-reply-id="${escapeHtml(comment.id)}" `
    + `data-reply-name="${escapeHtml(comment.authorName)}">回复</button>`
    + '</div></div>';
  return item + (children ? `<div class="comment-children">${children}</div>` : '');
}

export function mount(options) {
  const opts = options || {};
  const host = opts.host;
  if (!host) return { destroy() {} };
  const base = { targetType: opts.targetType, targetId: opts.targetId };
  let destroyed = false;
  let cleanups = [];
  let replyTo = null;

  host.innerHTML = '<h4 class="comments-title">COMMENTS</h4>'
    + '<div class="comment-list" id="commentList"><p class="muted">评论载入中…</p></div>'
    + '<div id="commentPager"></div>'
    + '<form class="comment-form" id="commentForm">'
    + '<div class="comment-replying" id="commentReplying" hidden></div>'
    + '<div class="comment-fields">'
    + '<input name="authorName" placeholder="昵称 *" maxlength="64" required>'
    
    + '<input name="authorEmail" type="text" placeholder="邮箱（选填，不公开，用于接收回复）" maxlength="128">'
    + '<input name="authorUrl" placeholder="网站（选填）" maxlength="255">'
    + '<input class="cmt-field-avatar" name="authorAvatar" placeholder="头像地址（选填，http/https）" maxlength="500">'
    + '</div>'
    + '<textarea name="content" rows="4" placeholder="留下你的想法…" maxlength="2000" required></textarea>'
    + '<div class="comment-actions"><button class="btn-primary" type="submit">提交评论</button>'
    + '<span class="comment-tip" id="commentTip"></span></div>'
    + '</form>';

  const listNode = host.querySelector('#commentList');
  const pagerNode = host.querySelector('#commentPager');
  const form = host.querySelector('#commentForm');
  const tip = host.querySelector('#commentTip');
  const banner = host.querySelector('#commentReplying');
  let currentPage = 1;
  let pageCount = 1;
  let loading = false;

  const guest = readGuest();
  GUEST_FIELDS.forEach((key) => {
    if (form.elements[key]) form.elements[key].value = guest[key];
  });

  function updateReplyBanner() {
    if (!replyTo) {
      banner.hidden = true;
      banner.innerHTML = '';
      return;
    }
    banner.hidden = false;
    banner.innerHTML = `正在回复 <b>${escapeHtml(replyTo.name)}</b> `
      + '<button type="button" class="cmt-reply-cancel" id="cancelReply">取消回复</button>';
  }

  
  function onListClick(event) {
    const target = event.target;
    const button = target && target.closest ? target.closest('.cmt-reply') : null;
    if (!button || !listNode.contains(button)) return;
    replyTo = {
      id: Number(button.getAttribute('data-reply-id')) || 0,
      name: button.getAttribute('data-reply-name') || ''
    };
    if (!replyTo.id) return;
    updateReplyBanner();
    if (form.elements.content) form.elements.content.focus();
  }

  function onBannerClick(event) {
    const target = event.target;
    if (!target || !target.classList || !target.classList.contains('cmt-reply-cancel')) return;
    replyTo = null;
    updateReplyBanner();
  }

  async function load(page) {
    const requestedPage = Math.max(1, Number(page) || 1);
    loading = true;
    pagerNode.setAttribute('aria-busy', 'true');
    try {
      const data = await api.get('/api/comments', Object.assign({}, base, { page: requestedPage }));
      if (destroyed) return;
      currentPage = Number(data.page) || requestedPage;
      pageCount = Number(data.pages) || 1;
      host.querySelector('.comments-title').textContent = `COMMENTS (${data.total})`;
      const roots = buildTree(data.list);
      listNode.innerHTML = roots.length
        ? roots.map((node) => itemHtml(node, 0)).join('')
        : '<p class="muted">还没有评论，来留下第一条吧。</p>';
      pagerNode.innerHTML = pagerHtml({ page: currentPage, pages: pageCount });
    } catch (err) {
      if (!destroyed) listNode.innerHTML = `<p class="muted">${escapeHtml(err.message)}</p>`;
    } finally {
      loading = false;
      pagerNode.removeAttribute('aria-busy');
    }
  }

  function onPagerClick(event) {
    const button = event.target && event.target.closest ? event.target.closest('[data-page]') : null;
    if (!button || !pagerNode.contains(button) || loading) return;
    const page = Number(button.getAttribute('data-page')) || 1;
    if (page === currentPage) return;
    load(page);
  }

  const onSubmit = (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const payload = {
      targetType: base.targetType,
      targetId: base.targetId,
      parentId: replyTo ? replyTo.id : null,
      authorName: String(data.get('authorName') || '').trim(),
      authorEmail: String(data.get('authorEmail') || '').trim(),
      authorUrl: String(data.get('authorUrl') || '').trim(),
      authorAvatar: String(data.get('authorAvatar') || '').trim(),
      content: String(data.get('content') || '').trim()
    };
    tip.textContent = '提交中…';
    const submitButton = form.querySelector('button[type="submit"]');
    if (submitButton) submitButton.disabled = true;

    api.post('/api/comments', payload)
      .then((result) => {
        if (destroyed) return null;
        saveGuest(payload);
        form.elements.content.value = '';
        replyTo = null;
        updateReplyBanner();
        
        const approved = Boolean(result && result.status === 'approved');
        if (approved && payload.parentId) {
          tip.textContent = '回复已发布。';
        } else if (approved) {
          tip.textContent = '评论已发布。';
        } else {
          tip.textContent = '已提交，审核通过后显示。';
        }
        return load(currentPage);
      })
      .catch((err) => {
        if (!destroyed) tip.textContent = err.message;
      })
      .then(() => {
        if (submitButton) submitButton.disabled = false;
      });
  };

  listNode.addEventListener('click', onListClick);
  pagerNode.addEventListener('click', onPagerClick);
  banner.addEventListener('click', onBannerClick);
  form.addEventListener('submit', onSubmit);
  cleanups.push(() => listNode.removeEventListener('click', onListClick));
  cleanups.push(() => pagerNode.removeEventListener('click', onPagerClick));
  cleanups.push(() => banner.removeEventListener('click', onBannerClick));
  cleanups.push(() => form.removeEventListener('submit', onSubmit));
  load(1);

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
