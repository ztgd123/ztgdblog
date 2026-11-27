/* views/categories.js · 分类列表 */
import api from '../api.js';
import { escapeHtml } from '../dom.js';
import MotionKit from '../motion.js';

/* ===== PURE-START =====
 * 以下纯函数无 DOM 依赖，scripts/check-category-page.js 会抽取这段源码用 vm 执行做逻辑回归。
 * 勿在此区块引用 import 之外的模块作用域变量（沙箱只注入 escapeHtml）。
 */

function toCount(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function categoryHref(slug) {
  const raw = slug === null || slug === undefined ? '' : String(slug);
  return `/category/${encodeURIComponent(raw)}`;
}

function categoryCard(item) {
  const entry = item && typeof item === 'object' ? item : {};
  const name = entry.name === null || entry.name === undefined ? '' : String(entry.name);
  const slug = entry.slug === null || entry.slug === undefined ? '' : String(entry.slug);
  const count = toCount(entry.count);

  const href = escapeHtml(categoryHref(slug));
  return '<a class="category-card" href="' + href + '" data-link>'
    + '<span class="category-card-name">' + escapeHtml(name) + '</span>'
    + '<span class="category-card-count">' + escapeHtml(count) + ' 篇</span>'
    + '</a>';
}

function cardsHtml(list) {
  if (!Array.isArray(list) || list.length === 0) {
    return '<p class="muted">还没有分类，先去写篇文章吧。</p>';
  }
  return list.map(categoryCard).join('');
}
/* ===== PURE-END ===== */

export default function createCategories() {
  let list = [];

  return {
    async render() {
      const config = await api.get('/api/site/config');
      list = config && Array.isArray(config.categories) ? config.categories : [];
      return '<section class="categories-view">'
        + '<h2 class="page-title">CATEGORY</h2>'
        + `<p class="page-sub">按主题翻看 · 共 ${escapeHtml(list.length)} 个分类</p>`
        + `<div class="category-grid">${cardsHtml(list)}</div>`
        + '</section>';
    },
    mount() {

      MotionKit.observeList(document.querySelectorAll('.category-card'), { batch: 8, step: 70 });
    },
    destroy() {

      list = [];
    }
  };
}
