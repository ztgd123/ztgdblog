/* views/admin/dashboard.js · 仪表盘：4 张统计卡 + 最近文章 + 唯一的「写文章」入口 */
import api from '../../api.js';
import { escapeHtml, formatMonthDay } from '../../dom.js';

function statCard(label, en, value, hint) {
  return '<div class="stat-card">'
    + `<div class="stat-card__en">${en}</div>`
    + `<div class="stat-card__value">${escapeHtml(String(value))}</div>`
    + `<div class="stat-card__label">${escapeHtml(label)}</div>`
    + (hint ? `<div class="stat-card__hint">${escapeHtml(hint)}</div>` : '')
    + '</div>';
}

export default async function createDashboard() {
  let stats = null;
  let error = '';
  try {
    stats = await api.get('/api/admin/stats');
  } catch (err) {
    error = err.message || '统计数据加载失败';
  }

  return {
    render() {
      if (error) {
        return '<div class="admin-head"><h1 class="admin-h1">仪表盘</h1></div>'
          + `<p class="admin-error">${escapeHtml(error)}</p>`;
      }

      const data = stats || {};
      const recent = (data.recent || []).map((item) => (
        '<li class="dash-recent__item">'
        + `<span class="dash-recent__date">${escapeHtml(formatMonthDay(item.publishedAt))}</span>`
        + `<a class="dash-recent__title" href="${escapeHtml(item.url)}">${escapeHtml(item.title)}</a>`
        + `<span class="dash-recent__state dash-recent__state--${item.status}">`
        + `${item.status === 'published' ? '已发布' : '草稿'}</span>`
        + `<a class="dash-recent__edit" href="/admin/posts/${item.id}/edit" data-link>编辑</a>`
        + '</li>'
      )).join('');

      return '<div class="admin-head">'
        + '<div><div class="en-label">DASHBOARD</div><h1 class="admin-h1">仪表盘</h1></div>'
        + '<div class="admin-head__actions">'
        + '<a class="btn-primary" href="/admin/posts/new" data-link>写文章</a>'
        + '</div>'
        + '</div>'
        + '<div class="stat-grid">'
        + statCard('文章', 'ARTICLES', data.articles || 0, `草稿 ${data.drafts || 0} 篇`)
        + statCard('说说', 'NOTES', data.notes || 0, '随手记')
        + statCard('待审评论', 'PENDING', data.pendingComments || 0,
          `共 ${data.comments || 0} 条 · 友链待审 ${data.pendingLinks || 0}`)
        + statCard('累计阅读', 'VIEWS', data.views || 0, '全部文章')
        + '</div>'
        + '<section class="panel">'
        + '<div class="panel__head"><h2 class="panel__title">最近文章</h2>'
        + '<a class="panel__more" href="/admin/posts" data-link>全部 →</a></div>'
        + (recent
          ? `<ul class="dash-recent">${recent}</ul>`
          : '<p class="muted">还没有文章。点右上角「写文章」开始第一篇。</p>')
        + '</section>';
    },

    mount() {},

    destroy() {}
  };
}
