/* views/archive.js · 归档：按年分组 + 月度时间轴 + 右栏年份跳转 */
import api from '../api.js';
import { escapeHtml } from '../dom.js';
import MotionKit from '../motion.js';

let savedRail = null;

function overrideRail(html) {
  const rail = document.getElementById('railRight');
  if (!rail) return;
  savedRail = rail.innerHTML;
  rail.innerHTML = html;
}

function restoreRail() {
  const rail = document.getElementById('railRight');
  if (rail && savedRail !== null) rail.innerHTML = savedRail;
  savedRail = null;
}

export default function createArchive() {
  let state = { groups: [], total: 0, destroyed: false };

  return {
    async render() {
      const groups = await api.get('/api/archive');
      state.groups = groups || [];
      state.total = state.groups.reduce((sum, year) => sum + year.count, 0);
      const years = state.groups.length;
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
        + body
        + '</section>';
    },
    mount() {
      const links = state.groups.map((group) => (
        `<a href="#year-${group.year}" data-year="${group.year}">${group.year} · ${group.count}</a>`
      )).join('');
      overrideRail('<div class="rail-vertical">時は、静かに流れる。</div>'
        + '<div class="en-label" style="margin-bottom:8px">BY YEAR</div>'
        + `<div class="year-jump" id="yearJump">${links}</div>`);

      const jump = document.getElementById('yearJump');
      if (jump) {
        const onClick = (event) => {
          const link = event.target.closest ? event.target.closest('[data-year]') : null;
          if (!link) return;
          event.preventDefault();
          const target = document.getElementById(`year-${link.getAttribute('data-year')}`);
          if (target) MotionKit.scrollToY(target.getBoundingClientRect().top + window.scrollY - 70, 420);
        };
        jump.addEventListener('click', onClick);
        this._cleanup = () => jump.removeEventListener('click', onClick);
      }
    },
    destroy() {
      state.destroyed = true;
      if (this._cleanup) this._cleanup();
      restoreRail();
    }
  };
}
