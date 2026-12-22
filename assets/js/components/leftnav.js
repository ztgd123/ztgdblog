
import api from '../api.js';
import * as store from '../store.js';
import { qsa } from '../dom.js';

const FALLBACK = '→';




const counts = {
  home: '01',
  articles: FALLBACK,
  notes: FALLBACK,
  categories: FALLBACK,
  archive: FALLBACK,
  about: FALLBACK,
  links: FALLBACK
};

let navLinks = [];

function setCount(name, value) {
  if (!navLinks.length) return;
  const host = document.querySelector(`#lnMenu [data-count="${name}"]`);
  
  if (host && host.textContent !== value) host.textContent = value;
}

function renderCounts(state) {
  const categories = (state && state.categories) || [];
  
  counts.categories = categories.length ? String(categories.length) : FALLBACK;
  Object.keys(counts).forEach((name) => setCount(name, counts[name]));
}






function syncNav(routePath) {
  const path = String(routePath || '/');
  navLinks.forEach((link) => {
    const nav = link.getAttribute('data-nav');
    let active = false;
    if (nav === 'home') active = path === '/';
    else if (nav === 'articles') {
      active = path.indexOf('/articles') === 0 || path.indexOf('/category') === 0
        || path.indexOf('/tag') === 0 || /^\/\d{4}\//.test(path);
    } else if (nav === 'notes') active = path.indexOf('/notes') === 0;
    else if (nav === 'categories') active = path.indexOf('/category') === 0;
    else if (nav === 'archive') active = path.indexOf('/archive') === 0;
    else if (nav === 'about') active = path.indexOf('/about') === 0 || path.indexOf('/links') === 0;
    else if (nav === 'links') active = path.indexOf('/links') === 0;

    link.classList.toggle('is-active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
}

function sumCounts(rows) {
  if (!Array.isArray(rows) || !rows.length) return null;
  return rows.reduce((total, row) => total + (Number(row && row.count) || 0), 0);
}

function archiveRange(rows) {
  if (!Array.isArray(rows)) return null;
  const years = rows
    .map((row) => Number(row && row.year))
    .filter((year) => Number.isFinite(year) && year >= 1000);
  if (!years.length) return null;
  
  const min = Math.min.apply(null, years);
  const max = Math.max.apply(null, years);
  return `${String(min).slice(-2)}—${String(max).slice(-2)}`;
}







function loadNavStats(initialStats) {
  Promise.all(initialStats || [
    api.get('/api/articles', { pageSize: 1 }).catch(() => null),
    api.get('/api/notes/stats').catch(() => null),
    api.get('/api/archive/years').catch(() => null)
  ]).then((results) => {
    const articles = results[0];
    const notesTotal = sumCounts(results[1]);
    const range = archiveRange(results[2]);

    if (articles && Number.isFinite(Number(articles.total))) {
      counts.articles = String(Number(articles.total));
    }
    if (notesTotal !== null) counts.notes = String(notesTotal);
    if (range !== null) counts.archive = range;

    renderCounts(store.getState());
  }).catch(() => {
    
    renderCounts(store.getState());
  });
}

export function initLeftNav(initialStats) {
  navLinks = qsa('#lnMenu a[data-nav]');
  renderCounts(store.getState());
  syncNav(store.getState().route.path);

  store.subscribe((state) => {
    if (state.route && state.route.path) syncNav(state.route.path);
    
    if (state.categories) renderCounts(state);
  });

  loadNavStats(initialStats);
}

export default { initLeftNav };
