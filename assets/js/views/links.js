/* views/links.js · 友链：三列卡片网格 + 申请友链末格 */
import api from '../api.js';
import { escapeHtml } from '../dom.js';
import MotionKit from '../motion.js';

function logoOf(link) {
  if (link.logoUrl) return `<img src="${escapeHtml(link.logoUrl)}" alt="">`;
  return escapeHtml(link.logoText || (link.name || '?').slice(0, 1));
}

export default function createLinks() {
  let list = [];

  return {
    async render() {
      list = await api.get('/api/links');
      const cards = list.map((link) => (
        `<a class="link-card" href="${escapeHtml(link.url)}" target="_blank" rel="noopener noreferrer">`
        + `<div class="lg">${logoOf(link)}</div>`
        + `<b>${escapeHtml(link.name)}</b>`
        + `<small>${escapeHtml(link.description || '')}</small>`
        + '</a>'
      )).join('');
      return '<section class="links-view">'
        + '<h2 class="page-title">LINKS</h2>'
        + '<p class="page-sub">一些值得常去的地方</p>'
        + `<div class="link-grid">${cards}`
        + '<div class="link-card link-apply"><div class="lg">+</div><b>申请友链</b><small>留言或发邮件</small></div>'
        + '</div></section>';
    },
    mount() {
      MotionKit.observeList(document.querySelectorAll('.link-card'), { batch: 8, step: 70 });
    },
    destroy() {
      list = [];
    }
  };
}
