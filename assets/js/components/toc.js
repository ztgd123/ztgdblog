/* components/toc.js · 文章页右栏：TOC + RELATED + PROGRESS */
import scroll from '../scroll.js';
import MotionKit from '../motion.js';
import { escapeHtml } from '../dom.js';

let savedRail = null;
let unsubscribe = null;
let cleanupFns = [];
let positions = [];
let links = [];
let items = [];
let progressBar = null;
let progressText = null;
let progressHost = null;
let activeIndex = -1;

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
    // 无顶栏后锚点只留 24px 呼吸空间，与 base.css 的 scroll-margin-top 一致
    return target.getBoundingClientRect().top + (window.scrollY || 0) - 24;
  });
}

/** M08：只切 .is-active/.on 类名，2px 指示条的 scaleY 交给 CSS 动画，不在回调里读布局 */
function setActive(index) {
  if (index === activeIndex) return;
  activeIndex = index;
  items.forEach((item, i) => {
    item.classList.toggle('is-active', i === index);
    item.classList.toggle('on', i === index);
  });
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

function relatedHtml(neighbors) {
  const nav = neighbors || {};
  const rows = [nav.prev, nav.next].filter((item) => item && item.url && item.title);
  if (!rows.length) return '<div class="related muted">暂无相邻文章</div>';
  return rows.map((item) => (
    `<a class="related" href="${escapeHtml(item.url)}" data-link>${escapeHtml(item.title)}</a>`
  )).join('');
}

/** progress 可为 Element / 选择器（外部进度宿主），也可为 true/false 控制 PROGRESS widget 是否出现 */
function resolveProgressHost(value) {
  if (!value || value === true) return null;
  if (typeof value === 'string') return document.querySelector(value);
  return value && value.nodeType === 1 ? value : null;
}

export function build(options) {
  const opts = options || {};
  const toc = Array.isArray(opts.tocJson) && opts.tocJson.length
    ? opts.tocJson.slice()
    : extractFromProse(opts.prose);
  const rail = document.getElementById('railRight');
  if (!rail) return { destroy() {} };

  progressHost = resolveProgressHost(opts.progress);
  const showProgress = opts.progress !== false;

  savedRail = rail.innerHTML;
  rail.innerHTML = '<div class="toc-drawer" id="tocDrawer">'
    + '<button class="chip toc-toggle" id="tocToggle" type="button">CONTENTS ▾</button>'
    + '<div class="widget">'
    + '<div class="toc-title">CONTENTS</div>'
    + '<div class="toc-list-wrap"><ul class="toc toc-list" id="tocList">'
    + (toc.length
      ? toc.map((item, i) => (
        `<li class="toc-item${Number(item.level) === 3 ? ' is-sub sub' : ''}${i === 0 ? ' is-active on' : ''}">`
        + `<a href="#${escapeHtml(item.id)}" data-toc-link data-toc-id="${escapeHtml(item.id)}">${escapeHtml(item.text)}</a></li>`
      )).join('')
      : '<li class="toc-item muted">正文未标注章节</li>')
    + '</ul></div></div>'
    + '<div class="widget"><h4 class="en-label">RELATED</h4>' + relatedHtml(opts.neighbors) + '</div>'
    + (showProgress
      ? '<div class="widget"><h4 class="en-label">PROGRESS</h4>'
        + '<div class="progress-wrap"><span id="tocProgressText">0%</span>'
        + '<div class="progress-bar" aria-hidden="true"><i id="tocProgressBar"></i></div>'
        + '</div></div>'
      : '')
    + '</div>';

  const list = document.getElementById('tocList');
  links = Array.prototype.slice.call(list.querySelectorAll('[data-toc-link]'));
  items = Array.prototype.slice.call(list.querySelectorAll('.toc-item'));
  progressBar = document.getElementById('tocProgressBar');
  progressText = document.getElementById('tocProgressText');
  cachePositions(opts.prose);
  activeIndex = -1;
  setActive(0);

  // 守卫标记：rails.js 见到 has-toc 会跳过 store 重绘，避免 TOC 被 config 更新冲掉
  document.body.classList.add('has-toc');

  const onClick = (event) => {
    const link = event.target.closest ? event.target.closest('[data-toc-link]') : null;
    if (!link) return;
    event.preventDefault();
    const id = link.getAttribute('data-toc-id');
    const target = opts.prose && opts.prose.querySelector(`[data-toc-id="${id}"]`);
    if (target) {
      const top = target.getBoundingClientRect().top + (window.scrollY || 0) - 24;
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

  unsubscribe = scroll.onScroll(({ y, progress }) => {
    setActive(currentIndex(y));
    // M09：只写 transform，60ms linear；不在 scroll 回调里读 offsetTop
    const ratio = Number(progress) || 0;
    if (progressBar) progressBar.style.transform = `scaleX(${ratio.toFixed(4)})`;
    if (progressHost) progressHost.style.transform = `scaleX(${ratio.toFixed(4)})`;
    if (progressText) progressText.textContent = `${Math.round(ratio * 100)}%`;
  });
  scroll.trigger();

  const onResize = () => cachePositions(opts.prose);
  window.addEventListener('resize', onResize, { passive: true });
  cleanupFns.push(() => window.removeEventListener('resize', onResize));

  return {
    destroy() {
      if (unsubscribe) unsubscribe();
      unsubscribe = null;
      cleanupFns.forEach((fn) => fn());
      cleanupFns = [];
      links = [];
      items = [];
      positions = [];
      progressBar = null;
      progressText = null;
      if (progressHost) progressHost.style.removeProperty('transform');
      progressHost = null;
      activeIndex = -1;
      document.body.classList.remove('has-toc');
      if (rail && savedRail !== null) rail.innerHTML = savedRail;
      savedRail = null;
    }
  };
}

export default { build };
