/* dom.js · 轻量 DOM 工具，零依赖 */

export function qs(selector, root) {
  return (root || document).querySelector(selector);
}

export function qsa(selector, root) {
  return Array.prototype.slice.call((root || document).querySelectorAll(selector));
}

/** 所有插入 HTML 的动态文本都必须先过 escapeHtml，避免评论/配置内容 XSS */
export function escapeHtml(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 创建元素：attrs.text 走 textContent，attrs.html 仅用于已信任的静态模板 */
export function el(tag, attrs, children) {
  const node = document.createElement(tag);
  const props = attrs || {};
  Object.keys(props).forEach((key) => {
    const value = props[key];
    if (value === null || value === undefined || value === false) return;
    if (key === 'text') node.textContent = String(value);
    else if (key === 'html') node.innerHTML = String(value);
    else if (key === 'class') node.className = String(value);
    else if (key.indexOf('on') === 0 && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else node.setAttribute(key, String(value));
  });
  (children || []).forEach((child) => {
    if (child === null || child === undefined) return;
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  });
  return node;
}

/**
 * 取 timezone.js 提供的共享实现（index.html 里的 UMD，挂 window.BeijingTime）。
 * 缺失时降级为旧的 UTC 截断：宁可日期差 8 小时，也不能让视图因为一个可选脚本没加载就白屏。
 * 降级分支同时兼容 SSR / 测试这类没有 window 的环境。
 */
function beijingLib() {
  return typeof window !== 'undefined' ? window.BeijingTime : null;
}

/** ISO(UTC) -> MM.DD（北京时间），左栏 UPDATE 与后台列表用 */
export function formatMonthDay(iso) {
  const lib = beijingLib();
  if (lib && typeof lib.formatMonthDay === 'function') return lib.formatMonthDay(iso);
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? `${m[2]}.${m[3]}` : '';
}

/** ISO(UTC) -> YYYY.MM.DD（北京时间），文章卡片与评论时间用 */
export function formatDotDate(iso) {
  const lib = beijingLib();
  if (lib && typeof lib.formatDotDate === 'function') return lib.formatDotDate(iso);
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? `${m[1]}.${m[2]}.${m[3]}` : '';
}

/** UTC ISO -> datetime-local 的值（北京时间），编辑器回填用 */
export function beijingInputValue(iso) {
  const lib = beijingLib();
  if (lib && typeof lib.beijingInputValue === 'function') return lib.beijingInputValue(iso);
  const raw = String(iso || '');
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(raw)) return raw.slice(0, 16);
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())}`
    + `T${pad(now.getUTCHours())}:${pad(now.getUTCMinutes())}`;
}

/**
 * datetime-local 的值（按北京时间理解）-> 带 Z 的 UTC ISO，提交前必转。
 * 共享实现缺失时返回空串，由调用方拦下报错——绝不能退回「原样提交」，
 * 那等于把北京时间当 UTC 落库，错 8 小时且毫无提示。
 */
export function beijingInputToUtcIso(value) {
  const lib = beijingLib();
  if (!lib || typeof lib.beijingInputToUtcIso !== 'function') return '';
  return lib.beijingInputToUtcIso(value);
}

export function debounce(fn, wait) {
  let timer = null;
  return function debounced() {
    const args = Array.prototype.slice.call(arguments);
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn.apply(null, args);
    }, wait || 180);
  };
}

/** 事件委托：动态渲染的卡片无需逐个绑定 */
export function delegate(root, type, selector, handler) {
  root.addEventListener(type, (event) => {
    let target = event.target;
    while (target && target !== root) {
      if (target.matches && target.matches(selector)) {
        handler.call(target, event, target);
        return;
      }
      target = target.parentNode;
    }
  });
}

export function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
