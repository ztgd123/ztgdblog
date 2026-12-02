
import api from '../api.js';
import { escapeHtml } from '../dom.js';
import MotionKit from '../motion.js';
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






const COMMENT_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">'
  + '<path d="M4 5.5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9l-4.5 3V17.5H4a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1Z"/>'
  + '</svg>';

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
    + `<button class="note-comment-toggle" type="button" data-comment-toggle aria-label="评论" `
    + `aria-expanded="false" title="评论">${COMMENT_ICON}</button>`
    + '</div>'
    + '<div class="note-comments" data-comments hidden></div>'
    + '<span class="corner-star" aria-hidden="true">✦</span>'
    + '</article>';
}

export default function createNotes() {
  const state = { page: 1, pageData: null, destroyed: false, cleanups: [], openComments: {} };

  async function fetchPage() {
    state.pageData = await api.get('/api/notes', { page: state.page, pageSize: 10 });
  }

  function closeComments(card) {
    if (!card) return;
    const id = card.getAttribute('data-note-id');
    if (!id) return;
    const instance = state.openComments[id];
    if (instance && typeof instance.destroy === 'function') instance.destroy();
    delete state.openComments[id];
    const box = card.querySelector('[data-comments]');
    const button = card.querySelector('[data-comment-toggle]');
    if (box) {
      box.innerHTML = '';
      box.hidden = true;
    }
    if (button) button.setAttribute('aria-expanded', 'false');
  }

  function openComments(card) {
    const id = card.getAttribute('data-note-id');
    if (!id) return;
    const box = card.querySelector('[data-comments]');
    if (!box) return;
    box.hidden = false;
    state.openComments[id] = Comments.mount({
      host: box,
      targetType: 'note',
      targetId: Number(id)
    });
    const button = card.querySelector('[data-comment-toggle]');
    if (button) button.setAttribute('aria-expanded', 'true');
  }

  function closeAllComments() {
    Object.keys(state.openComments).forEach((id) => {
      const instance = state.openComments[id];
      if (instance && typeof instance.destroy === 'function') instance.destroy();
      delete state.openComments[id];
    });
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
      return '<section class="notes-view">'
        + '<h2 class="page-title">NOTES</h2>'
        + '<p class="page-sub">就是一些碎碎念</p>'
        + '<div class="note-list" id="noteList"></div>'
        + '<div id="notePager"></div>'
        + '</section>';
    },
    mount() {
      const list = document.getElementById('noteList');
      const pager = document.getElementById('notePager');

      const onListClick = (event) => {
        const commentBtn = event.target.closest ? event.target.closest('[data-comment-toggle]') : null;
        if (commentBtn) {
          const card = commentBtn.closest('.note');
          if (!card) return;
          const id = card.getAttribute('data-note-id');
          if (state.openComments[id]) closeComments(card);
          else openComments(card);
          return;
        }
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
        closeAllComments();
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
      closeAllComments();
      state.cleanups.forEach((fn) => fn());
      state.cleanups = [];
    }
  };
}
