/* views/articleDetail.js · 文章详情 */
import api from '../api.js';
import { escapeHtml } from '../dom.js';
import MotionKit from '../motion.js';
import TocController from '../components/toc.js';
import Comments from '../components/comments.js';

function fmt(iso) {
  const lib = typeof window !== 'undefined' ? window.BeijingTime : null;
  const parts = lib && typeof lib.beijingParts === 'function' ? lib.beijingParts(iso) : null;
  if (parts) {
    const pad = (n) => String(n).padStart(2, '0');
    const date = `${parts.year}.${pad(parts.month)}.${pad(parts.day)}`;

    const hasTime = String(iso || '').length >= 16;
    return hasTime ? `${date} ${pad(parts.hour)}:${pad(parts.minute)}` : date;
  }
  const raw = String(iso || '');
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(raw);
  if (!m) return '';
  return `${m[1]}.${m[2]}.${m[3]}${m[4] ? ` ${m[4]}:${m[5]}` : ''}`;
}

export default function createArticleDetail(context) {
  const params = context.params || {};
  const query = context.query || {};
  const state = {
    article: null,
    toc: null,
    comments: null,
    destroyed: false,
    cleanups: []
  };

  async function load() {
    const year = params.year || query.year;
    const month = params.month || query.month;
    const day = params.day || query.day;
    let slug = params.slug || query.slug || '';
    try { slug = decodeURIComponent(slug); } catch (err) { /* 保留原值 */ }
    state.article = await api.get('/api/articles/by-path', { year, month, day, slug });
  }

  return {
    async render() {
      await load();
      const a = state.article;
      const crumb = a.category
        ? `ARTICLES / ${a.category.name} / ${fmt(a.publishedAt).slice(0, 10)}`
        : `ARTICLES / ${fmt(a.publishedAt).slice(0, 10)}`;
      return '<section class="detail-view">'
        + `<div class="crumb en-label">${escapeHtml(crumb)}</div>`
        + `<h2 class="article-title">${escapeHtml(a.title)}</h2>`
        + '<div class="article-meta">'
        + `<span>${escapeHtml(fmt(a.publishedAt))}</span>`
        + (a.category ? `<span>分类：${escapeHtml(a.category.name)}</span>` : '')
        + `<span>${a.wordCount} 字</span><span>${a.readingMinutes} 分钟</span>`
        + `<span id="viewCount">${a.viewCount} 阅读</span>`
        + `<span id="commentCount">${a.commentCount} 评论</span>`
        + '</div>'
        + (a.coverUrl
          ? `<div class="cover"><img src="${escapeHtml(a.coverUrl)}" alt="" loading="lazy"></div>`
          : '')
        + `<div class="prose" id="articleProse">${a.contentHtml}</div>`
        + '<div class="article-actions">'
        + `<button class="chip" type="button" id="likeBtn">✦ 赞 <b id="likeCount">${a.likeCount}</b></button>`
        + '</div>'
        + '<div class="article-nav">'
        + (a.neighbors && a.neighbors.prev
          ? `<a href="${escapeHtml(a.neighbors.prev.url)}" data-link>← 上一篇：${escapeHtml(a.neighbors.prev.title)}</a>`
          : '<span></span>')
        + (a.neighbors && a.neighbors.next
          ? `<a href="${escapeHtml(a.neighbors.next.url)}" data-link>下一篇：${escapeHtml(a.neighbors.next.title)} →</a>`
          : '<span></span>')
        + '</div>'
        + '<div class="comments" id="commentsHost"></div>'
        + '</section>';
    },
    mount() {
      const a = state.article;
      if (!a) return;

      // 浏览量：同 IP 30min 内重复调用不计，UI 只在真正 +1 时更新
      api.post('/api/stats/view', { targetType: 'article', targetId: a.id })
        .then((res) => {
          if (res.counted) {
            const node = document.getElementById('viewCount');
            if (node) node.textContent = `${res.viewCount} 阅读`;
          }
        })
        .catch(() => {});

      const likeBtn = document.getElementById('likeBtn');
      if (likeBtn) {
        const onLike = () => {
          api.post('/api/stats/like', { targetType: 'article', targetId: a.id })
            .then((res) => {
              const node = document.getElementById('likeCount');
              if (node) node.textContent = String(res.likeCount);
              likeBtn.disabled = true;
              if (!res.counted) likeBtn.textContent = '已赞过';
            })
            .catch((err) => { likeBtn.textContent = err.message; });
        };
        likeBtn.addEventListener('click', onLike);
        state.cleanups.push(() => likeBtn.removeEventListener('click', onLike));
      }

      // 文章页右栏切 TOC：把上下篇作为 RELATED、把进度开关传给 PROGRESS widget。
      // 离开时 destroy() 会连同 has-toc 标记一起清掉，右栏恢复为常驻 widget。
      state.toc = TocController.build({
        tocJson: a.tocJson,
        prose: document.getElementById('articleProse'),
        neighbors: a.neighbors,
        progress: true
      });

      state.comments = Comments.mount({
        targetType: 'article',
        targetId: a.id,
        host: document.getElementById('commentsHost')
      });

      MotionKit.observeImages(document.querySelectorAll('#articleProse img'));
    },
    destroy() {
      state.destroyed = true;
      if (state.toc && state.toc.destroy) state.toc.destroy();
      if (state.comments && state.comments.destroy) state.comments.destroy();
      state.cleanups.forEach((fn) => fn());
      state.cleanups = [];
    }
  };
}
