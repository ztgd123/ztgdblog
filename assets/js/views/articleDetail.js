
import api from '../api.js';
import router from '../router.js';
import { escapeHtml } from '../dom.js';
import MotionKit from '../motion.js';
import TocController from '../components/toc.js';
import Comments from '../components/comments.js';
import { openAiSummary } from '../components/aiSummaryModal.js';
import { openUnlockModal } from '../components/unlockModal.js';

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
    locked: false,
    unlockModal: null,
    toc: null,
    comments: null,
    aiSummaryEnabled: true,
    aiSummaryModal: null,
    destroyed: false,
    cleanups: []
  };

  async function load() {
    const year = params.year || query.year;
    const month = params.month || query.month;
    const day = params.day || query.day;
    let slug = params.slug || query.slug || '';
    try { slug = decodeURIComponent(slug); } catch (err) {  }
    state.article = await api.get('/api/articles/by-path', { year, month, day, slug });
    // 为什么未解锁直接跳过配置请求：锁占位不渲染 AI 按钮，也不发浏览量，减少无谓调用。
    state.locked = Boolean(state.article && state.article.isEncrypted && !state.article.unlocked);
    if (state.locked) return;
    try {
      const siteData = await api.get('/api/site/config');
      const site = siteData && siteData.site ? siteData.site : {};
      state.aiSummaryEnabled = site.aiSummaryEnabled !== false;
    } catch (err) {
      state.aiSummaryEnabled = true;
    }
  }

  function lockedHtml(a) {
    const date = fmt(a.publishedAt).slice(0, 10);
    return '<section class="detail-view encrypted-locked">'
      + '<div class="crumb en-label">ARTICLES / <b>加密文章</b></div>'
      + '<span class="lock-ico" aria-hidden="true"></span>'
      + `<h2 class="article-title">${escapeHtml(a.title)}</h2>`
      + `<p class="lock-date">${escapeHtml(date)}</p>`
      + `<p class="lock-puzzle"><em>PUZZLE</em>${escapeHtml(a.puzzle || '')}</p>`
      + '<button class="lock-hint" type="button" id="lockedUnlockBtn">解锁</button>'
      + '</section>';
  }

  return {
    async render() {
      await load();
      const a = state.article;
      if (state.locked) return lockedHtml(a);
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
        // 为什么按钮放在 meta 行末尾：靠 margin-left:auto 贴到分隔线上方右侧，正文 prose 内不插入任何总结内容。
        + (state.aiSummaryEnabled
          ? '<button class="ai-summary-btn" type="button" id="aiSummaryBtn">✦ 查看AI总结</button>'
          : '')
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

      if (state.locked) {
        const button = document.getElementById('lockedUnlockBtn');
        if (button) {
          const onUnlock = () => {
            if (state.destroyed) return;
            state.unlockModal = openUnlockModal({
              id: a.id,
              title: a.title,
              date: fmt(a.publishedAt).slice(0, 10),
              puzzle: a.puzzle || '',
              url: a.url || window.location.pathname,
              // 为什么同路径重入：Cookie 已经带上，重新走一次 by-path 才能拿到正文，且不刷新整页。
              onUnlocked: () => router.navigate(
                `${window.location.pathname}${window.location.search}${window.location.hash}`,
                { replace: true, pop: true }
              )
            });
          };
          button.addEventListener('click', onUnlock);
          state.cleanups.push(() => button.removeEventListener('click', onUnlock));
        }
        return;
      }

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

      const aiBtn = document.getElementById('aiSummaryBtn');
      if (aiBtn) {
        const onAiSummary = async () => {
          if (aiBtn.disabled) return;
          const label = aiBtn.textContent;
          aiBtn.disabled = true;
          aiBtn.textContent = '正在生成…';
          // 为什么先打开弹窗再请求：加载态和失败态都留在弹窗里，不污染文章正文或 meta 行。
          state.aiSummaryModal = openAiSummary({ title: a.title, model: '', loading: true });
          try {
            const result = await api.get(`/api/ai/summary/${a.id}`);
            if (state.destroyed) return;
            state.aiSummaryModal.setResult(result);
          } catch (err) {
            if (state.destroyed) return;
            state.aiSummaryModal.setError(err && err.message ? err.message : 'AI 总结暂时不可用');
          } finally {
            aiBtn.disabled = false;
            aiBtn.textContent = label;
          }
        };
        aiBtn.addEventListener('click', onAiSummary);
        state.cleanups.push(() => aiBtn.removeEventListener('click', onAiSummary));
      }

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
      if (state.unlockModal && state.unlockModal.destroy) state.unlockModal.destroy();
      state.unlockModal = null;
      if (state.aiSummaryModal && state.aiSummaryModal.destroy) state.aiSummaryModal.destroy();
      state.aiSummaryModal = null;
      if (state.toc && state.toc.destroy) state.toc.destroy();
      if (state.comments && state.comments.destroy) state.comments.destroy();
      state.cleanups.forEach((fn) => fn());
      state.cleanups = [];
    }
  };
}
