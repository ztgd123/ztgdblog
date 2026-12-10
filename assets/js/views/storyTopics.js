import api from '../api.js';
import MotionKit from '../motion.js';
import { escapeHtml, formatDotDate } from '../dom.js';

function articleCountOf(book) {
  const explicit = Number((book && (book.articleCount || book.count)) || 0);
  if (Number.isFinite(explicit) && explicit > 0) return explicit;
  return Array.isArray(book && book.articles) ? book.articles.length : 0;
}

function recentItemHtml(article) {
  const item = article && typeof article === 'object' ? article : {};
  const href = escapeHtml(item.url || '');
  if (!href) return '';
  const title = String(item.title === null || item.title === undefined ? '未命名' : item.title);
  const date = formatDotDate(item.publishedAt);
  return `<a class="dash-recent__item" href="${href}" data-link>`
    + `<time class="dash-recent__date">${escapeHtml(date)}</time>`
    + `<span class="dash-recent__title">${escapeHtml(title)}</span>`
    + '<span class="dash-recent__meta"></span>'
    + '</a>';
}

function chaptersHtml(book) {
  const articles = book && Array.isArray(book.articles) ? book.articles : [];
  return articles.map(recentItemHtml).filter(Boolean).join('');
}

function optionsHtml(books) {
  return books.map((book) => {
    const id = escapeHtml(String((book && book.id) || 0));
    const label = `${String((book && book.name) || '')}（${articleCountOf(book)} 章）`;
    return `<option value="${id}">${escapeHtml(label)}</option>`;
  }).join('');
}

function emptyHtml(message) {
  return `<p class="story-empty">${escapeHtml(message)}</p>`;
}

export default async function createStoryTopics() {
  let books = [];
  let failed = false;
  try {
    const data = await api.get('/api/stories');
    books = Array.isArray(data) ? data : [];
  } catch (err) {
    failed = true;
  }

  let select = null;
  let listHost = null;
  let onChange = null;
  let disposeObserve = null;
  let activeIndex = 0;

  function observeItems() {
    if (disposeObserve) disposeObserve();
    disposeObserve = null;
    if (!listHost || typeof listHost.querySelectorAll !== 'function') return;
    const items = listHost.querySelectorAll('.dash-recent__item');
    if (items && items.length) {
      disposeObserve = MotionKit.observeList(items, { batch: 5, step: 70 });
    }
  }

  function drawChapters() {
    if (!listHost) return;
    listHost.innerHTML = chaptersHtml(books[activeIndex]);
    observeItems();
  }

  return {
    render() {
      const notice = failed
        ? emptyHtml('故事加载失败，请稍后再试')
        : (books.length ? '' : emptyHtml('还没有故事'));
      const picker = books.length
        ? '<div class="story-picker">'
          + '<label class="story-picker__label" for="storyBookSelect">选择书籍</label>'
          + `<select id="storyBookSelect">${optionsHtml(books)}</select>`
          + '</div>'
        : '';
      return '<section class="story-view">'
        + '<h2 class="page-title">STORY</h2>'
        + '<p class="page-sub">我写的小说 · 按书籍分卷</p>'
        + '<a class="story-back" href="/topics" data-link>返回专题</a>'
        + notice
        + picker
        + '<div class="dash-recent__list" id="storyChapterList">'
        + (books.length ? chaptersHtml(books[0]) : '')
        + '</div>'
        + '</section>';
    },

    mount() {
      if (!books.length) return;
      select = document.getElementById('storyBookSelect');
      listHost = document.getElementById('storyChapterList');
      if (!select || !listHost) return;
      activeIndex = 0;
      onChange = () => {
        const index = books.findIndex((book) => (
          String((book && book.id) || 0) === String(select.value)
        ));
        if (index < 0 || index === activeIndex) return;
        activeIndex = index;
        drawChapters();
      };
      select.addEventListener('change', onChange);
      observeItems();
    },

    destroy() {
      if (select && onChange) select.removeEventListener('change', onChange);
      onChange = null;
      if (disposeObserve) disposeObserve();
      disposeObserve = null;
      select = null;
      listHost = null;
    }
  };
}
