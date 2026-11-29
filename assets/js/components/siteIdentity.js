
import * as store from '../store.js';
import { qs, escapeHtml } from '../dom.js';

const FALLBACK = {
  siteNameJp: 'ZTGD の小窝',
  siteNameSub: '錬金術士のノート',
  verticalSlogan: '不思議と出逢う、夢を見た。',
  rssUrl: '/rss.xml',
  githubUrl: 'https://github.com/'
};

export function resolveUrl(value, fallback) {
  const raw = value === null || value === undefined ? '' : String(value).trim();
  if (!raw) return fallback;
  if (raw.charAt(0) === '/') return raw;
  if (/^https?:\/\//i.test(raw)) return raw;
  return fallback;
}





export function avatarHtml(site, extraClass) {
  const url = resolveUrl(site && site.avatarUrl, '');
  const inner = url
    ? `<img class="avatar-img" src="${escapeHtml(url)}" alt="">`
    : '<span class="avatar-glyph">錬</span>';
  const className = `avatar${extraClass ? ` ${extraClass}` : ''}`;
  return `<div class="${className}">${inner}</div>`;
}

function setText(selector, value, fallback) {
  const node = qs(selector);
  if (node) node.textContent = value || fallback;
}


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
  
  const isResource = pathname.indexOf('/', 1) === -1
    && /\.(?:xml|json|txt|rss|atom|pdf)$/i.test(pathname);
  if (!isResource) node.setAttribute('data-link', '');
}

function apply(site) {
  const config = site || {};
  
  setText('.ln-site-jp', config.siteNameJp, FALLBACK.siteNameJp);
  setText('.ln-site-sub', config.siteNameSub, FALLBACK.siteNameSub);
  setText('.ln-vertical', config.verticalSlogan, FALLBACK.verticalSlogan);

  
  
  const avatar = document.getElementById('lnAvatar');
  if (avatar) {
    const url = resolveUrl(config.avatarUrl, '');
    avatar.innerHTML = url
      ? `<img class="avatar-img" src="${escapeHtml(url)}" alt="">`
      : '<span class="avatar-glyph">錬</span>';
  }

  syncAnchor('[data-rail="rss"]', config.rssUrl, FALLBACK.rssUrl);
  syncAnchor('[data-rail="github"]', config.githubUrl, FALLBACK.githubUrl);
}

export function initSiteIdentity() {
  apply(store.getState().site);
  
  let lastSite = store.getState().site;
  store.subscribe((state) => {
    if (state.site === lastSite) return;
    lastSite = state.site;
    apply(lastSite);
  });
}

export default { initSiteIdentity, resolveUrl, avatarHtml };
