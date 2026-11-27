/* components/leftnav.js · v2 常驻左栏：计数聚合 + 导航高亮 */
import api from '../api.js';
import * as store from '../store.js';
import { qsa } from '../dom.js';

const FALLBACK = '→';

/* HOME 是设计稿的分区序号常量（01），不是业务计数；ABOUT/LINKS 无计数语义，恒为 →。
   ARTICLES/NOTES/CATEGORY/ARCHIVE 一律先放 →，请求回来再覆盖：
   首屏不闪假的演示数字，任何一项失败也只降级自己那一项。 */
const counts = {
  home: '01',
  articles: FALLBACK,
  notes: FALLBACK,
  categories: FALLBACK,
  archive: FALLBACK,
  about: FALLBACK,
  links: FALLBACK
};

let navLinks = [];

function setCount(name, value) {
  if (!navLinks.length) return;
  const host = document.querySelector(`#lnMenu [data-count="${name}"]`);
  // 同值不写 DOM，避免每次 store 通知都产生一次文本节点变更
  if (host && host.textContent !== value) host.textContent = value;
}

function renderCounts(state) {
  const categories = (state && state.categories) || [];
  // CATEGORY 直接取 config.categories：SQL 已 COUNT 且过滤 published，不必再发一个请求
  counts.categories = categories.length ? String(categories.length) : FALLBACK;
  Object.keys(counts).forEach((name) => setCount(name, counts[name]));
}

/**
 * 导航高亮：沿用 v1 topbar 的判定，选择器换成 #lnMenu a[data-nav]。
 * 允许多个同时命中（如 /category/foo 让 ARTICLES 与 CATEGORY 同亮，
 * /links 让 ABOUT 与 LINKS 同亮）——这是设计稿认可的装饰性高亮。
 */
function syncNav(routePath) {
  const path = String(routePath || '/');
  navLinks.forEach((link) => {
    const nav = link.getAttribute('data-nav');
    let active = false;
    if (nav === 'home') active = path === '/';
    else if (nav === 'articles') {
      active = path.indexOf('/articles') === 0 || path.indexOf('/category') === 0
        || path.indexOf('/tag') === 0 || /^\/\d{4}\//.test(path);
    } else if (nav === 'notes') active = path.indexOf('/notes') === 0;
    else if (nav === 'categories') active = path.indexOf('/category') === 0;
    else if (nav === 'archive') active = path.indexOf('/archive') === 0;
    else if (nav === 'about') active = path.indexOf('/about') === 0 || path.indexOf('/links') === 0;
    else if (nav === 'links') active = path.indexOf('/links') === 0;

    link.classList.toggle('is-active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
}

function sumCounts(rows) {
  if (!Array.isArray(rows) || !rows.length) return null;
  return rows.reduce((total, row) => total + (Number(row && row.count) || 0), 0);
}

function archiveRange(rows) {
  if (!Array.isArray(rows)) return null;
  const years = rows
    .map((row) => Number(row && row.year))
    .filter((year) => Number.isFinite(year) && year >= 1000);
  if (!years.length) return null;
  // 后端按北京时间分组、DESC 返回；这里仍显式取 min/max，避免依赖排序契约
  const min = Math.min.apply(null, years);
  const max = Math.max.apply(null, years);
  return `${String(min).slice(-2)}—${String(max).slice(-2)}`;
}

/**
 * 一次聚合三个已有只读端点，逐项 .catch 兜底。
 * 为什么这样取而不改后端：articleService.list、noteService.stats、archiveService.years
 * 都已存在且字段齐全；新增后端字段会触碰数据库/配置，违反用户硬约束。
 * 这 3 个请求都是轻量只读查询，个人站规模下开销可忽略。
 */
function loadNavStats() {
  Promise.all([
    api.get('/api/articles', { pageSize: 1 }).catch(() => null),
    api.get('/api/notes/stats').catch(() => null),
    api.get('/api/archive/years').catch(() => null)
  ]).then((results) => {
    const articles = results[0];
    const notesTotal = sumCounts(results[1]);
    const range = archiveRange(results[2]);

    if (articles && Number.isFinite(Number(articles.total))) {
      counts.articles = String(Number(articles.total));
    }
    if (notesTotal !== null) counts.notes = String(notesTotal);
    if (range !== null) counts.archive = range;

    renderCounts(store.getState());
  }).catch(() => {
    // Promise.all 本身不该失败（每项已单独 catch）；真出意外也只保留 → 降级值
    renderCounts(store.getState());
  });
}

export function initLeftNav() {
  navLinks = qsa('#lnMenu a[data-nav]');
  renderCounts(store.getState());
  syncNav(store.getState().route.path);

  store.subscribe((state) => {
    if (state.route && state.route.path) syncNav(state.route.path);
    // config 到达后补 CATEGORY 计数；只改 [data-count] 的文本，不重建菜单 DOM
    if (state.categories) renderCounts(state);
  });

  loadNavStats();
}

export default { initLeftNav };
