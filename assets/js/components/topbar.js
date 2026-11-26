/* components/topbar.js · M02 三层压缩、M12 进度条、导航当前态 */
import scroll from '../scroll.js';
import * as store from '../store.js';
import { qsa } from '../dom.js';

let bar = null;
let progress = null;

function setCompact(y) {
  if (!bar) return;
  bar.classList.toggle('is-compact', y > 40);
}

function setProgress(value) {
  if (!progress) return;
  // 只写 transform，60ms linear 由 motion.css 负责，不触发布局
  progress.style.transform = `scaleX(${value.toFixed(4)})`;
}

function syncNav(routePath) {
  const path = String(routePath || '/');
  qsa('.topnav a[data-nav]').forEach((link) => {
    const nav = link.getAttribute('data-nav');
    let active = false;
    if (nav === 'home') active = path === '/';
    else if (nav === 'articles') active = path.indexOf('/articles') === 0 || path.indexOf('/category') === 0 || path.indexOf('/tag') === 0 || /^\/\d{4}\//.test(path);
    else if (nav === 'notes') active = path.indexOf('/notes') === 0;
    else if (nav === 'categories') active = path.indexOf('/category') === 0;
    else if (nav === 'archive') active = path.indexOf('/archive') === 0;
    else if (nav === 'about') active = path.indexOf('/about') === 0 || path.indexOf('/links') === 0;
    link.classList.toggle('is-active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
}

export function initTopbar() {
  bar = document.getElementById('topbar');
  progress = document.getElementById('readProgress');

  // 全站只有一个 scroll 监听源；M02 判定用 window.scrollY，O(1)
  scroll.onScroll(({ y, progress: ratio }) => {
    setCompact(y);
    setProgress(ratio);
  });

  store.subscribe((state) => {
    if (state.route && state.route.path) syncNav(state.route.path);
  });

  // 首屏立即同步一次，避免刷新在中途时状态错位
  setCompact(window.scrollY || 0);
  syncNav(store.getState().route.path);
}

export default { initTopbar };
