/* icons.js · 全站内联 SVG 图标，零图标库依赖 */

const PATHS = Object.freeze({
  search: '<circle cx="10.8" cy="10.8" r="6.3"/><path d="M15.5 15.5 21 21" stroke-linecap="round"/>',
  close: '<path d="M5 5 19 19M19 5 5 19" stroke-linecap="round"/>',
  arrowUp: '<path d="M12 20V5M6 11l6-6 6 6" stroke-linecap="round" stroke-linejoin="round"/>',
  arrowRight: '<path d="M5 12h14M13 6l6 6-6 6" stroke-linecap="round" stroke-linejoin="round"/>',
  rss: '<circle cx="6" cy="18" r="1.5"/><path d="M4 10a10 10 0 0 1 10 10M4 4a16 16 0 0 1 16 16" stroke-linecap="round"/>',
  github: '<path d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.45-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.61.07-.61 1 .07 1.53 1.03 1.53 1.03.9 1.53 2.34 1.09 2.91.83.09-.65.35-1.09.63-1.34-2.22-.25-4.55-1.11-4.55-4.94 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.64 0 0 .84-.27 2.75 1.02a9.6 9.6 0 0 1 5 0c1.91-1.29 2.75-1.02 2.75-1.02.55 1.37.2 2.39.1 2.64.64.7 1.03 1.59 1.03 2.68 0 3.84-2.34 4.69-4.57 4.94.36.31.68.92.68 1.85v2.74c0 .27.18.58.69.48A10 10 0 0 0 12 2Z" fill="currentColor" stroke="none"/>',
  star: '<path d="M12 3l2.2 5.2 5.8.5-4.4 3.8 1.3 5.5L12 15.4 7.1 18l1.3-5.5L4 8.7l5.8-.5L12 3Z" stroke-linejoin="round"/>',
  comment: '<path d="M4 5h16v11H9l-5 3V5Z" stroke-linejoin="round"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2" stroke-linecap="round"/>'
});

/** 返回可直接插入模板的 SVG 字符串；stroke 使用 currentColor 继承主题变量 */
export function icon(name, size) {
  const path = PATHS[name] || PATHS.star;
  const dimension = Number(size) || 18;
  return `<svg viewBox="0 0 24 24" width="${dimension}" height="${dimension}" `
    + 'fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">'
    + `${path}</svg>`;
}

export function has(name) {
  return Object.prototype.hasOwnProperty.call(PATHS, name);
}

export default { icon, has };
