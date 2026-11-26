/* views/recent.js · 最近更新：复用 /api/site/config 的 recent（服务端按发布时间取前 5 篇）
 *
 * 为什么自己 fetch 而不读 store.recent：
 * main.js 首屏的 config 请求与 router.start() 并行发出，直接点「最近更新」时 store 可能还是空数组，
 * 只读 store 会误渲染「暂时没有最近更新的文章」。这里自己取一次，保证首屏直入和 SPA 跳转都拿到真实数据。
 */
import api from '../api.js';
import { escapeHtml } from '../dom.js';
import MotionKit from '../motion.js';

/* ===== PURE-START =====
 * 以下纯函数无 DOM 依赖，scripts/check-menu-cleanup.js 会抽取这段源码用 vm 执行做逻辑回归。
 * 沙箱只注入 escapeHtml；勿在此区块引用 import 之外的模块作用域变量。
 */
/** 链接归一化：站内路径可空，完整 http(s) 走新窗口；其他协议一律降级为 #，不给注入机会 */
function normalizeUrl(value) {
  const raw = value === null || value === undefined ? '' : String(value);
  if (!raw) return { href: '#', external: false };
  if (/^https?:\/\//i.test(raw)) return { href: raw, external: true };
  if (raw.charAt(0) === '/') return { href: raw, external: false };
  return { href: '#', external: false };
}

/** 单条最近更新：date/title/url 全部转义；站内链接交给 Router，外链新窗口打开 */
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

/** 列表 HTML：空数组或接口没给数组时降级为友好占位，不能白屏 */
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
      // 与 categories.js 一致：列表项统一入场动效，减少首屏突兀感
      disposeObserve = MotionKit.observeList(document.querySelectorAll('.recent-item'), { batch: 8, step: 70 });
    },
    destroy() {
      // observer 必须断开，否则快速切页时旧列表节点会被持有
      if (disposeObserve) disposeObserve();
      disposeObserve = null;
      list = [];
    }
  };
}
