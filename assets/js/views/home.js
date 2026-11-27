/* views/home.js · 首页 */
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
  // v2：分类筛选已常驻在右栏 CATEGORY widget，中栏不再放一份重复入口
  const state = { page: 1, pageData: null, site: {}, destroyed: false };
  let cleanups = [];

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
    state.pageData = await api.get('/api/articles', { page: state.page, pageSize: 10 });
  }

  function paint() {
    const host = document.getElementById('homeList');
    if (!host || state.destroyed) return;
    host.innerHTML = state.pageData.list.map(card).join('') || '<p class="muted">还没有文章。</p>';
    const pagerHost = document.getElementById('homePager');
    if (pagerHost) pagerHost.innerHTML = pager();
    MotionKit.observeList(host.querySelectorAll('.post'), { batch: 8, step: 70 });
  }

  return {
    async render() {
      const config = await api.get('/api/site/config');
      state.site = config.site || {};
      await fetchPage();
      const intro = state.site.introZh
        || '这里存放一些不成体系的记录：工作、读书、路上，以及偶尔的胡思乱想。';
      return '<section class="home-view">'
        + '<div class="hero-tag en-label">HALLO WORLD</div>'
        + '<h2 class="hero-title">不思議と出逢う、<br>夢を見た。</h2>'
        + `<p class="hero-sub">${escapeHtml(intro)}</p>`
        + '<div class="post-list" id="homeList"></div>'
        + '<div id="homePager"></div>'
        + '</section>';
    },
    mount() {
      const pagerHost = document.getElementById('homePager');
      const onClickPage = (event) => {
        const btn = event.target.closest ? event.target.closest('[data-page]') : null;
        if (!btn) return;
        state.page = Number(btn.getAttribute('data-page')) || 1;
        fetchPage().then(() => {
          paint();
          MotionKit.stagger(document.querySelectorAll('#homeList .post'), { step: 70 });
        });
      };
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
