import api from '../api.js';
import { escapeHtml } from '../dom.js';

function translationStyles() {
  if (document.getElementById('translationStyles')) return;
  const link = document.createElement('link');
  link.id = 'translationStyles';
  link.rel = 'stylesheet';
  link.href = '/assets/css/translation.css';
  document.head.appendChild(link);
}

function noticeHtml() {
  return '<p class="translation-notice" role="note">仅供学习交流，也请大家支持正版</p>';
}

function chaptersOf(book) {
  if (!book || typeof book !== 'object') return [];
  if (Array.isArray(book.chapters)) return book.chapters;
  if (Array.isArray(book.articles)) return book.articles;
  return [];
}

function bookCardHtml(book) {
  const id = escapeHtml(String((book && book.id) || ''));
  const title = String((book && book.title) || '');
  const translated = String((book && book.translatedTitle) || title);
  const author = String((book && book.author) || '');
  const coverUrl = String((book && book.coverUrl) || '');
  const image = coverUrl
    ? `<img src="${escapeHtml(coverUrl)}" alt="${escapeHtml(translated)}" loading="lazy" decoding="async" `
      + 'referrerpolicy="no-referrer" draggable="false" onerror="this.style.display=\'none\'">'
    : '';
  return `<a class="translation-book" href="/topics/translation/${id}" data-link `
    + `aria-label="查看《${escapeHtml(translated)}》目录">`
    + '<span class="translation-book__cover">'
    + `<span class="translation-book__fallback">${escapeHtml(translated)}</span>`
    + image
    + '</span>'
    + '<span class="translation-book__info">'
    + `<b class="translation-book__translated">${escapeHtml(translated)}</b>`
    + `<span class="translation-book__title"><i class="translation-book__tag">原名</i>${escapeHtml(title)}</span>`
    + `<span class="translation-book__author"><i class="translation-book__tag">作者</i>${escapeHtml(author)}</span>`
    + '</span>'
    + '</a>';
}

function bookHeadHtml(book) {
  const title = String((book && book.title) || '');
  const translated = String((book && book.translatedTitle) || title);
  const author = String((book && book.author) || '');
  const coverUrl = String((book && book.coverUrl) || '');
  const cover = coverUrl
    ? '<span class="translation-book-head__cover">'
      + `<img src="${escapeHtml(coverUrl)}" alt="${escapeHtml(translated)}" loading="lazy" decoding="async" `
      + 'referrerpolicy="no-referrer" draggable="false" onerror="this.style.display=\'none\'">'
      + '</span>'
    : '';
  return '<div class="translation-book-head">'
    + cover
    + '<div class="translation-book-head__body">'
    + `<h3 class="translation-book-head__translated">${escapeHtml(translated)}</h3>`
    + `<p class="translation-book-head__title"><span class="translation-book-head__tag">原名</span>${escapeHtml(title)}</p>`
    + `<p class="translation-book-head__author"><span class="translation-book-head__tag">作者</span>${escapeHtml(author)}</p>`
    + '</div>'
    + '</div>';
}

function chapterHtml(chapter, index) {
  const url = String((chapter && chapter.url) || '');
  const title = String((chapter && chapter.title) || '未命名');
  const no = String(index + 1).padStart(2, '0');
  return `<a class="translation-chapter" href="${escapeHtml(url)}" data-link title="${escapeHtml(title)}">`
    + `<span class="translation-chapter__no">${escapeHtml(no)}</span>`
    + `<span class="translation-chapter__title">${escapeHtml(title)}</span>`
    + '</a>';
}

function tocHtml(chapters) {
  if (!chapters.length) return '<p class="translation-empty">目录整理中</p>';
  return '<div class="translation-toc" id="translationToc">'
    + '<div class="translation-toc__viewport" id="translationTocViewport">'
    + '<div class="translation-toc__track" id="translationTocTrack">'
    + chapters.map(chapterHtml).join('')
    + '</div>'
    + '</div>'
    + '<nav class="translation-toc__pager" id="translationTocPager" aria-label="目录分页" hidden></nav>'
    + '</div>';
}

