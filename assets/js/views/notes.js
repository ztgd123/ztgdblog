
import api from '../api.js';
import { escapeHtml } from '../dom.js';
import MotionKit from '../motion.js';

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

function noteCard(note) {
  const images = (note.images || []).map((src) => (
    `<img class="note-image" src="${escapeHtml(src)}" alt="" loading="lazy">`
  )).join('');
  const long = String(note.contentHtml || '').length > 220;
  // 不再渲染评论按钮、评论容器和右上角 ✦：碎碎念要精简，评论引导到 Memos，
  // 卡片里也就没有需要 mounted/销毁的评论实例了。
  return `<article class="note" id="note-${note.id}" data-note-id="${note.id}">`
    + `<time>${escapeHtml(fmt(note.publishedAt))}</time>`
    + `<div class="note-content${long ? ' is-collapsible' : ''}" data-note-content>${note.contentHtml}</div>`
    + (long ? '<button class="chip note-more" type="button" data-expand>展开 ▾</button>' : '')
    + (images ? `<div class="note-images">${images}</div>` : '')
    + (note.label ? `<div class="meta"><span>${escapeHtml(note.label)}</span></div>` : '')
    + '</article>';
}

export default function createNotes() {
  const state = { page: 1, pageData: null, destroyed: false, cleanups: [] };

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
      await fetchPage();
      // 说明不写死 Memos 地址：URL 由后台配置且不下发前台，写死会失效，文案不带链接即可。
      return '<section class="notes-view">'
        + '<h2 class="page-title">NOTES</h2>'
        + '<p class="page-sub">就是一些碎碎念</p>'
        + '<p class="note-notice">碎碎念来自 Memos；想评论请到 Memos 留言。</p>'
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

      paint();
    },
    destroy() {
      state.destroyed = true;
      state.cleanups.forEach((fn) => fn());
      state.cleanups = [];
    }
  };
}
