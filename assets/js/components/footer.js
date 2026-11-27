/* components/footer.js · 页脚文案与备案区 */
import * as store from '../store.js';
import { escapeHtml } from '../dom.js';

function renderBeianFromState(state) {
  const lib = typeof window !== 'undefined' ? window.Beian : null;
  const mount = typeof document !== 'undefined' ? document.getElementById('footerBeian') : null;
  if (!mount || !lib || typeof lib.renderBeian !== 'function') return;

  mount.innerHTML = lib.renderBeian((state && state.site) || {}, escapeHtml);
}

export function initFooter() {

  const lib = typeof window !== 'undefined' ? window.BeijingTime : null;
  const year = String(lib && typeof lib.beijingYear === 'function'
    ? lib.beijingYear()
    : new Date().getUTCFullYear());
  ['menuYear', 'footerYear'].forEach((id) => {
    const node = document.getElementById(id);
    if (node) node.textContent = year;
  });

  store.subscribe((state) => {
    const site = state.site || {};
    const title = document.querySelector('.footer-title');
    if (title && site.siteName) title.textContent = site.siteName;
    const copy = document.querySelector('.footer-copy');
    if (copy && site.footerText) copy.textContent = `© ${year} ZTGD · ${site.footerText}`;
    const menuSite = document.getElementById('menuFooterSite');
    if (menuSite && site.siteName) menuSite.textContent = site.siteName;
    const menuText = document.getElementById('menuFooterText');
    if (menuText && site.footerText) menuText.textContent = site.footerText;
  });

  store.subscribe(renderBeianFromState);

  renderBeianFromState(store.getState());
}

export default { initFooter };