export default async function createTranslationTopics(context) {
  translationStyles();
  const bookId = String((context && context.params && context.params.id) || '');

  let books = [];
  let error = '';
  try {
    const data = await api.get('/api/translations');
    books = Array.isArray(data) ? data : [];
  } catch (err) {
    error = (err && err.message) || '翻译书籍加载失败';
  }

  const book = bookId
    ? books.find((item) => String((item && item.id) || '') === bookId) || null
    : null;
  const chapters = book ? chaptersOf(book) : [];

  let viewport = null;
  let track = null;
  let pager = null;
  let onPagerClick = null;
  let resizeObserver = null;
  let onResize = null;
  let rafId = 0;
  let alive = false;
  let page = 0;
  let perPage = 0;
  let totalPages = 1;

  function renderPage() {
    if (!track) return;
    totalPages = Math.max(1, Math.ceil(chapters.length / Math.max(1, perPage)));
    if (page < 0) page = 0;
    if (page > totalPages - 1) page = totalPages - 1;
    const start = page * perPage;
    const slice = chapters.slice(start, start + perPage);
    track.innerHTML = slice.map((chapter, offset) => chapterHtml(chapter, start + offset)).join('');
    if (!pager) return;
    if (totalPages > 1) {
      pager.hidden = false;
      pager.innerHTML = '<button type="button" data-page-action="prev"'
        + (page <= 0 ? ' disabled' : '') + '>上一页</button>'
        + `<span class="translation-toc__page">第 ${page + 1} / ${totalPages} 页</span>`
        + '<button type="button" data-page-action="next"'
        + (page >= totalPages - 1 ? ' disabled' : '') + '>下一页</button>';
    } else {
      pager.hidden = true;
      pager.innerHTML = '';
    }
  }

  function measure() {
    if (!viewport || !track || !chapters.length) return;
    const item = track.querySelector('.translation-chapter');
    if (!item) return;
    const viewportWidth = viewport.clientWidth;
    const itemWidth = item.getBoundingClientRect().width || item.offsetWidth || 72;
    const style = window.getComputedStyle(track);
    const parsedGap = parseFloat(style.columnGap || style.gap);
    const gap = Number.isFinite(parsedGap) ? parsedGap : 16;
    const nextPerPage = Math.max(1, Math.floor((viewportWidth + gap) / (itemWidth + gap)));
    const nextPages = Math.max(1, Math.ceil(chapters.length / nextPerPage));
    let nextPage = page;
    if (nextPage > nextPages - 1) nextPage = nextPages - 1;
    if (nextPage < 0) nextPage = 0;
    const changed = nextPerPage !== perPage || nextPage !== page;
    perPage = nextPerPage;
    page = nextPage;
    if (changed) renderPage();
  }

  function scheduleMeasure() {
    if (!alive || rafId) return;
    rafId = window.requestAnimationFrame(() => {
      rafId = 0;
      if (alive) measure();
    });
  }

  function detailShell(message) {
    return '<section class="translation-view">'
      + '<h2 class="page-title">TRANSLATION</h2>'
      + '<p class="page-sub">翻译 · 书籍与章节</p>'
      + '<a class="translation-back" href="/topics/translation" data-link>返回翻译专题</a>'
      + noticeHtml()
      + `<p class="translation-empty">${escapeHtml(message)}</p>`
      + '</section>';
  }

  return {
    render() {
      if (!bookId) {
        let body = '';
        if (error) body = `<p class="translation-empty">${escapeHtml(error)}</p>`;
        else if (!books.length) body = '<p class="translation-empty">还没有翻译书籍</p>';
        else body = '<div class="translation-shelf">' + books.map(bookCardHtml).join('') + '</div>';
        return '<section class="translation-view">'
          + '<h2 class="page-title">TRANSLATION</h2>'
          + '<p class="page-sub">翻译 · 书籍与章节</p>'
          + '<a class="translation-back" href="/topics" data-link>返回专题</a>'
          + noticeHtml()
          + body
          + '</section>';
      }
      if (error) return detailShell(error);
      if (!book) return detailShell('没有找到这本书');
      return '<section class="translation-view">'
        + '<h2 class="page-title">TRANSLATION</h2>'
        + '<p class="page-sub">翻译 · 书籍与章节</p>'
        + '<a class="translation-back" href="/topics/translation" data-link>返回翻译专题</a>'
        + noticeHtml()
        + bookHeadHtml(book)
        + tocHtml(chapters)
        + '</section>';
    },

    mount() {
      if (!book || !chapters.length) return;
      viewport = document.getElementById('translationTocViewport');
      track = document.getElementById('translationTocTrack');
      pager = document.getElementById('translationTocPager');
      if (!viewport || !track || !pager) return;
      alive = true;
      page = 0;
      perPage = 0;
      totalPages = 1;
      onPagerClick = (event) => {
        const target = event && event.target ? event.target : null;
        const button = target && typeof target.closest === 'function'
          ? target.closest('button[data-page-action]')
          : null;
        if (!button || !pager || !pager.contains(button) || button.disabled) return;
        const action = button.getAttribute('data-page-action');
        let next = page;
        if (action === 'prev') next = page - 1;
        else if (action === 'next') next = page + 1;
        if (next < 0 || next > totalPages - 1 || next === page) return;
        page = next;
        renderPage();
        const same = pager.querySelector(`button[data-page-action="${action}"]`);
        if (same && !same.disabled) same.focus({ preventScroll: true });
      };
      pager.addEventListener('click', onPagerClick);
      measure();
      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(scheduleMeasure);
        resizeObserver.observe(viewport);
      } else {
        onResize = scheduleMeasure;
        window.addEventListener('resize', onResize);
      }
    },

    destroy() {
      alive = false;
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
      if (onResize) {
        window.removeEventListener('resize', onResize);
        onResize = null;
      }
      if (pager && onPagerClick) pager.removeEventListener('click', onPagerClick);
      onPagerClick = null;
      viewport = null;
      track = null;
      pager = null;
    }
  };
}
