import api from '../api.js';
import MotionKit from '../motion.js';
import { escapeHtml } from '../dom.js';
import createMasonry from '../components/masonry.js';

function cardHtml(item) {
  const id = Number(item.id) || 0;
  const name = escapeHtml(item.name);
  const posterImage = item.coverUrl
    ? `<img src="${escapeHtml(item.coverUrl)}" alt="${name}" loading="lazy" data-cover>`
    : '';

  return '<article class="game-card" data-id="' + id + '">'
    + '<button class="game-poster" type="button" data-poster aria-expanded="false" '
    + `aria-label="${name} · 查看游戏信息">`
    + `<span class="game-poster__frame">${posterImage}</span>`
    + '</button>'
    + '</article>';
}

function emptyHtml(message) {
  return `<p class="game-empty">${escapeHtml(message)}</p>`;
}

export default async function createGameTopics() {
  let items = [];
  let error = '';
  try {
    const data = await api.get('/api/games');
    items = Array.isArray(data) ? data : [];
  } catch (err) {
    error = err.message || '游戏记录加载失败';
  }

  let engine = null;
  let disposeObserve = null;

  return {
    render() {
      const notice = error
        ? emptyHtml(error)
        : (items.length ? '' : emptyHtml('还没有游戏记录'));
      return '<section class="game-topics-view">'
        + '<h2 class="page-title">GAME</h2>'
        + '<p class="page-sub">游戏记录 · 海报墙</p>'
        + '<a class="game-back" href="/topics" data-link>返回专题</a>'
        + notice
        + '<div class="game-masonry" id="gameMasonry"></div>'
        + '</section>';
    },

    mount() {
      if (!items.length) return;
      const host = document.getElementById('gameMasonry');
      if (!host) return;
      engine = createMasonry(host);
      engine.setItems(items, cardHtml);
      disposeObserve = MotionKit.observeList(host.querySelectorAll('.game-card'), { batch: 8, step: 70 });
    },

    destroy() {
      if (disposeObserve) disposeObserve();
      disposeObserve = null;
      if (engine) engine.destroy();
      engine = null;
    }
  };
}
