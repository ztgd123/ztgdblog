/* components/rails.js · v2 常驻右栏（常规页：简介 → 标签 → 分类 → NOW READING） */
import * as store from '../store.js';
import { escapeHtml } from '../dom.js';

/* 文章页右栏会被 toc.js 整块切成 TOC/RELATED/PROGRESS。
   这里加 has-toc 守卫：config 请求晚于文章渲染到达时，store 更新不得把 TOC 冲掉。
   离开文章页后 toc.js 会还原保存的宿主 HTML，右栏自然回到常驻内容。 */
function hasToc() {
  return document.body.classList.contains('has-toc');
}

function renderProfile(site) {
  const host = document.getElementById('railProfile');
  if (!host) return;
  const config = site || {};
  // 纯文字简介：v2 头像全站仅一枚（左栏），右栏不再放第二张圆形图像
  host.innerHTML = '<b>' + escapeHtml(config.siteName || 'ZTGD') + '</b>'
    + '<small>' + escapeHtml(config.siteNameSub || 'WEB 切图仔 · ATELIER KEEPER') + '</small>'
    + '<p>' + escapeHtml(config.introZh || '前端切图仔，记录工作、读书与路上。') + '</p>';
}

function renderCloud(tags) {
  const host = document.getElementById('railCloud');
  if (!host) return;
  host.innerHTML = (tags || []).slice(0, 12).map((tag) => (
    `<span class="tag-chip"><a href="/tag/${encodeURIComponent(tag.slug)}" data-link>${escapeHtml(tag.name)}</a></span>`
  )).join('');
}

function renderCats(categories) {
  const host = document.getElementById('railCats');
  if (!host) return;
  host.innerHTML = (categories || []).slice(0, 5).map((item) => (
    `<li><a href="/category/${encodeURIComponent(item.slug)}" data-link>`
    + `${escapeHtml(item.name)} <em>${Number(item.count) || 0}</em></a></li>`
  )).join('');
}

function renderNow(site) {
  const host = document.getElementById('railNow');
  if (!host) return;
  let book = (site && site.nowReading) || {};
  // 后台可能以 JSON 字符串形式存 nowReading，兼容两种形态，避免整栏出现 [object Object]
  if (typeof book === 'string') {
    try { book = JSON.parse(book); } catch (err) { book = null; }
  }
  book = book || {};
  host.innerHTML = '<span class="en-label">NOW READING</span>'
    + `<strong>${escapeHtml(book.title || '等待新的一本书')}</strong>`
    + `<span>${escapeHtml(book.author || '——')}</span>`;
}

function renderAll(state) {
  if (hasToc()) return;
  renderProfile(state.site || {});
  renderCloud(state.tags);
  renderCats(state.categories);
  renderNow(state.site || {});
}

export function initRails() {
  renderAll(store.getState());

  let lastSite = store.getState().site;
  let lastTags = store.getState().tags;
  let lastCategories = store.getState().categories;
  store.subscribe((state) => {
    if (hasToc()) return;
    if (state.site !== lastSite || state.tags !== lastTags || state.categories !== lastCategories) {
      lastSite = state.site;
      lastTags = state.tags;
      lastCategories = state.categories;
      renderAll(state);
    }
  });
}

export default { initRails };
