export function pageWindow(page, pages) {
  const total = Number(pages);
  if (!Number.isSafeInteger(total) || total <= 1) return [];
  if (total <= 9) return Array.from({ length: total }, (_, i) => i + 1);
  const current = Math.min(total, Math.max(1, Number(page) || 1));
  const start = Math.max(2, current - 2);
  const end = Math.min(total - 1, current + 2);
  const result = [1];
  if (start > 2) result.push(null);
  for (let i = start; i <= end; i += 1) result.push(i);
  if (end < total - 1) result.push(null);
  result.push(total);
  return result;
}

export function pagerHtml({ page, pages }) {
  const links = pageWindow(page, pages);
  if (!links.length) return '';
  function button(n, label) {
    const active = n === Number(page);
    return `<button type="button" class="chip${active ? ' is-active' : ''}" data-page="${n}"`
      + (active ? ' aria-current="page"' : '')
      + (label ? ` aria-label="${label}"` : '')
      + `>${label ? (n < page ? '‹' : '›') : n}</button>`;
  }
  return '<nav class="pager" aria-label="分页">'
    + (page > 1 ? button(Number(page) - 1, '上一页') : '')
    + links.map((n) => n ? button(n) : '<span aria-hidden="true">…</span>').join('')
    + (page < pages ? button(Number(page) + 1, '下一页') : '')
    + '</nav>';
}

export function bindPager(host, state, load, paint) {
  let pending = null;
  async function onPage(event) {
    const button = event.target.closest('[data-page]');
    if (!button) return;
    const page = Number(button.dataset.page);
    if (pending && pending.page === page) return;
    if (pending) pending.controller.abort();
    pending = null;
    host.removeAttribute('aria-busy');
    host.querySelector('[role="alert"]')?.remove();
    if (page === Number(state.pageData.page)) return;
    const controller = new AbortController();
    pending = { page, controller };
    host.setAttribute('aria-busy', 'true');
    try {
      const data = await load(page, controller.signal);
      if (controller.signal.aborted) return;
      state.pageData = data;
      paint();
      host.closest('section')?.scrollIntoView({ block: 'start' });
    } catch (err) {
      if (controller.signal.aborted) return;
      const message = document.createElement('p');
      message.setAttribute('role', 'alert');
      message.textContent = err.message || '加载失败，请重试';
      host.appendChild(message);
    } finally {
      if (!controller.signal.aborted) {
        pending = null;
        host.removeAttribute('aria-busy');
      }
    }
  }
  host.addEventListener('click', onPage);
  return () => {
    if (pending) pending.controller.abort();
    host.removeEventListener('click', onPage);
  };
}
