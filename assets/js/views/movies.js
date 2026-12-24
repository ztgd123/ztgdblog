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

export const credit = `<p class="film-credit">影视资料与图片来源：<a href="https://www.themoviedb.org/" target="_blank" rel="noopener noreferrer">TMDB</a> · This product uses the TMDB API but is not endorsed or certified by TMDB.</p>`;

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

export default async function createMovies() {
  movieStyles();
  const { items, categories } = await api.get('/api/movies');
  items.sort((a, b) => b.watched.localeCompare(a.watched));
  let root;
  let filter = '';
  let selected = items[0];

  function draw() {
    const visible = items.filter(item => !filter || item.category === filter);
    const tabs = [{ id: '', name: '全部' }, ...categories].map(c =>
      `<button type="button" data-category="${esc(c.id)}" aria-pressed="${filter === c.id}">${esc(c.name)}</button>`).join('');
    const cards = visible.map(item => `<button type="button" data-film="${esc(item.id)}" aria-controls="filmDetail" aria-pressed="${item === selected}">
      ${cover(item)}<b>${esc(item.title)}</b><small>${esc(item.watched || item.year || '已看')}</small></button>`).join('');
    root.querySelector('.film-tabs').innerHTML = tabs;
    root.querySelector('.film-grid').innerHTML = cards;
    show();
  }

  function show() {
    root.querySelector('#filmDetail').innerHTML = detail(selected, categories.find(c => c.id === selected?.category));
    root.querySelectorAll('[data-film]').forEach(btn => btn.setAttribute('aria-pressed', String(btn.dataset.film === selected?.id)));
  }

  function click(event) {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-category')) {
      filter = button.dataset.category;
      selected = items.find(item => !filter || item.category === filter);
      draw();
      root.querySelector('.film-tabs [aria-pressed="true"]').focus({ preventScroll: true });
    } else if (button.dataset.film) {
      selected = items.find(item => item.id === button.dataset.film);
      show();
      const panel = root.querySelector('#filmDetail');
      panel.focus({ preventScroll: true });
      panel.scrollIntoView({ block: 'start' });
    }
  }

  function failed(event) {
    if (event.target.matches('img')) event.target.remove();
  }

  return {
    render: () => `<section class="film-journal"><h2 class="page-title">CINEMA</h2>
      <p class="page-sub">影视库 · 我看过的 ${items.length} 部作品</p>
      <div class="film-tabs" role="group" aria-label="按分类筛选"></div>
      <section id="filmDetail" aria-label="观影详情" aria-live="polite" tabindex="-1"></section>
      <div class="film-grid"></div>${credit}</section>`,
    mount() {
      root = document.querySelector('.film-journal');
      root.addEventListener('error', failed, true);
      root.addEventListener('click', click);
      draw();
    },
    destroy() {
      root?.removeEventListener('click', click);
      root?.removeEventListener('error', failed, true);
    }
  };
}
