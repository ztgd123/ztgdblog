/* components/footer.js · 页脚年份、站点文案与备案区同步 */
import * as store from '../store.js';
import { escapeHtml } from '../dom.js';

/**
 * 备案区渲染：beian-days.js 是 index.html 里先于本模块加载的 UMD，
 * 通过 window.Beian 取用；缺失时保持空区，不让页脚因单个组件挂掉。
 */
function renderBeianFromState(state) {
  const lib = typeof window !== 'undefined' ? window.Beian : null;
  const mount = typeof document !== 'undefined' ? document.getElementById('footerBeian') : null;
  if (!mount || !lib || typeof lib.renderBeian !== 'function') return;
  // 每次都重算：天数随"今天"变化，SPA 内重复 init 也必须拿到最新值
  mount.innerHTML = lib.renderBeian((state && state.site) || {}, escapeHtml);
}

export function initFooter() {
  // 年份按北京时间取：跨年夜 UTC 还在上一年，直接用 UTC 会让版权年提前一天翻
  const lib = typeof window !== 'undefined' ? window.BeijingTime : null;
  const year = String(lib && typeof lib.beijingYear === 'function'
    ? lib.beijingYear()
    : new Date().getUTCFullYear());
  ['menuYear', 'footerYear'].forEach((id) => {
    const node = document.getElementById(id);
    if (node) node.textContent = year;
  });

  store.subscribe((state) => {
    const site = state.site || {};
    const title = document.querySelector('.footer-title');
    if (title && site.siteName) title.textContent = site.siteName;
    const copy = document.querySelector('.footer-copy');
    if (copy && site.footerText) copy.textContent = `© ${year} ZTGD · ${site.footerText}`;
    const menuSite = document.getElementById('menuFooterSite');
    if (menuSite && site.siteName) menuSite.textContent = site.siteName;
    const menuText = document.getElementById('menuFooterText');
    if (menuText && site.footerText) menuText.textContent = site.footerText;
  });

  // 备案区独立订阅：不改动上面的年份/文案同步逻辑；配置到达时自动重渲染
  store.subscribe(renderBeianFromState);
  // subscribe 不回放当前状态，init 晚于首屏数据时补一次
  renderBeianFromState(store.getState());
}

export default { initFooter };
