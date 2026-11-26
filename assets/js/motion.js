/**
 * motion.js · MotionKit：全站 stagger 与 reduced-motion 的唯一收口点（§5.2）。
 * 视图里禁止手写 setTimeout 或内联 transition-delay；一律调用这里。
 */
const media = window.matchMedia
  ? window.matchMedia('(prefers-reduced-motion: reduce)')
  : null;
let reduced = Boolean(media && media.matches);
const reducedListeners = new Set();

if (media) {
  const onChange = (event) => {
    reduced = Boolean(event.matches);
    reducedListeners.forEach((fn) => fn(reduced));
  };
  if (typeof media.addEventListener === 'function') media.addEventListener('change', onChange);
  else if (typeof media.addListener === 'function') media.addListener(onChange);
}

export function isReduced() {
  return reduced;
}

export function onReducedChange(fn) {
  if (typeof fn !== 'function') return () => {};
  reducedListeners.add(fn);
  return () => reducedListeners.delete(fn);
}

/**
 * 逐项动画。step 单位为毫秒；reverse=true 用于 M06 收起时倒序。
 * 降级时所有节点同时 .is-shown，不保留任何延迟。
 */
export function stagger(nodes, options) {
  const opts = options || {};
  const items = Array.prototype.slice.call(nodes || []);
  const step = opts.step === undefined ? 70 : opts.step;
  const mode = opts.mode === 'out' ? 'out' : 'in';

  items.forEach((node) => {
    node.classList.remove('is-shown', 'motion-stagger', 'motion-stagger--out');
    node.style.removeProperty('--stagger-delay');
  });

  if (reduced || items.length === 0) {
    items.forEach((node) => node.classList.add('is-shown'));
    return;
  }

  items.forEach((node, index) => {
    const order = opts.reverse ? (items.length - 1 - index) : index;
    node.style.setProperty('--stagger-delay', `${order * step}ms`);
    node.classList.add(mode === 'out' ? 'motion-stagger--out' : 'motion-stagger');
  });

  // 只强制一次 reflow：保证连续两次导航时动画能从起始帧重播
  void items[0].offsetWidth;
  items.forEach((node) => node.classList.add('is-shown'));
}

/**
 * 列表入场（M07）：IntersectionObserver 分批，每批 <=8。
 * 兼容老浏览器或降级场景：直接全部显示，不留隐藏元素。
 */
export function observeList(nodes, options) {
  const opts = options || {};
  const items = Array.prototype.slice.call(nodes || []);
  if (reduced || typeof IntersectionObserver === 'undefined' || items.length === 0) {
    items.forEach((node) => node.classList.add('is-shown'));
    return () => {};
  }

  const batchSize = Math.min(8, Math.max(1, opts.batch || 8));
  const step = opts.step === undefined ? 70 : opts.step;

  items.forEach((node) => node.classList.add('motion-fade'));

  const observer = new IntersectionObserver((entries) => {
    const visible = entries
      .filter((entry) => entry.isIntersecting)
      .map((entry) => entry.target)
      .slice(0, batchSize);
    visible.forEach((node, index) => {
      node.style.setProperty('--stagger-delay', `${index * step}ms`);
      node.classList.add('is-shown');
      observer.unobserve(node);
    });
  }, { rootMargin: '0px 0px -40px 0px', threshold: 0.05 });

  items.forEach((node) => observer.observe(node));
  return () => observer.disconnect();
}

/** 简单淡入：用于筛选重排后重新出现的卡片 */
export function fadeIn(nodes) {
  stagger(nodes, { step: 70, mode: 'in' });
}

/** 按 data-motion-group 批量取节点，供 menu/rails 复用 */
export function group(name, root) {
  return Array.prototype.slice.call(
    (root || document).querySelectorAll(`[data-motion-group="${name}"]`)
  );
}

/** in-out-quart：M13 回顶 500ms 用 JS rAF 精确控制时长 */
function easeInOutQuart(t) {
  return t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2;
}

/** M13：回顶/滚动到指定位置，可中断（新调用会接管同一 token） */
let scrollToken = 0;
function scrollToY(targetY, duration) {
  const start = window.scrollY || 0;
  const end = Math.max(0, Number(targetY) || 0);
  const ms = reduced ? 0 : (Number(duration) || 500);
  const token = ++scrollToken;
  if (ms === 0 || Math.abs(end - start) < 1) {
    window.scrollTo(0, end);
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const startedAt = performance.now();
    function step(now) {
      if (token !== scrollToken) return; // 被新一次滚动接管
      const t = Math.min(1, (now - startedAt) / ms);
      window.scrollTo(0, start + (end - start) * easeInOutQuart(t));
      if (t < 1) window.requestAnimationFrame(step);
      else resolve();
    }
    window.requestAnimationFrame(step);
  });
}

function scrollToTop() {
  return scrollToY(0, 500);
}

/** M08 第一步：旧卡片淡出 160ms，完成后由视图重渲染并 stagger 新卡片 */
function fadeOut(nodes, duration) {
  const items = Array.prototype.slice.call(nodes || []);
  const ms = reduced ? 0 : (Number(duration) || 160);
  items.forEach((node) => node.classList.add('is-fading'));
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** M15：图片进入视口才淡入 + scale(1.02->1)，400ms out-quint */
function observeImages(nodes) {
  const items = Array.prototype.slice.call(nodes || []);
  if (reduced || typeof IntersectionObserver === 'undefined') {
    items.forEach((node) => node.classList.add('is-shown'));
    return () => {};
  }
  items.forEach((node) => node.classList.add('motion-image'));
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      entry.target.classList.add('is-shown');
      observer.unobserve(entry.target);
    });
  }, { rootMargin: '0px 0px -30px 0px', threshold: 0.05 });
  items.forEach((node) => observer.observe(node));
  return () => observer.disconnect();
}

/** M16：说说展开，只切类名，时长与曲线在 motion.css 一处定义 */
function expand(node, open) {
  if (!node) return;
  if (open) node.classList.add('is-expanded');
  else node.classList.remove('is-expanded');
}

/** M17：404 徽章晃动，600ms out-back / 延迟 200ms，由 CSS 关键帧承载 */
function shake(node) {
  if (!node || reduced) return;
  node.classList.remove('is-shaking');
  void node.offsetWidth;
  node.classList.add('is-shaking');
}

const MotionKit = {
  stagger, observeList, fadeIn, isReduced, onReducedChange, group,
  easeInOutQuart, scrollToY, scrollToTop, fadeOut, observeImages, expand, shake
};
export default MotionKit;
