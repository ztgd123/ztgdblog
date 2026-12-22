
import api from '../api.js';
import { escapeHtml } from '../dom.js';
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

let timer = null;
let controller = null;

function cancelSearch() {
  clearTimeout(timer);
  if (controller) controller.abort();
  controller = null;
}

function doSearch(event) {
  cancelSearch();
  const q = input.value.trim();
  if (!q || event.isComposing) {
    results.textContent = '';
    return;
  }
  results.textContent = '搜索中…';
  timer = setTimeout(async () => {
    const task = new AbortController();
    controller = task;
    try {
      const data = await api.get('/api/search', { q }, task.signal);
      if (!task.signal.aborted) render(data);
    } catch (err) {
      if (!task.signal.aborted) results.textContent = err.message;
    } finally {
      if (controller === task) controller = null;
    }
  }, 180);
}

function open() {
  if (!panel || isOpen) return;
  isOpen = true;
  panel.classList.add('is-open');
  panel.setAttribute('aria-hidden', 'false');
  if (input) {
    input.value = '';
    timer = setTimeout(() => input.focus(), 40);
  }
  render(null);
}

function close() {
  if (!panel || !isOpen) return;
  cancelSearch();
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
  if (!panel || !trigger || !results) return;

  if (trigger && !trigger.innerHTML.trim()) trigger.innerHTML = icon('search', 18);
  trigger.addEventListener('click', open);

  const closeBtn = document.getElementById('searchClose');
  if (closeBtn) closeBtn.addEventListener('click', close);
  if (input) {
    input.addEventListener('input', doSearch);
    input.addEventListener('compositionend', doSearch);
  }

  panel.addEventListener('click', (event) => {
    if (event.target === panel) close();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isOpen) close();

    // 为什么预览层打开时禁用 /：预览层 z-index 1300 在最上层，此时打开搜索面板会被盖住还会抢焦点。
    if (event.key === '/' && !isOpen && !event.isComposing && !event.ctrlKey && !event.metaKey && !event.altKey
      && !document.activeElement?.matches('input, textarea, select') && !document.activeElement?.isContentEditable
      && !document.querySelector('.img-preview.is-open')) {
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
