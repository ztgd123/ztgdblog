/* scroll.js · 滚动监听源 */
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

export function trigger() {
  frame();
}

export function start() {
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule, { passive: true });
  trigger();
}

export default { onScroll, trigger, start };
