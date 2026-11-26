/* views/home.js · 首页：欢迎语 + 分类原地筛选(M08) + 文章流(M07) + 分页 */
import api from '../api.js';
import { escapeHtml, formatDotDate } from '../dom.js';
import MotionKit from '../motion.js';

function card(post) {
  const tags = (post.tags || []).map((tag) => `<span class="chip">${escapeHtml(tag.name)}</span>`).join('');
  return `<article class="post" data-post-id="${post.id}">`
    + `<div class="post-date">${escapeHtml(formatDotDate(post.publishedAt))}</div>`
    + `<h3><a href="${escapeHtml(post.url)}" data-link>${escapeHtml(post.title)}</a></h3>`
    + `<p>${escapeHtml(post.summary || '')}</p>`
    + '<div class="meta">'
    + (post.category ? `<span class="chip">${escapeHtml(post.category.name)}</span>` : '')
    + tags
    + `<span>${post.wordCount} 字</span><span>${post.readingMinutes} 分钟</span>`
    + `<span>${post.viewCount} 阅读</span><span>${post.commentCount} 评论</span>`
    + '</div></article>';
}

export default function createHome() {
  const state = { page: 1, category: '', pageData: null, categories: [], site: {}, destroyed: false };
  let cleanups = [];

  function chips() {
    const all = '<button class="chip" data-cat="" type="button">ALL</button>';
    const rest = state.categories.map((item) => (
      `<button class="chip" data-cat="${escapeHtml(item.slug)}" type="button">${escapeHtml(item.name)}</button>`
    )).join('');
    return all + rest;
  }

  function pager() {
    const p = state.pageData;
    if (!p || p.pages <= 1) return '';
    let html = '<div class="pager">';
    for (let i = 1; i <= p.pages; i += 1) {
      html += `<button type="button" class="chip${i === p.page ? ' is-active' : ''}" data-page="${i}">${i}</button>`;
    }
    if (p.page < p.pages) html += `<button type="button" class="chip" data-page="${p.page + 1}">›</button>`;
    return `${html}</div>`;
  }

  async function fetchPage() {
    const query = { page: state.page, pageSize: 10 };
    if (state.category) query.categorySlug = state.category;
    state.pageData = await api.get('/api/articles', query);
  }

  function paint() {
    const host = document.getElementById('homeList');
    if (!host || state.destroyed) return;
    host.innerHTML = state.pageData.list.map(card).join('') || '<p class="muted">还没有文章。</p>';
    const pagerHost = document.getElementById('homePager');
    if (pagerHost) pagerHost.innerHTML = pager();
    MotionKit.observeList(host.querySelectorAll('.post'), { batch: 8, step: 70 });
  }

  async function switchCategory(slug) {
    if (state.destroyed) return;
    const old = document.querySelectorAll('#homeList .post');
    await MotionKit.fadeOut(old, 160);
    if (state.destroyed) return;
    state.category = slug;
    state.page = 1;
    document.querySelectorAll('#homeFilters .chip').forEach((node) => {
      node.classList.toggle('is-active', node.getAttribute('data-cat') === slug);
    });
    await fetchPage();
    if (state.destroyed) return;
    paint();
    // M08 第二步：新项按 M07 逐项 70ms 入场
    MotionKit.stagger(document.querySelectorAll('#homeList .post'), { step: 70, mode: 'in' });
  }

  return {
    async render() {
      const config = await api.get('/api/site/config');
      state.categories = config.categories || [];
      state.site = config.site || {};
      await fetchPage();
      const site = state.site;
      const intro = site.introZh || '这里存放一些不成体系的记录：工作、读书、路上，以及偶尔的胡思乱想。';
      return '<section class="home-view">'
        + '<div class="hero-tag en-label">WELCOME TO THE ATELIER</div>'
        + '<h2 class="hero-title">不思議と出逢う、<br>夢を見た。</h2>'
        + `<p class="hero-sub">${escapeHtml(intro)}</p>`
        + `<div class="filters" id="homeFilters">${chips()}</div>`
        + '<div class="post-list" id="homeList"></div>'
        + '<div id="homePager"></div>'
        + '</section>';
    },
    mount() {
      const filters = document.getElementById('homeFilters');
      const pagerHost = document.getElementById('homePager');
      const onClickFilter = (event) => {
        const btn = event.target.closest ? event.target.closest('[data-cat]') : null;
        if (btn) switchCategory(btn.getAttribute('data-cat'));
      };
      const onClickPage = (event) => {
        const btn = event.target.closest ? event.target.closest('[data-page]') : null;
        if (!btn) return;
        state.page = Number(btn.getAttribute('data-page')) || 1;
        fetchPage().then(() => {
          paint();
          MotionKit.stagger(document.querySelectorAll('#homeList .post'), { step: 70 });
        });
      };
      if (filters) {
        filters.addEventListener('click', onClickFilter);
        cleanups.push(() => filters.removeEventListener('click', onClickFilter));
      }
      if (pagerHost) {
        pagerHost.addEventListener('click', onClickPage);
        cleanups.push(() => pagerHost.removeEventListener('click', onClickPage));
      }
      paint();
    },
    destroy() {
      state.destroyed = true;
      cleanups.forEach((fn) => fn());
      cleanups = [];
    }
  };
}
