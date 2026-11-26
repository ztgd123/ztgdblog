/* components/rails.js · 左栏 UPDATE 与右栏标签云 / NOW READING */
import * as store from '../store.js';
import { escapeHtml } from '../dom.js';

function renderUpdates(recent) {
  const host = document.getElementById('railUpdates');
  if (!host) return;
  const items = (recent || []).slice(0, 5);
  host.innerHTML = '<div class="rail-updates-title en-label">UPDATE</div>' + items.map((item) => (
    `<a class="rail-update-item" href="${escapeHtml(item.url)}" data-link>`
    + `<span class="rail-update-date">${escapeHtml(item.date)}</span>`
    + `<span class="rail-update-title">${escapeHtml(item.title)}</span></a>`
  )).join('');
}

function renderCloud(tags) {
  const host = document.getElementById('railCloud');
  if (!host) return;
  host.innerHTML = (tags || []).slice(0, 12).map((tag) => (
    `<a class="chip" href="/tag/${encodeURIComponent(tag.slug)}" data-link>`
    + `${escapeHtml(tag.name)}</a>`
  )).join('');
}

function renderNow(site) {
  const host = document.getElementById('railNow');
  if (!host) return;
  let book = site.nowReading;
  if (typeof book === 'string') {
    try { book = JSON.parse(book); } catch (err) { book = null; }
  }
  book = book || {};
  host.innerHTML = '<div class="en-label" style="margin-bottom:6px">NOW READING</div>'
    + `<strong>${escapeHtml(book.title || '等待新的一本书')}</strong>`
    + `<span>${escapeHtml(book.author || '——')}</span>`;
}

function renderAll(state) {
  renderUpdates(state.recent);
  renderCloud(state.tags);
  renderNow(state.site || {});
}

export function initRails() {
  renderAll(store.getState());
  // 只在数据引用变化时重绘：路由切换的 setState({route}) 不能覆盖视图自己的右栏内容
  let lastRecent = store.getState().recent;
  let lastTags = store.getState().tags;
  let lastSite = store.getState().site;
  store.subscribe((state) => {
    if (state.recent !== lastRecent || state.tags !== lastTags || state.site !== lastSite) {
      lastRecent = state.recent;
      lastTags = state.tags;
      lastSite = state.site;
      renderAll(state);
    }
  });
}

export default { initRails };
