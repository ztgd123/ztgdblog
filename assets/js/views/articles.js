/* views/articles.js · 文章列表 / 分类页 / 标签页共用骨架 */
import api from '../api.js';
import { escapeHtml, formatDotDate } from '../dom.js';
import MotionKit from '../motion.js';

function card(post) {
  return `<article class="post" data-post-id="${post.id}">`
    + `<div class="post-date">${escapeHtml(formatDotDate(post.publishedAt))}</div>`
    + `<h3><a href="${escapeHtml(post.url)}" data-link>${escapeHtml(post.title)}</a></h3>`
    + `<p>${escapeHtml(post.summary || '')}</p>`
    + '<div class="meta">'
    + (post.category ? `<span class="chip">${escapeHtml(post.category.name)}</span>` : '')
    + (post.tags || []).map((tag) => `<span class="chip">${escapeHtml(tag.name)}</span>`).join('')
    + `<span>${post.wordCount} 字</span><span>${post.readingMinutes} 分钟</span>`
    + `<span>${post.viewCount} 阅读</span><span>${post.commentCount} 评论</span>`
    + '</div></article>';
}

export default function createArticles(context) {
  const params = context.params || {};
  const routePath = context.path || '';
  const isCategory = routePath.indexOf('/category/') === 0;
  const isTag = routePath.indexOf('/tag/') === 0;
  const rawSlug = params.slug || params[1] || '';
  let slug = '';
  try { slug = decodeURIComponent(rawSlug); } catch (err) { slug = rawSlug; }

  const state = {
    page: 1,
    pageData: null,
    categories: [],
    title: isCategory ? 'CATEGORY' : (isTag ? 'TAG' : 'ARTICLES'),
    destroyed: false
  };
  let cleanups = [];

  async function fetchPage() {
    const query = { page: state.page, pageSize: 10 };
    if (isCategory) query.categorySlug = slug;
    if (isTag) query.tagSlug = slug;
    state.pageData = await api.get('/api/articles', query);
  }

  function chipsHtml() {
    const all = `<button class="chip${!isCategory && !isTag ? ' is-active' : ''}" data-cat="" type="button">全部 ${state.pageData.total}</button>`;
    return all + state.categories.map((item) => (
      `<button class="chip${isCategory && item.slug === slug ? ' is-active' : ''}" `
      + `data-cat="${escapeHtml(item.slug)}" type="button">${escapeHtml(item.name)} ${item.count}</button>`
    )).join('');
  }

  function pagerHtml() {
    const p = state.pageData;
    if (p.pages <= 1) return '';
    let html = '<div class="pager">';
    for (let i = 1; i <= p.pages; i += 1) {
      html += `<button type="button" class="chip${i === p.page ? ' is-active' : ''}" data-page="${i}">${i}</button>`;
    }
    if (p.page < p.pages) html += `<button type="button" class="chip" data-page="${p.page + 1}">›</button>`;
    return `${html}</div>`;
  }

  function paint() {
    const host = document.getElementById('articleList');
    if (!host || state.destroyed) return;
    host.innerHTML = state.pageData.list.map(card).join('') || '<p class="muted">这里还没有笔记。</p>';
    document.getElementById('articlePager').innerHTML = pagerHtml();
    MotionKit.observeList(host.querySelectorAll('.post'), { batch: 8, step: 70 });
  }

  return {
    async render() {
      const [config] = await Promise.all([api.get('/api/site/config'), fetchPage()]);
      state.categories = config.categories || [];
      const label = isCategory
        ? (state.categories.find((c) => c.slug === slug) || {}).name || slug
        : (isTag ? slug : '');
      return '<section class="articles-view">'
        + `<h2 class="page-title">${escapeHtml(state.title)}</h2>`
        + `<p class="page-sub">${label ? escapeHtml(label) + ' · ' : ''}共 ${state.pageData.total} 篇</p>`
        + `<div class="filters" id="articleFilters">${chipsHtml()}</div>`
        + '<div class="post-list" id="articleList"></div>'
        + '<div id="articlePager"></div>'
        + '</section>';
    },
    mount() {
      const filters = document.getElementById('articleFilters');
      const pagerHost = document.getElementById('articlePager');
      const onFilter = (event) => {
        const btn = event.target.closest ? event.target.closest('[data-cat]') : null;
        if (!btn) return;
        const target = btn.getAttribute('data-cat');
        // 分类 chip 走真实路由（列表页不是原地筛选，原地筛选只在首页）
        if (!target) rawNavigate('/articles');
        else rawNavigate(`/category/${encodeURIComponent(target)}`);
      };
      const onPage = (event) => {
        const btn = event.target.closest ? event.target.closest('[data-page]') : null;
        if (!btn) return;
        state.page = Number(btn.getAttribute('data-page')) || 1;
        fetchPage().then(() => {
          paint();
          MotionKit.stagger(document.querySelectorAll('#articleList .post'), { step: 70 });
        });
      };
      if (filters) {
        filters.addEventListener('click', onFilter);
        cleanups.push(() => filters.removeEventListener('click', onFilter));
      }
      if (pagerHost) {
        pagerHost.addEventListener('click', onPage);
        cleanups.push(() => pagerHost.removeEventListener('click', onPage));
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

/** 视图内部触发导航：交给 Router 全局委托等价于点击一个真实链接 */
function rawNavigate(path) {
  const link = document.createElement('a');
  link.href = path;
  link.setAttribute('data-link', '');
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
