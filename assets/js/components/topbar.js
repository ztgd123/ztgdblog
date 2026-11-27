/* components/topbar.js · 顶栏压缩与进度条 */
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

  scroll.onScroll(({ y, progress: ratio }) => {
    setCompact(y);
    setProgress(ratio);
  });

  store.subscribe((state) => {
    if (state.route && state.route.path) syncNav(state.route.path);
  });

  setCompact(window.scrollY || 0);
  syncNav(store.getState().route.path);
}

export default { initTopbar };
