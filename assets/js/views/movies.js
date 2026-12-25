import api from '../api.js';
import { escapeHtml as esc } from '../dom.js';

export function movieStyles() {
  if (document.getElementById('movieStyles')) return;
  const link = document.createElement('link');
  link.id = 'movieStyles';
  link.rel = 'stylesheet';
  link.href = '/assets/css/movies.css';
  document.head.appendChild(link);
}

export const credit = `<p class="film-credit">影视资料与图片来源：<a href="https://www.themoviedb.org/" target="_blank" rel="noopener noreferrer">TMDB</a></p>`;

export function cover(item) {
  const valid = /^https:\/\/image\.tmdb\.org\/t\/p\/(?:original|w(?:92|154|185|342|500|780))\/[\w-]+\.(?:jpg|jpeg|webp|png)$/.test(item.poster);
  const image = valid ? `<img alt="" loading="lazy" referrerpolicy="no-referrer" src="${esc(item.poster)}">` : '';
  return `<span class="film-print"><span>暂无海报</span>${image}</span>`;
}

function detail(item, category) {
  if (!item) return '<p class="film-empty">这一栏还没有观影记录。</p>';
  const facts = [['年份', item.year], ['类型', item.genre], [item.tmdbType === 'tv' ? '主创' : '导演', item.director], ['主演', item.actors]]
    .filter(pair => pair[1]).map(([key, value]) => `<dt>${key}</dt><dd>${esc(value)}</dd>`).join('');
  const article = item.article ? `<a href="${esc(item.article.url)}" data-link>阅读随笔 · ${esc(item.article.title)} →</a>` : '';
  return `<div class="film-ticket">${cover(item)}<div>
    <small>${esc(category.name)}　/　${item.watched ? `${esc(item.watched)} 看过` : '已看 · 日期未记'}</small>
    <h3>${esc(item.title)}</h3>${['movie', 'tv'].includes(item.tmdbType) && /^[1-9]\d{0,9}$/.test(item.tmdbId) ? `<a href="https://www.themoviedb.org/${item.tmdbType}/${item.tmdbId}" target="_blank" rel="noopener noreferrer">TMDB · ${item.tmdbType === 'tv' ? '剧集' : '电影'}</a>${item.rating ? ` <strong>${esc(item.rating)} / 10</strong>` : ''}` : ''}
    <dl>${facts}</dl></div>
    <div class="film-synopsis">${item.summary ? `<p>${esc(item.summary)}</p>` : ''}${article}</div></div>`;
}

const EXPAND_MS = 380;
const SWAP_MS = 160;

