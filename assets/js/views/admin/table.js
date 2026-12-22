import { escapeHtml } from '../../dom.js';
import { pagerHtml } from '../../pagination.js';

const PAGE_SIZE = 20;

export function createTable(list, fields, renderRows, query) {
  const byId = new Map();
  const index = list.map((item) => {
    byId.set(String(item.id), item);
    return { item, text: fields(item).join('\n').toLowerCase() };
  });
  let keyword = String(query.q || '');
  let page = Math.max(1, Math.floor(Number(query.page)) || 1);
  let matches = index;
  let pages = 0;
  let timer = null;

  function filter() {
    const key = keyword.trim().toLowerCase();
    matches = key ? index.filter((row) => row.text.includes(key)) : index;
    pages = Math.ceil(matches.length / PAGE_SIZE);
    page = Math.min(page, pages || 1);
  }

  function rows() {
    const offset = (page - 1) * PAGE_SIZE;
    if (!matches.length && keyword.trim()) {
      return '<tr><td class="table-empty" colspan="8">没有匹配的记录</td></tr>';
    }
    return renderRows(matches.slice(offset, offset + PAGE_SIZE).map((row) => row.item));
  }

  function count() {
    return `${matches.length} / ${list.length} 条`;
  }

  function params() {
    const next = { ...query };
    if (keyword.trim()) next.q = keyword;
    else delete next.q;
    if (page > 1) next.page = page;
    else delete next.page;
    return next;
  }

  function mount() {
    const input = document.getElementById('tableSearch');
    const pager = document.getElementById('tablePager');
    const body = document.getElementById('tableBody');
    const counter = document.getElementById('tableCount');
    function syncUrl() {
      const url = new URL(location.href);
      url.search = new URLSearchParams(params());
      if (url.href !== location.href) history.replaceState(history.state, '', url);
    }
    function paint() {
      body.innerHTML = rows();
      counter.textContent = count();
      pager.innerHTML = pagerHtml({ page, pages });
      syncUrl();
    }
    function search() {
      clearTimeout(timer);
      if (keyword === input.value) return;
      keyword = input.value;
      page = 1;
      filter();
      paint();
    }
    function schedule(event) {
      clearTimeout(timer);
      if (!event.isComposing) timer = setTimeout(search, 150);
    }
    input.addEventListener('input', schedule);
    input.addEventListener('compositionend', schedule);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) search();
    });
    pager.addEventListener('click', (event) => {
      const button = event.target.closest('[data-page]');
      if (!button) return;
      if (keyword !== input.value) return search();
      const next = Number(button.dataset.page);
      if (page === next) return;
      page = next;
      paint();
      input.scrollIntoView({ block: 'nearest' });
    });
    syncUrl();
  }

  filter();
  return {
    rows, params, mount,
    find: (id) => byId.get(String(id)),
    toolbar: () => '<div class="table-tools">'
      + `<input id="tableSearch" type="search" aria-label="搜索当前列表" placeholder="搜索当前列表" value="${escapeHtml(keyword)}">`
      + `<span id="tableCount" class="muted" aria-live="polite">${count()}</span></div>`,
    pager: () => `<div id="tablePager">${pagerHtml({ page, pages })}</div>`,
    destroy() { clearTimeout(timer); }
  };
}

export function emptyRow(colspan, text) {
  return `<tr><td class="table-empty" colspan="${colspan}">${escapeHtml(text)}</td></tr>`;
}

export function statusTag(status) {
  const map = {
    published: ['已发布', 'ok'],
    draft: ['草稿', 'muted'],
    pending: ['待审核', 'warn'],
    approved: ['已通过', 'ok'],
    rejected: ['已拒绝', 'bad'],
    spam: ['垃圾', 'bad']
  };
  const pair = map[status] || [status, 'muted'];
  return `<span class="tag tag--${pair[1]}">${escapeHtml(pair[0])}</span>`;
}

export function fillForm(values) {
  Object.entries(values).forEach(([id, value]) => {
    const input = document.getElementById(id);
    if (input) input.value = value ?? '';
  });
}

export function tableAction(action, handler) {
  document.getElementById('tableBody').addEventListener('click', (event) => {
    const button = event.target.closest(`[data-${action}]`);
    if (button) handler(button);
  });
}
