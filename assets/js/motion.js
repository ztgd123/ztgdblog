/* motion.js · 全站动效工具 */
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

  void items[0].offsetWidth;
  items.forEach((node) => node.classList.add('is-shown'));
}

/**
 * 列表入场：滚动到视口才淡入，同波进入的项按 step 错峰。
 *
 * 原实现的缺陷（友链第 9 个及以后隐藏但占位）：
 *   回调把 intersecting 的 entries 截断到 batchSize 项才放行，只给前 8 个加 is-shown
 *   并 unobserve。IntersectionObserver 只在「相交状态发生变化」时回调；同一批进入
 *   视口的第 9 个及以后虽然仍 intersecting，状态却再没变过，回调不会重来，
 *   于是它们永远停在 .motion-fade（opacity:0）——看不见却仍占位置。
 *
 * 修法（为什么这么做）：
 *   1) 回调里逐个处理所有 intersecting 项，不再截断——这是修掉永久隐藏的关键。
 *      IntersectionObserver 的初始观察与状态变化都可能一次送来 N 个 entry，
 *      只有「每个 entry 自己判断」才不会漏掉尾部。
 *   2) batchSize 的语义从「单波最多放行几个」调整为「错峰延迟的最大档位数」：
 *      同波第 1..batchSize 项依次 0/step/.../(batchSize-1)*step，
 *      超出 batchSize 的项沿用最后一档。既保留分批错峰的入场观感，
 *      又不会退化成「不加视口判断、全量立刻显示」。
 *   3) 未进入视口的项继续 observe，仍由滚动触发淡入，懒入场不丢。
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

  const shown = new Set();
  const observer = new IntersectionObserver((entries) => {
    // 一次回调可能同时带来 N 个 intersecting 项：逐项处理，绝不截断。
    let index = 0;
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      const node = entry.target;
      if (!node || shown.has(node)) return;
      shown.add(node);
      // 延迟封顶在 batchSize 档，超出项沿用最后一档，避免长列表越往后等得越久。
      node.style.setProperty('--stagger-delay', `${Math.min(index, batchSize - 1) * step}ms`);
      node.classList.add('is-shown');
      observer.unobserve(node);
      index += 1;
    });
  }, { rootMargin: '0px 0px -40px 0px', threshold: 0.05 });

  items.forEach((node) => observer.observe(node));
  return () => observer.disconnect();
}

export function fadeIn(nodes) {
  stagger(nodes, { step: 70, mode: 'in' });
}

export function group(name, root) {
  return Array.prototype.slice.call(
    (root || document).querySelectorAll(`[data-motion-group="${name}"]`)
  );
}

function easeInOutQuart(t) {
  return t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2;
}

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
      if (token !== scrollToken) return;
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

function fadeOut(nodes, duration) {
  const items = Array.prototype.slice.call(nodes || []);
  const ms = reduced ? 0 : (Number(duration) || 160);
  items.forEach((node) => node.classList.add('is-fading'));
  return new Promise((resolve) => setTimeout(resolve, ms));
}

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

function expand(node, open) {
  if (!node) return;
  if (open) node.classList.add('is-expanded');
  else node.classList.remove('is-expanded');
}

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
