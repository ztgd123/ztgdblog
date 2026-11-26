/* views/notes.js · 说说：卡片流 + 图片懒加载(M15) + 长文展开(M16) + 按年统计 */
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

/**
 * 说说时间按北京时间展示（带时分）。window.BeijingTime 缺失时退回旧的 UTC 截断，
 * 与详情页同一套降级策略：展示层任何情况下都不抛错。
 */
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

/**
 * 说说只是个人碎碎念，不提供点赞/评论入口，meta 也就不显示那两个互动数字，
 * 免得成了没有来源的虚数；阅读数是纯浏览统计，保留。
 * 这样 meta 里只剩「（标签）+ X 阅读」，不会留下空 span 或多余分隔符。
 */
function noteCard(note) {
  const images = (note.images || []).map((src) => (
    `<img class="note-image" src="${escapeHtml(src)}" alt="" loading="lazy">`
  )).join('');
  const long = String(note.contentHtml || '').length > 220;
  return `<article class="note" id="note-${note.id}" data-note-id="${note.id}">`
    + `<time>${escapeHtml(fmt(note.publishedAt))}</time>`
    + `<div class="note-content${long ? ' is-collapsible' : ''}" data-note-content>${note.contentHtml}</div>`
    + (long ? '<button class="chip note-more" type="button" data-expand>展开 ▾</button>' : '')
    + (images ? `<div class="note-images">${images}</div>` : '')
    + '<div class="meta">'
    + (note.label ? `<span>${escapeHtml(note.label)}</span>` : '')
    + `<span>${note.viewCount} 阅读</span>`
    + '</div>'
    + '<span class="corner-star" aria-hidden="true">✦</span>'
    + '</article>';
}

export default function createNotes() {
  const state = { page: 1, pageData: null, stats: [], destroyed: false, cleanups: [] };

  async function fetchPage() {
    state.pageData = await api.get('/api/notes', { page: state.page, pageSize: 10 });
  }

  function pagerHtml() {
    const p = state.pageData;
    if (p.pages <= 1) return '';
    let html = '<div class="pager">';
    for (let i = 1; i <= p.pages; i += 1) {
      html += `<button type="button" class="chip${i === p.page ? ' is-active' : ''}" data-page="${i}">${i}</button>`;
    }
    return `${html}</div>`;
  }

  function paint() {
    const host = document.getElementById('noteList');
    if (!host || state.destroyed) return;
    host.innerHTML = state.pageData.list.map(noteCard).join('') || '<p class="muted">还没有说说。</p>';
    document.getElementById('notePager').innerHTML = pagerHtml();
    MotionKit.observeList(host.querySelectorAll('.note'), { batch: 8, step: 70 });
    MotionKit.observeImages(host.querySelectorAll('.note-image'));
  }

  return {
    async render() {
      const [stats] = await Promise.all([api.get('/api/notes/stats'), fetchPage()]);
      state.stats = stats || [];
      return '<section class="notes-view">'
        + '<h2 class="page-title">NOTES</h2>'
        + '<p class="page-sub">不成篇的碎碎念 · 随手记下</p>'
        + '<div class="note-list" id="noteList"></div>'
        + '<div id="notePager"></div>'
        + '</section>';
    },
    mount() {
      const list = document.getElementById('noteList');
      const pager = document.getElementById('notePager');

      const onListClick = (event) => {
        const btn = event.target.closest ? event.target.closest('[data-expand]') : null;
        if (!btn) return;
        const card = btn.closest('.note');
        const content = card ? card.querySelector('[data-note-content]') : null;
        if (!content) return;
        const open = !content.classList.contains('is-expanded');
        MotionKit.expand(content, open);
        btn.textContent = open ? '收起 ▴' : '展开 ▾';
      };
      const onPage = (event) => {
        const btn = event.target.closest ? event.target.closest('[data-page]') : null;
        if (!btn) return;
        state.page = Number(btn.getAttribute('data-page')) || 1;
        fetchPage().then(() => {
          paint();
          MotionKit.stagger(document.querySelectorAll('#noteList .note'), { step: 70 });
        });
      };
      if (list) {
        list.addEventListener('click', onListClick);
        state.cleanups.push(() => list.removeEventListener('click', onListClick));
      }
      if (pager) {
        pager.addEventListener('click', onPage);
        state.cleanups.push(() => pager.removeEventListener('click', onPage));
      }

      overrideRail('<div class="rail-vertical">小さな記録を、忘れない。</div>'
        + '<div class="en-label" style="margin-bottom:8px">NOTES COUNT</div>'
        + '<div class="tagcloud">'
        + state.stats.map((item) => `<span>${item.year} · ${item.count}</span>`).join('')
        + '</div>');

      paint();
    },
    destroy() {
      state.destroyed = true;
      state.cleanups.forEach((fn) => fn());
      state.cleanups = [];
      restoreRail();
    }
  };
}
