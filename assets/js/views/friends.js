
import api from '../api.js';
import { escapeHtml } from '../dom.js';
import MotionKit from '../motion.js';

const SUMMARY_LIMIT = 100;
const EMPTY_TEXT = '朋友们还没有新文章，稍后再来看看吧';

function logoHtml(post) {
  const name = String(post.sourceName || '朋友的博客');
  if (post.sourceLogoUrl) {
    return `<span class="friends-item__logo is-image"><img src="${escapeHtml(post.sourceLogoUrl)}" `
      + `alt="${escapeHtml(name)}" loading="lazy"></span>`;
  }
  const text = String(post.sourceLogoText || Array.from(name)[0] || '?');
  return `<span class="friends-item__logo" aria-label="${escapeHtml(name)}">${escapeHtml(text)}</span>`;
}

function summaryHtml(summary) {
  const chars = Array.from(String(summary || ''));
  if (!chars.length) return '';
  const shown = chars.slice(0, SUMMARY_LIMIT).join('');
  return `<p class="friends-item__summary">${escapeHtml(shown)}${chars.length > SUMMARY_LIMIT ? '…' : ''}</p>`;
}

function timeHtml(value) {
  const lib = typeof window !== 'undefined' ? window.BeijingTime : null;
  const formatted = lib && typeof lib.formatDate === 'function' ? lib.formatDate(value) : '';
  return formatted ? `<time class="friends-item__time" datetime="${escapeHtml(value)}">${escapeHtml(formatted)}</time>` : '';
}

function itemHtml(post) {
  return '<article class="friends-item">'
    + logoHtml(post)
    + '<div class="friends-item__body">'
    + `<h3 class="friends-item__title"><a href="${escapeHtml(post.url)}" target="_blank" `
    + `rel="noopener noreferrer">${escapeHtml(post.title)}</a></h3>`
    + summaryHtml(post.summary)
    + '<div class="friends-item__meta">'
    + `<span class="friends-item__source">${escapeHtml(post.sourceName || '')}</span>`
    + timeHtml(post.publishedAt)
    + '</div>'
    + '</div>'
    + '</article>';
}

function friendsHtml(list) {
  const body = list.length
    ? `<div class="friends-list">${list.map(itemHtml).join('')}</div>`
    : `<p class="friends-empty">${EMPTY_TEXT}</p>`;
  return '<section class="friends-view">'
    + '<h2 class="page-title">MOMENTS</h2>'
    + '<p class="page-sub">朋友圈</p>'
    + body
    + '</section>';
}

export default function createFriends() {
  let list = [];
  let disposeObserve = null;

  return {
    async render() {
      try {
        const data = await api.get('/api/friends/posts');
        list = data && Array.isArray(data.list) ? data.list : [];
      } catch (err) {
        list = [];
      }
      return friendsHtml(list);
    },
    mount() {
      disposeObserve = MotionKit.observeList(document.querySelectorAll('.friends-item'), { batch: 6, step: 60 });
    },
    destroy() {
      if (disposeObserve) disposeObserve();
      disposeObserve = null;
      list = [];
    }
  };
}
