/* components/toc.js · M11 目录：缓存位置数组 + rAF 节流 + 2px 指示条 translateY */
import scroll from '../scroll.js';
import MotionKit from '../motion.js';
import { escapeHtml } from '../dom.js';

let savedRail = null;
let unsubscribe = null;
let cleanupFns = [];
let positions = [];
let links = [];
let indicator = null;
let activeIndex = -1;
let itemTops = [];

/** 从正文兜底提取 h2/h3（服务端 tocJson 缺失时用） */
function extractFromProse(prose) {
  if (!prose) return [];
  const nodes = prose.querySelectorAll('h2[data-toc-id], h3[data-toc-id]');
  return Array.prototype.map.call(nodes, (node) => ({
    id: node.getAttribute('data-toc-id'),
    text: node.textContent.trim(),
    level: Number(node.tagName.slice(1))
  }));
}

function cachePositions(prose) {
  if (!prose) return;
  positions = links.map((link) => {
    const id = link.getAttribute('data-toc-id');
    const target = prose.querySelector(`[data-toc-id="${id}"]`);
    if (!target) return Number.POSITIVE_INFINITY;
    // 只在 build/resize 时读一次布局；scroll 回调里只读这个缓存数组
    return target.getBoundingClientRect().top + (window.scrollY || 0) - 70;
  });
  itemTops = links.map((link) => link.offsetTop);
}

function setActive(index) {
  if (index === activeIndex) return;
  activeIndex = index;
  links.forEach((link, i) => link.classList.toggle('is-active', i === index));
  if (indicator && itemTops[index] !== undefined) {
    indicator.style.transform = `translateY(${itemTops[index]}px)`;
  }
}

function currentIndex(y) {
  let low = 0;
  let high = positions.length - 1;
  let found = 0;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (positions[mid] <= y + 4) {
      found = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return found;
}

export function build(options) {
  const opts = options || {};
  let toc = Array.isArray(opts.tocJson) ? opts.tocJson.slice() : [];
  if (!toc.length) toc = extractFromProse(opts.prose);
  const rail = document.getElementById('railRight');
  if (!rail || !toc.length) return { destroy() {} };

  savedRail = rail.innerHTML;
  rail.innerHTML = '<div class="toc-drawer" id="tocDrawer">'
    + '<button class="chip toc-toggle" id="tocToggle" type="button">CONTENTS ▾</button>'
    + '<div class="toc-title en-label">CONTENTS</div>'
    + '<div class="toc-list-wrap"><div class="toc-indicator" id="tocIndicator"></div>'
    + '<ul class="toc-list" id="tocList">'
    + toc.map((item, i) => (
      `<li class="toc-item${Number(item.level) === 3 ? ' is-sub' : ''}${i === 0 ? ' is-active' : ''}">`
      + `<a href="#${escapeHtml(item.id)}" data-toc-link data-toc-id="${escapeHtml(item.id)}">${escapeHtml(item.text)}</a></li>`
    )).join('')
    + '</ul></div>'
    // + '<div class="rail-vertical">夢を見た、 tunneling through days.</div>'
    + '</div>';

  const list = document.getElementById('tocList');
  indicator = document.getElementById('tocIndicator');
  links = Array.prototype.slice.call(list.querySelectorAll('[data-toc-link]'));
  cachePositions(opts.prose);
  activeIndex = -1;
  setActive(0);
  // 移动端 rail--right 默认隐藏；有这个类时 CSS 才把它变成可展开的固定抽屉
  document.body.classList.add('has-toc');

  const onClick = (event) => {
    const link = event.target.closest ? event.target.closest('[data-toc-link]') : null;
    if (!link) return;
    event.preventDefault();
    const id = link.getAttribute('data-toc-id');
    const target = opts.prose && opts.prose.querySelector(`[data-toc-id="${id}"]`);
    if (target) {
      const top = target.getBoundingClientRect().top + (window.scrollY || 0) - 70;
      MotionKit.scrollToY(top, 420);
    }
    const drawer = document.getElementById('tocDrawer');
    if (drawer) drawer.classList.remove('is-open');
  };
  list.addEventListener('click', onClick);
  cleanupFns.push(() => list.removeEventListener('click', onClick));

  const toggle = document.getElementById('tocToggle');
  const onToggle = () => {
    const drawer = document.getElementById('tocDrawer');
    if (drawer) drawer.classList.toggle('is-open');
  };
  if (toggle) {
    toggle.addEventListener('click', onToggle);
    cleanupFns.push(() => toggle.removeEventListener('click', onToggle));
  }

  // scroll.js 已有单一 rAF 循环，这里只注册回调，不自己监听 scroll
  unsubscribe = scroll.onScroll(({ y }) => setActive(currentIndex(y)));
  scroll.trigger();

  const onResize = () => cachePositions(opts.prose);
  window.addEventListener('resize', onResize, { passive: true });
  cleanupFns.push(() => window.removeEventListener('resize', onResize));

  return {
    destroy() {
      if (unsubscribe) unsubscribe();
      cleanupFns.forEach((fn) => fn());
      cleanupFns = [];
      links = [];
      positions = [];
      itemTops = [];
      activeIndex = -1;
      document.body.classList.remove('has-toc');
      if (rail && savedRail !== null) rail.innerHTML = savedRail;
      savedRail = null;
    }
  };
}

export default { build };
