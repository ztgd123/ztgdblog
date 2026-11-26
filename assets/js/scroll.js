/**
 * scroll.js · 全站唯一的滚动监听源（§7.4）。
 * 其他模块只 register 回调，不允许各自 addEventListener('scroll')。
 * 回调里绝不读 offsetTop：只使用 O(1) 的 window.scrollY 与缓存的文档高度。
 */
const callbacks = new Set();
let ticking = false;

function snapshot() {
  const y = Math.max(0, window.scrollY || window.pageYOffset || 0);
  const max = Math.max(1, (document.documentElement.scrollHeight || 0) - (window.innerHeight || 1));
  const progress = Math.min(1, Math.max(0, y / max));
  return { y, max, progress };
}

function frame() {
  ticking = false;
  const state = snapshot();
  callbacks.forEach((fn) => {
    try {
      fn(state);
    } catch (err) {
      console.error('[scroll] callback error', err);
    }
  });
}

function schedule() {
  if (ticking) return;
  ticking = true;
  window.requestAnimationFrame(frame);
}

export function onScroll(fn) {
  if (typeof fn !== 'function') return () => {};
  callbacks.add(fn);
  return () => callbacks.delete(fn);
}

/** 让新注册的回调立刻拿到一次当前状态，无需等待用户滚动 */
export function trigger() {
  frame();
}

export function start() {
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule, { passive: true });
  trigger();
}

export default { onScroll, trigger, start };
