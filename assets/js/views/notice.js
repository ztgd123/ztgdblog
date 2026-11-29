
import api from '../api.js';
import { escapeHtml } from '../dom.js';
import MotionKit from '../motion.js';




/* ===== PURE-START ===== */

function noticeText(value) {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '';
  return String(value);
}

function noticeBodyHtml(value) {
  const text = noticeText(value);
  if (!text.trim()) return '<p class="notice-body muted">暂时没有公告。</p>';
  return '<p class="notice-body">' + escapeHtml(text) + '</p>';
}
/* ===== PURE-END ===== */

export default function createNotice() {
  let disposeObserve = null;

  return {
    async render() {
      const config = await api.get('/api/site/config');
      const site = config && config.site && typeof config.site === 'object' ? config.site : {};
      return '<section class="notice-view">'
        + '<h2 class="page-title">NOTICE</h2>'
        + '<p class="page-sub">站点公告 · 偶尔唠叨几句</p>'
        + noticeBodyHtml(site.notice)
        + '</section>';
    },
    mount() {
      disposeObserve = MotionKit.observeList(document.querySelectorAll('.notice-body'), { batch: 4, step: 70 });
    },
    destroy() {
      if (disposeObserve) disposeObserve();
      disposeObserve = null;
    }
  };
}
