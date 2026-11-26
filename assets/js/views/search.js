/* views/search.js · 搜索结果页：搜索框 + 命中数 + 关键词高亮（不破坏衬线观感） */
import api from '../api.js';
import { escapeHtml, formatDotDate } from '../dom.js';
import MotionKit from '../motion.js';
import router from '../router.js';

/** 先转义再按字面量插入 <mark>，避免关键词里的 < > & 或正则元字符造成 XSS/异常 */
function highlight(text, keyword) {
  const safe = escapeHtml(text || '');
  if (!keyword) return safe;
  const safeKey = escapeHtml(keyword);
  if (!safeKey) return safe;
  return safe.split(safeKey).join(`<mark>${safeKey}</mark>`);
}

/** 拆成单字，交给 CSS 的 --index 做逐字上浮；标签文案沿用页面原有的“检索” */
function waveLabel(text) {
  return [...text].map((char, index) => `<span class="label-char" style="--index:${index}">${escapeHtml(char)}</span>`).join('');
}

function articleCard(post, keyword) {
  return `<article class="post">`
    + `<div class="post-date">${escapeHtml(formatDotDate(post.publishedAt))}</div>`
    + `<h3><a href="${escapeHtml(post.url)}" data-link>${highlight(post.title, keyword)}</a></h3>`
    + `<p>${highlight(post.summary || '', keyword)}</p>`
    + '<div class="meta">'
    + (post.category ? `<span class="chip">${escapeHtml(post.category.name)}</span>` : '')
    + `<span>${post.wordCount} 字</span><span>${post.readingMinutes} 分钟</span>`
    + '</div></article>';
}

export default function createSearch(context) {
  const query = (context && context.query) || {};
  const keyword = String(query.q || '').trim();
  let data = null;

  return {
    async render() {
      if (keyword) {
        data = await api.get('/api/search', { q: keyword });
      } else {
        data = { keyword: '', hitCount: 0, articles: [], notes: [], tags: [] };
      }
      const articles = (data.articles || []).map((post) => articleCard(post, keyword)).join('');
      const notes = (data.notes || []).map((note) => (
        `<article class="post note-result"><div class="post-date">${escapeHtml(formatDotDate(note.publishedAt))}</div>`
        + `<h3><a href="${escapeHtml(note.url)}" data-link>${highlight(note.label || '说说', keyword)}</a></h3>`
        + `<p>${highlight(note.excerpt || '', keyword)}</p></article>`
      )).join('');
      const tags = (data.tags || []).map((tag) => (
        `<a class="chip" href="/tag/${encodeURIComponent(tag.slug)}" data-link># ${highlight(tag.name, keyword)}</a>`
      )).join('');

      return '<section class="search-view">'
        + '<h2 class="page-title">SEARCH</h2>'
        + '<p class="page-sub">从工房里试着翻出点什么</p>'
        + '<form class="searchbox wave-group" id="pageSearchForm">'
        + `<input class="input" type="search" name="q" id="pageSearchInput" value="${escapeHtml(keyword)}" placeholder="输入关键词…" autocomplete="off">`
        + `<label class="label" for="pageSearchInput">${waveLabel('检索')}</label>`
        + '<span class="bar" aria-hidden="true"></span>'
        + '</form>'
        + `<p class="search-count en-label">${data.hitCount} RESULTS FOR “${escapeHtml(keyword || '')}”</p>`
        + (tags ? `<div class="search-tags">${tags}</div>` : '')
        + `<div class="post-list" id="searchArticles">${articles || ''}</div>`
        + `<div class="post-list" id="searchNotes">${notes || ''}</div>`
        + (data.hitCount === 0 && keyword ? '<p class="muted">没有找到相关内容。</p>' : '')
        + '</section>';
    },
    mount() {
      const form = document.getElementById('pageSearchForm');
      if (form) {
        const onSubmit = (event) => {
          event.preventDefault();
          const value = String(document.getElementById('pageSearchInput').value || '').trim();
          router.navigate(`/search${value ? `?q=${encodeURIComponent(value)}` : ''}`);
        };
        form.addEventListener('submit', onSubmit);
        this._cleanup = () => form.removeEventListener('submit', onSubmit);
      }
      MotionKit.observeList(document.querySelectorAll('#searchArticles .post, #searchNotes .post'), { batch: 8, step: 70 });
    },
    destroy() {
      if (this._cleanup) this._cleanup();
    }
  };
}
