/* components/searchPanel.js · M18 搜索面板，ESC 关闭，输入即时检索 */
import api from '../api.js';
import { debounce, escapeHtml } from '../dom.js';
import { icon } from '../icons.js';

let panel = null;
let input = null;
let results = null;
let trigger = null;
let isOpen = false;

function render(data) {
  if (!results) return;
  if (!data || !data.hitCount) {
    results.innerHTML = '<div class="search-empty">没有找到相关内容。</div>';
    return;
  }
  const articles = (data.articles || []).map((item) => (
    `<a class="search-result-item" href="${escapeHtml(item.url)}" data-link>`
    + `${escapeHtml(item.title)}<small>${escapeHtml(item.summary || '')}</small></a>`
  ));
  const notes = (data.notes || []).map((item) => (
    `<a class="search-result-item" href="${escapeHtml(item.url)}" data-link>`
    + `${escapeHtml(item.label || '说说')}<small>${escapeHtml(item.excerpt || '')}</small></a>`
  ));
  const tags = (data.tags || []).map((item) => (
    `<a class="search-result-item" href="/tag/${encodeURIComponent(item.slug)}" data-link>`
    + `# ${escapeHtml(item.name)}<small>标签</small></a>`
  ));
  results.innerHTML = articles.concat(notes, tags).join('');
}

const doSearch = debounce(async () => {
  if (!input || !input.value.trim()) {
    render(null);
    return;
  }
  try {
    render(await api.get('/api/search', { q: input.value.trim() }));
  } catch (err) {
    if (results) results.innerHTML = `<div class="search-empty">${escapeHtml(err.message)}</div>`;
  }
}, 180);

function open() {
  if (!panel || isOpen) return;
  isOpen = true;
  panel.classList.add('is-open');
  panel.setAttribute('aria-hidden', 'false');
  if (input) {
    input.value = '';
    setTimeout(() => input.focus(), 40);
  }
  render(null);
}

function close() {
  if (!panel || !isOpen) return;
  isOpen = false;
  panel.classList.remove('is-open');
  panel.setAttribute('aria-hidden', 'true');
  if (trigger) trigger.focus();
}

export function initSearchPanel() {
  panel = document.getElementById('searchPanel');
  input = document.getElementById('searchInput');
  results = document.getElementById('searchResults');
  trigger = document.getElementById('searchTrigger');
  if (!panel || !trigger) return;

  if (trigger && !trigger.innerHTML.trim()) trigger.innerHTML = icon('search', 18);
  trigger.addEventListener('click', open);

  const closeBtn = document.getElementById('searchClose');
  if (closeBtn) closeBtn.addEventListener('click', close);
  if (input) input.addEventListener('input', doSearch);

  panel.addEventListener('click', (event) => {
    if (event.target === panel) close();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isOpen) close();
    // "/" 快捷唤起，输入框聚焦时不抢键
    if (event.key === '/' && !isOpen && document.activeElement !== input) {
      event.preventDefault();
      open();
    }
  });

  if (results) {
    results.addEventListener('click', (event) => {
      const link = event.target.closest ? event.target.closest('a[data-link]') : null;
      if (link) close();
    });
  }
}

export default { initSearchPanel, open, close };
