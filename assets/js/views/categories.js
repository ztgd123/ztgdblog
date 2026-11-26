/* views/categories.js · 分类列表页：列出全部分类，点卡片进入 /category/<slug> 看该分类文章
 *
 * 为什么自己 fetch 而不读 store.categories：
 * main.js 首屏的 config 请求与 router.start() 并行发出，直接点 CATEGORY 时 store 里
 * 的 categories 可能还是空数组，只读 store 会误渲染「还没有分类」。
 * 这里自己取一次（与 articles.js 的取法一致），保证首屏直入和 SPA 跳转都拿到真实数据。
 */
import api from '../api.js';
import { escapeHtml } from '../dom.js';
import MotionKit from '../motion.js';

/* ===== PURE-START =====
 * 以下纯函数无 DOM 依赖，scripts/check-category-page.js 会抽取这段源码用 vm 执行做逻辑回归。
 * 勿在此区块引用 import 之外的模块作用域变量（沙箱只注入 escapeHtml）。
 */
/** count 兜底：后端给的是 published 文章数，异常值一律按 0 展示，避免 NaN/undefined 漏进页面 */
function toCount(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** 分类详情 URL：slug 可能含中文/空格，必须先编码成合法 URL 再拼进 href */
function categoryHref(slug) {
  const raw = slug === null || slug === undefined ? '' : String(slug);
  return `/category/${encodeURIComponent(raw)}`;
}

/** 单个分类卡片：name/slug/count 全部转义；data-link 交给 Router 拦截，不整页跳转 */
function categoryCard(item) {
  const entry = item && typeof item === 'object' ? item : {};
  const name = entry.name === null || entry.name === undefined ? '' : String(entry.name);
  const slug = entry.slug === null || entry.slug === undefined ? '' : String(entry.slug);
  const count = toCount(entry.count);
  // 先编码 slug 再整体 escapeHtml；顺序反了会把 & 变成 &amp; 后被二次编码，链接失效
  const href = escapeHtml(categoryHref(slug));
  return '<a class="category-card" href="' + href + '" data-link>'
    + '<span class="category-card-name">' + escapeHtml(name) + '</span>'
    + '<span class="category-card-count">' + escapeHtml(count) + ' 篇</span>'
    + '</a>';
}

/** 列表 HTML：空分类或接口没给数组时降级为友好占位，不能白屏 */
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
      // 与 links.js 一致：列表项统一入场动效，减少首屏突兀感
      MotionKit.observeList(document.querySelectorAll('.category-card'), { batch: 8, step: 70 });
    },
    destroy() {
      // 本视图无常驻监听/observer，只释放数据引用，避免旧列表滞留
      list = [];
    }
  };
}
