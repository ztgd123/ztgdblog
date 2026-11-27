/* components/menu.js · 全屏分栏菜单 */
import MotionKit from '../motion.js';
import * as store from '../store.js';
import { resolveUrl } from './siteIdentity.js';
import { escapeHtml, qs, qsa } from '../dom.js';

let overlay = null;
let trigger = null;
let columnsHost = null;
let isOpen = false;

const SERVER_RESOURCE_RE = /\.(?:xml|json|txt|rss|atom|pdf)$/i;

function isServerResource(url) {
  const pathname = String(url || '').split(/[?#]/)[0];

  if (pathname.indexOf('/', 1) !== -1) return false;
  return SERVER_RESOURCE_RE.test(pathname);
}

function linkAttrs(url) {
  const value = String(url || '');
  if (value.charAt(0) !== '/') return ' target="_blank" rel="noopener noreferrer"';
  if (isServerResource(value)) return '';
  return ' data-link';
}

function column(title, links) {
  return '<section class="menu-column">'
    + `<h3>${escapeHtml(title)}</h3>`
    + links.map((item) => (
      `<a href="${escapeHtml(item.url)}"${linkAttrs(item.url)}>`
      + `${escapeHtml(item.label)}`
      + `${item.isNew ? '<span class="badge-new">NEW</span>' : ''}</a>`
    )).join('')
    + '</section>';
}

function buildColumns(state) {
  if (!columnsHost) return;
  const categories = (state.categories || []).slice(0, 5).map((item) => ({
    label: item.name, url: `/category/${encodeURIComponent(item.slug)}`
  }));
  const years = [];

  const lib = typeof window !== 'undefined' ? window.BeijingTime : null;
  const currentYear = lib && typeof lib.beijingYear === 'function'
    ? lib.beijingYear()
    : new Date().getUTCFullYear();
  for (let i = 0; i < 4; i += 1) years.push({ label: String(currentYear - i), url: `/archive#year-${currentYear - i}` });
  const site = state.site || {};
  const specials = Array.isArray(site.specialLinks) ? site.specialLinks : [];
  const rssUrl = resolveUrl(site.rssUrl, '/rss.xml');

  columnsHost.innerHTML = [
    column('HOME', [
      { label: '首页', url: '/' },
      { label: '最近更新', url: '/recent' },
      { label: '站点公告', url: '/notice' }
    ]),
    column('ARTICLES', [{ label: '全部文章', url: '/articles' }].concat(categories)),

    column('NOTES', [
      { label: '碎碎念', url: '/notes' }
    ]),
    column('ARCHIVE', years),

    column('SPECIAL', specials.length
      ? specials.map((item) => ({ label: item.name || item.label, url: item.url || '/' }))
      : [{ label: '专题整理中', url: '/topics' }]),
    column('ABOUT', [
      { label: '关于我', url: '/about' },
      { label: '友链', url: '/links' },
      { label: '联系', url: '/about#contact' },
      { label: 'RSS', url: rssUrl, isNew: true }
    ])
  ].join('');
}

function open() {
  if (!overlay || isOpen) return;
  isOpen = true;
  overlay.classList.add('is-open');
  overlay.setAttribute('aria-hidden', 'false');
  if (trigger) trigger.setAttribute('aria-expanded', 'true');

  MotionKit.stagger(qsa('.menu-column', overlay), { step: 60, mode: 'in' });
  const closeBtn = qs('.menu-close', overlay);
  if (closeBtn) closeBtn.focus();
}

function close() {
  if (!overlay || !isOpen) return;
  isOpen = false;

  MotionKit.stagger(qsa('.menu-column', overlay), { step: 30, mode: 'out', reverse: true });
  overlay.classList.remove('is-open');
  overlay.setAttribute('aria-hidden', 'true');
  if (trigger) {
    trigger.setAttribute('aria-expanded', 'false');
    trigger.focus();
  }
}

export function initMenu() {
  overlay = document.getElementById('menuOverlay');
  // v2：触发器从顶栏菱形按钮换成左栏「全部栏目」文字项。
  // 用 button 而非设计稿的 a href="#"，既不会被 router 的 a[data-link] 拦截，语义也更准。
  trigger = document.getElementById('menuEntry');
  columnsHost = document.getElementById('menuColumns');
  if (!overlay || !trigger) return;

  buildColumns(store.getState());
  store.subscribe((state) => {
    if (state.categories || state.site) buildColumns(state);
  });

  trigger.addEventListener('click', () => {
    if (isOpen) close(); else open();
  });

  const closeBtn = document.getElementById('menuClose');
  if (closeBtn) closeBtn.addEventListener('click', close);

  overlay.addEventListener('click', (event) => {
    if (event.target === overlay || event.target.classList.contains('menu-columns')) close();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isOpen) close();
  });

  if (columnsHost) {
    columnsHost.addEventListener('click', (event) => {
      const link = event.target.closest ? event.target.closest('a[data-link]') : null;
      if (link) close();
    });
  }
}

export default { initMenu, open, close };
