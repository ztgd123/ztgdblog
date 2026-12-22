import api from '../api.js';
import * as store from '../store.js';
import { escapeHtml, formatDotDate } from '../dom.js';
import MotionKit from '../motion.js';

const DEFAULT_INTRO = '这里存放一些不成体系的记录：工作、读书、路上，以及偶尔的胡思乱想。';

function toCount(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

function countHtml(label, value, unit) {
  const text = value === null ? '—' : String(value);
  return '<div class="dash-stat">'
    + `<span class="dash-stat__label">${escapeHtml(label)}</span>`
    + `<strong class="dash-stat__value">${escapeHtml(text)}</strong>`
    + `<span class="dash-stat__unit">${escapeHtml(unit)}</span>`
    + '</div>';
}

function recentItemHtml(post) {
  const item = post && typeof post === 'object' ? post : {};
  const title = String(item.title === null || item.title === undefined ? '未命名' : item.title);
  const date = formatDotDate(item.publishedAt);
  const views = toCount(item.viewCount);
  const comments = toCount(item.commentCount);
  const bits = [];
  if (views !== null) bits.push(`${views} 阅读`);
  if (comments !== null) bits.push(`${comments} 评论`);
  const href = escapeHtml(item.url || '/articles');
  return `<a class="dash-recent__item" href="${href}" data-link>`
    + `<time class="dash-recent__date">${escapeHtml(date)}</time>`
    + `<span class="dash-recent__title">${escapeHtml(title)}</span>`
    + (bits.length ? `<span class="dash-recent__meta">${escapeHtml(bits.join(' · '))}</span>` : '')
    + '</a>';
}

function yearHtml(row) {
  const item = row && typeof row === 'object' ? row : {};
  const year = Number(item.year);
  if (!Number.isInteger(year) || year < 1000) return '';
  const count = toCount(item.count);
  return `<a class="dash-archive__year" href="/archive" data-link>${escapeHtml(year)}`
    + (count === null ? '' : `<em>${escapeHtml(count)}</em>`)
    + '</a>';
}

function shortcutHtml(href, label, index) {
  return `<a class="dash-shortcut" href="${escapeHtml(href)}" data-link>`
    + `<span class="dash-shortcut__num">${escapeHtml(index)}</span>`
    + `<span class="dash-shortcut__label">${escapeHtml(label)}</span>`
    + '<span class="dash-shortcut__arrow">→</span>'
    + '</a>';
}

function loadConfig() {
  const cached = store.getState();
  if (cached && cached.site && Object.keys(cached.site).length > 0
      && Array.isArray(cached.categories) && Array.isArray(cached.tags)) {
    return Promise.resolve(cached);
  }
  return api.get('/api/site/config').catch(() => null);
}

function loadArticles() {
  return api.get('/api/articles', { page: 1, pageSize: 5 }).catch(() => null);
}

function loadNotes() {
  return api.get('/api/notes/stats').catch(() => null);
}

function loadArchive() {
  return api.get('/api/archive/years').catch(() => null);
}

export function loadHomeStats() {
  return [loadArticles(), loadNotes(), loadArchive()];
}

export default function createHome(initialStats) {
  const state = { destroyed: false };
  let cleanups = [];

  return {
    async render() {
      const [config, articleData, noteRows, yearRows] = await Promise.all([
        loadConfig(),
        ...(initialStats || loadHomeStats())
      ]);

      const site = (config && config.site) || {};
      const categories = config && Array.isArray(config.categories) ? config.categories : [];
      const tags = config && Array.isArray(config.tags) ? config.tags : [];
      const intro = site.introZh || DEFAULT_INTRO;

      const articleTotal = articleData ? toCount(articleData.total) : null;
      const notesTotal = Array.isArray(noteRows)
        ? noteRows.reduce((sum, row) => sum + (toCount(row && row.count) || 0), 0)
        : null;

      const recent = articleData && Array.isArray(articleData.list) ? articleData.list.slice(0, 5) : [];
      const recentHtml = recent.length
        ? recent.map(recentItemHtml).join('')
        : '<p class="dash-empty">暂时没有最近文章。</p>';

      const years = Array.isArray(yearRows) ? yearRows.map(yearHtml).filter(Boolean) : [];
      const yearsHtml = years.length
        ? years.join('')
        : '<span class="dash-empty">暂无归档</span>';

      return '<section class="home-view dash-view">'
        + '<div class="dash-hero">'
        + '<div class="hero-tag en-label">HALLO WORLD</div>'
        + '<h2 class="hero-title">不思議と出逢う、<br>夢を見た。</h2>'
        + `<p class="hero-sub">${escapeHtml(intro)}</p>`
        + '</div>'
        + '<div class="dash-stats">'
        + countHtml('ARTICLES', articleTotal, '篇')
        + countHtml('NOTES', notesTotal, '条')
        + countHtml('CATEGORIES', config ? categories.length : null, '个')
        + countHtml('TAGS', config ? tags.length : null, '个')
        + '</div>'
        + '<section class="dash-panel">'
        + '<div class="dash-panel__head">'
        + '<h3 class="dash-panel__title">RECENT</h3>'
        + '<span class="dash-panel__hint">最近文章</span>'
        + '</div>'
        + `<div class="dash-recent__list" id="dashRecent">${recentHtml}</div>`
        + '</section>'
        + '<section class="dash-panel">'
        + '<div class="dash-panel__head">'
        + '<h3 class="dash-panel__title">ARCHIVE</h3>'
        + '<a class="dash-panel__link" href="/archive" data-link>全部归档 →</a>'
        + '</div>'
        + `<div class="dash-archive__list">${yearsHtml}</div>`
        + '</section>'
        + '<section class="dash-panel">'
        + '<div class="dash-panel__head">'
        + '<h3 class="dash-panel__title">SHORTCUTS</h3>'
        + '<span class="dash-panel__hint">快捷入口</span>'
        + '</div>'
        + '<nav class="dash-shortcuts" aria-label="快捷入口">'
        + shortcutHtml('/articles', '文章', '01')
        + shortcutHtml('/notes', '说说', '02')
        + shortcutHtml('/archive', '归档', '03')
        + shortcutHtml('/about', '关于', '04')
        + '</nav>'
        + '</section>'
        + '</section>';
    },
    mount() {
      const host = document.getElementById('dashRecent');
      if (!host || state.destroyed) return;
      const stop = MotionKit.observeList(host.querySelectorAll('.dash-recent__item'), { batch: 5, step: 70 });
      if (typeof stop === 'function') cleanups.push(stop);
    },
    destroy() {
      state.destroyed = true;
      cleanups.forEach((fn) => fn());
      cleanups = [];
    }
  };
}
