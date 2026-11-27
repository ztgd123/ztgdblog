/* views/archive.js · 归档页 */
import api from '../api.js';
import { escapeHtml } from '../dom.js';
import MotionKit from '../motion.js';

export default function createArchive() {
  const state = { groups: [], total: 0, destroyed: false };
  let cleanups = [];

  return {
    async render() {
      const groups = await api.get('/api/archive');
      state.groups = groups || [];
      state.total = state.groups.reduce((sum, year) => sum + year.count, 0);
      const years = state.groups.length;

      // v2：年份跳转从右栏移入中栏顶部。右栏是全站常驻的索引 widget，
      // 不再由本 view 改写右栏（那会破坏 has-toc 守卫与「中栏唯一变化」）。
      const jumps = state.groups.map((group) => (
        `<a href="#year-${group.year}" data-year="${group.year}">${group.year} · ${group.count}</a>`
      )).join('');
      const body = state.groups.length
        ? state.groups.map((group) => {
          const items = group.months.map((month) => month.items.map((item) => (
            `<div class="tl-item"><time>${String(month.month).padStart(2, '0')}.${String(item.day).padStart(2, '0')}</time>`
            + `<a href="${escapeHtml(item.url)}" data-link>${escapeHtml(item.title)}</a></div>`
          )).join('')).join('');
          return `<div class="year" id="year-${group.year}">${group.year} <span>· ${group.count}</span></div>`
            + `<div class="timeline">${items}</div>`;
        }).join('')
        : '<p class="muted">还没有归档。</p>';

      return '<section class="archive-view">'
        + '<h2 class="page-title">ARCHIVE</h2>'
        + `<p class="page-sub">所有文章按时间排列 · ${state.total} 篇 / ${years} 个年头</p>`
        + (jumps ? `<nav class="year-jump" id="yearJump" aria-label="按年跳转">${jumps}</nav>` : '')
        + body
        + '</section>';
    },
    mount() {
      const jump = document.getElementById('yearJump');
      if (!jump) return;
      const onClick = (event) => {
        const link = event.target.closest ? event.target.closest('[data-year]') : null;
        if (!link) return;
        event.preventDefault();
        const target = document.getElementById(`year-${link.getAttribute('data-year')}`);
        if (target) MotionKit.scrollToY(target.getBoundingClientRect().top + window.scrollY - 24, 420);
      };
      jump.addEventListener('click', onClick);
      cleanups.push(() => jump.removeEventListener('click', onClick));
    },
    destroy() {
      state.destroyed = true;
      cleanups.forEach((fn) => fn());
      cleanups = [];
    }
  };
}
