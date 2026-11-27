/* views/recent.js · 最近更新 */
import api from '../api.js';
import { escapeHtml } from '../dom.js';
import MotionKit from '../motion.js';

/* ===== PURE-START =====
 * 以下纯函数无 DOM 依赖，scripts/check-menu-cleanup.js 会抽取这段源码用 vm 执行做逻辑回归。
 * 沙箱只注入 escapeHtml；勿在此区块引用 import 之外的模块作用域变量。
 */

function normalizeUrl(value) {
  const raw = value === null || value === undefined ? '' : String(value);
  if (!raw) return { href: '#', external: false };
  if (/^https?:\/\//i.test(raw)) return { href: raw, external: true };
  if (raw.charAt(0) === '/') return { href: raw, external: false };
  return { href: '#', external: false };
}

function recentItem(entry) {
  const item = entry && typeof entry === 'object' ? entry : {};
  const date = item.date === null || item.date === undefined ? '' : String(item.date);
  const title = item.title === null || item.title === undefined ? '' : String(item.title);
  const urlInfo = normalizeUrl(item.url);
  const attrs = urlInfo.external ? 'target="_blank" rel="noopener noreferrer"' : 'data-link';
  return '<a class="recent-item" href="' + escapeHtml(urlInfo.href) + '" ' + attrs + '>'
    + '<span class="recent-item-date">' + escapeHtml(date) + '</span>'
    + '<span class="recent-item-title">' + escapeHtml(title || '（无标题）') + '</span>'
    + '</a>';
}

function recentListHtml(list) {
  if (!Array.isArray(list) || list.length === 0) {
    return '<p class="muted">暂时没有最近更新的文章。</p>';
  }
  return list.map(recentItem).join('');
}
/* ===== PURE-END ===== */

export default function createRecent() {
  let list = [];
  let disposeObserve = null;

  return {
    async render() {
      const config = await api.get('/api/site/config');
      list = config && Array.isArray(config.recent) ? config.recent : [];
      return '<section class="recent-view">'
        + '<h2 class="page-title">RECENT</h2>'
        + '<p class="page-sub">最近更新 · 刚刚写完的几篇</p>'
        + `<div class="recent-list">${recentListHtml(list)}</div>`
        + '</section>';
    },
    mount() {

      disposeObserve = MotionKit.observeList(document.querySelectorAll('.recent-item'), { batch: 8, step: 70 });
    },
    destroy() {

      if (disposeObserve) disposeObserve();
      disposeObserve = null;
      list = [];
    }
  };
}