export default async function createMovies() {
  movieStyles();
  const { items, categories } = await api.get('/api/movies');
  items.sort((a, b) => b.watched.localeCompare(a.watched));
  let root;
  let filter = '';
  let selectedId = items.length ? items[0].id : null;
  let detailRow = null;
  let seq = 0;
  let resizeObserver = null;
  let resizeTimer = null;

  const byId = id => items.find(item => item.id === id);
  const categoryOf = item => categories.find(c => c.id === item?.category);
  const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const cardById = id => Array.from(root.querySelectorAll('.film-grid [data-film]'))
    .find(btn => btn.dataset.film === String(id));

  function syncCards() {
    root.querySelectorAll('.film-grid [data-film]').forEach(btn => {
      const active = btn.dataset.film === String(selectedId);
      btn.setAttribute('aria-pressed', String(active));
      btn.setAttribute('aria-expanded', String(active));
    });
    root.querySelector('.film-grid').classList.toggle('is-focused', Boolean(selectedId));
  }

  // 按卡片视觉行计算：详情行应插入到所选卡片所在行的下一行
  function cardTops() {
    const cards = Array.from(root.querySelectorAll('.film-grid [data-film]'));
    return [...new Set(cards.map(card => Math.round(card.offsetTop)))].sort((a, b) => a - b);
  }

  function detailRowFor(button) {
    const tops = cardTops();
    const idx = Math.max(0, tops.indexOf(Math.round(button.offsetTop)));
    const rowsBeforeDetail = detailRow
      ? tops.filter(top => top < Math.round(detailRow.offsetTop)).length
      : tops.length;
    const cleanRow = idx < rowsBeforeDetail ? idx + 1 : idx;
    return Math.max(2, cleanRow + 1);
  }

  function isSameRowAsDetail(button) {
    if (!detailRow) return false;
    const tops = cardTops();
    const rowsBeforeDetail = tops.filter(top => top < Math.round(detailRow.offsetTop)).length;
    return tops.indexOf(Math.round(button.offsetTop)) === rowsBeforeDetail - 1;
  }

  function openDetail(item, row) {
    const node = document.createElement('div');
    node.className = 'film-detail-row';
    node.style.gridRow = String(row);
    node.dataset.row = String(row);
    node.setAttribute('aria-label', '观影详情');
    node.setAttribute('aria-live', 'polite');
    node.innerHTML = `<div class="film-detail-clip"><div class="film-detail-inner">${detail(item, categoryOf(item))}</div></div>`;
    root.querySelector('.film-grid').appendChild(node);
    detailRow = node;
    void node.offsetWidth;
    node.classList.add('is-open');
    return node;
  }

  function closeDetail() {
    if (!detailRow) return Promise.resolve();
    const node = detailRow;
    detailRow = null;
    if (reduced()) {
      node.remove();
      return Promise.resolve();
    }
    node.classList.remove('is-open');
    node.classList.add('is-closing');
    return new Promise(resolve => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        node.removeEventListener('transitionend', onEnd);
        clearTimeout(timer);
        node.remove();
        resolve();
      };
      const onEnd = event => {
        if (event.target === node && event.propertyName === 'grid-template-rows') finish();
      };
      node.addEventListener('transitionend', onEnd);
      const timer = setTimeout(finish, EXPAND_MS + 120);
    });
  }

  // 同一行内切换卡片：只淡出淡入内容，不收起整行
  function swapDetail(item) {
    const inner = detailRow?.querySelector('.film-detail-inner');
    if (!inner) return;
    detailRow.classList.add('is-swapping');
    setTimeout(() => {
      if (!detailRow || detailRow.querySelector('.film-detail-inner') !== inner) return;
      inner.innerHTML = detail(item, categoryOf(item));
      detailRow.classList.remove('is-swapping');
    }, reduced() ? 0 : SWAP_MS);
  }

  async function choose(item, button) {
    const token = ++seq;
    if (selectedId === item.id) {
      selectedId = null;
      syncCards();
      await closeDetail();
      return;
    }
    selectedId = item.id;
    syncCards();
    if (isSameRowAsDetail(button)) {
      swapDetail(item);
      return;
    }
    await closeDetail();
    if (token !== seq || !button.isConnected) return;
    const node = openDetail(item, detailRowFor(button));
    setTimeout(() => {
      if (token !== seq || detailRow !== node) return;
      node.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'nearest' });
    }, reduced() ? 0 : EXPAND_MS * 0.55);
  }

  function draw() {
    seq += 1;
    const visible = items.filter(item => !filter || item.category === filter);
    const tabs = [{ id: '', name: '全部' }, ...categories].map(c =>
      `<button type="button" data-category="${esc(c.id)}" aria-pressed="${filter === c.id}">${esc(c.name)}</button>`).join('');
    const cards = visible.map(item => {
      const date = item.watched || item.year || '已看';
      return `<button type="button" data-film="${esc(item.id)}" aria-pressed="false" aria-expanded="false" aria-label="${esc(item.title)} · ${esc(date)}">
        <span class="film-card-cover">${cover(item)}<span class="film-card-name">${esc(item.title)}</span></span>
        <small>${esc(date)}</small></button>`;
    }).join('');
    root.querySelector('.film-tabs').innerHTML = tabs;
    const grid = root.querySelector('.film-grid');
    grid.classList.remove('is-focused');
    detailRow = null;
    grid.innerHTML = cards;
    selectedId = visible.length ? visible[0].id : null;
    syncCards();
    if (selectedId) {
      const first = grid.querySelector('[data-film]');
      if (first) openDetail(byId(selectedId), detailRowFor(first));
    }
  }

  function onResize() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!detailRow || !selectedId) return;
      const card = cardById(selectedId);
      if (!card) return;
      const row = detailRowFor(card);
      if (Number(detailRow.dataset.row) !== row) {
        detailRow.style.gridRow = String(row);
        detailRow.dataset.row = String(row);
      }
    }, 120);
  }

  function click(event) {
    const tab = event.target.closest('[data-category]');
    if (tab && root.contains(tab)) {
      filter = tab.dataset.category;
      draw();
      root.querySelector('.film-tabs [aria-pressed="true"]')?.focus({ preventScroll: true });
      return;
    }
    const card = event.target.closest('.film-grid [data-film]');
    if (!card || !root.contains(card)) return;
    const item = byId(card.dataset.film);
    if (item) choose(item, card);
  }

  function failed(event) {
    if (event.target.matches('img')) event.target.remove();
  }

  return {
    render: () => `<section class="film-journal"><h2 class="page-title">CINEMA</h2>
      <p class="page-sub">影视库 · 我看过的 ${items.length} 部作品</p>
      <div class="film-tabs" role="group" aria-label="按分类筛选"></div>
      <div class="film-grid"></div>${credit}</section>`,
    mount() {
      root = document.querySelector('.film-journal');
      root.addEventListener('error', failed, true);
      root.addEventListener('click', click);
      draw();
      const grid = root.querySelector('.film-grid');
      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(onResize);
        resizeObserver.observe(grid);
      } else {
        window.addEventListener('resize', onResize);
      }
    },
    destroy() {
      seq += 1;
      clearTimeout(resizeTimer);
      resizeObserver?.disconnect();
      window.removeEventListener('resize', onResize);
      root?.removeEventListener('click', click);
      root?.removeEventListener('error', failed, true);
    }
  };
}
