/* dom.js · DOM 工具与时间格式化 */
export function qs(selector, root) {
  return (root || document).querySelector(selector);
}

export function qsa(selector, root) {
  return Array.prototype.slice.call((root || document).querySelectorAll(selector));
}

export function escapeHtml(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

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

function beijingLib() {
  return typeof window !== 'undefined' ? window.BeijingTime : null;
}

export function formatMonthDay(iso) {
  const lib = beijingLib();
  if (lib && typeof lib.formatMonthDay === 'function') return lib.formatMonthDay(iso);
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? `${m[2]}.${m[3]}` : '';
}

export function formatDotDate(iso) {
  const lib = beijingLib();
  if (lib && typeof lib.formatDotDate === 'function') return lib.formatDotDate(iso);
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? `${m[1]}.${m[2]}.${m[3]}` : '';
}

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
