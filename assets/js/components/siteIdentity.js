/* components/siteIdentity.js · 把后台站点设置同步到全站固定区域
 *
 * 顶栏品牌名、左栏头像/快捷入口、右栏标语都属于 index.html 里的常驻骨架，
 * 不随视图重渲染；这里集中订阅 store，避免每个组件各写一遍 site.xxx 兜底。
 * ABOUT 页头像由视图自己渲染，复用本文件的 avatarHtml() 保持同一套规则。
 */
import * as store from '../store.js';
import { qs, escapeHtml } from '../dom.js';

const FALLBACK = {
  siteNameJp: 'ZTGD の小窝',
  siteNameSub: '錬金術士のノート',
  verticalSlogan: '不思議と出逢う、夢を見た。',
  rssUrl: '/rss.xml',
  githubUrl: 'https://github.com/'
};

/** 只放行站内路径和 http(s) 外链，非法值退回默认，杜绝 javascript: 之类的配置注入 */
export function resolveUrl(value, fallback) {
  const raw = value === null || value === undefined ? '' : String(value).trim();
  if (!raw) return fallback;
  if (raw.charAt(0) === '/') return raw;
  if (/^https?:\/\//i.test(raw)) return raw;
  return fallback;
}

function ringOn(value) {
  if (value === undefined || value === null || value === '') return true;
  return value === true || value === '1' || value === 'true';
}

/** ABOUT 页头像：配了图片就用图片，否则回退「錬」字；外环按 avatarRing 显隐 */
export function avatarHtml(site, extraClass) {
  const url = resolveUrl(site && site.avatarUrl, '');
  const inner = url
    ? `<img class="avatar-img" src="${escapeHtml(url)}" alt="">`
    : '<span class="avatar-glyph">錬</span>';
  const ring = ringOn(site && site.avatarRing) ? '<span class="avatar-ring"></span>' : '';
  const className = `avatar${extraClass ? ` ${extraClass}` : ''}`;
  return `<div class="${className}">${inner}${ring}</div>`;
}

function setText(selector, value, fallback) {
  const node = qs(selector);
  if (node) node.textContent = value || fallback;
}

/** 同步一个 <a>：站内资源走浏览器原生请求，站内路由交给 Router，外链新窗口打开 */
function syncAnchor(selector, value, fallback) {
  const node = qs(selector);
  if (!node) return;
  const href = resolveUrl(value, fallback);
  node.setAttribute('href', href);
  node.removeAttribute('target');
  node.removeAttribute('rel');
  node.removeAttribute('data-link');
  if (href.charAt(0) !== '/') {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
    return;
  }
  const pathname = href.split(/[?#]/)[0];
  // 与 menu.js 的资源判定保持一致：根级 xml/rss 等交给浏览器，多级路径仍按 SPA 路由处理
  const isResource = pathname.indexOf('/', 1) === -1
    && /\.(?:xml|json|txt|rss|atom|pdf)$/i.test(pathname);
  if (!isResource) node.setAttribute('data-link', '');
}

function apply(site) {
  const config = site || {};
  setText('.brand-jp', config.siteNameJp, FALLBACK.siteNameJp);
  setText('.brand-sub', config.siteNameSub, FALLBACK.siteNameSub);
  setText('.rail--right .rail-vertical', config.verticalSlogan, FALLBACK.verticalSlogan);

  const art = qs('.avatar-art');
  if (art) {
    const url = resolveUrl(config.avatarUrl, '');
    art.innerHTML = url
      ? `<img class="avatar-img" src="${escapeHtml(url)}" alt="">`
      : '<span class="avatar-glyph">錬</span>';
  }
  const ring = qs('.avatar-frame .avatar-ring');
  if (ring) ring.hidden = !ringOn(config.avatarRing);

  syncAnchor('[data-rail="rss"]', config.rssUrl, FALLBACK.rssUrl);
  syncAnchor('[data-rail="github"]', config.githubUrl, FALLBACK.githubUrl);
}

export function initSiteIdentity() {
  apply(store.getState().site);
  // 路由切换也会触发订阅；site 引用没变时不重写 DOM，避免头像动画被重置
  let lastSite = store.getState().site;
  store.subscribe((state) => {
    if (state.site === lastSite) return;
    lastSite = state.site;
    apply(lastSite);
  });
}

export default { initSiteIdentity, resolveUrl, avatarHtml };
