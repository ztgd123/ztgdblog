
import api from '../api.js';
import MotionKit from '../motion.js';
import { escapeHtml, formatDotDate } from '../dom.js';
import { openUnlockModal } from '../components/unlockModal.js';

function itemHtml(item, index) {
  const row = item && typeof item === 'object' ? item : {};
  const title = String(row.title === null || row.title === undefined ? '' : row.title);
  const puzzle = String(row.puzzle === null || row.puzzle === undefined ? '' : row.puzzle);
  const date = escapeHtml(formatDotDate(row.publishedAt));
  return '<button class="dash-recent__item lock-item" type="button"'
    + ` data-index="${index}" data-id="${escapeHtml(String(row.id || 0))}">`
    + '<span class="lock-ico" aria-hidden="true"></span>'
    + `<time class="lock-date">${date}</time>`
    + '<span class="lock-main">'
    + `<span class="lock-title">${escapeHtml(title)}</span>`
    + `<span class="lock-puzzle"><em>PUZZLE</em>${escapeHtml(puzzle)}</span>`
    + '</span>'
    + '<span class="lock-hint">解锁</span>'
    + '</button>';
}

export default async function createEncryptedTopics() {
  let items = [];
  let failed = false;
  try {
    const data = await api.get('/api/encrypted/articles');
    items = Array.isArray(data) ? data : [];
  } catch (err) {
    failed = true;
  }

  let listHost = null;
  let onClick = null;
  let disposeObserve = null;
  let modal = null;

  function observeItems() {
    if (disposeObserve) disposeObserve();
    disposeObserve = null;
    if (!listHost || typeof listHost.querySelectorAll !== 'function') return;
    const rows = listHost.querySelectorAll('.lock-item');
    if (rows && rows.length) {
      disposeObserve = MotionKit.observeList(rows, { batch: 5, step: 70 });
    }
  }

  return {
    render() {
      const rows = items.map(itemHtml).join('');
      return '<section class="encrypted-view">'
        + '<div class="crumb">专题 / <b>加密文章</b></div>'
        + '<h2 class="page-title"><span class="zh">加密文章</span><span class="en">ENCRYPTED</span></h2>'
        + '<p class="page-sub">上锁的手记</p>'
        + (failed || !items.length
          ? '<div class="dash-recent__list" id="encryptedList"></div>'
          : `<div class="dash-recent__list" id="encryptedList">${rows}</div>`)
        + `<p class="list-tail">— 共 ${items.length} 篇 · 按发布时间倒序 —</p>`
        + '</section>';
    },

    mount() {
      listHost = document.getElementById('encryptedList');
      if (!listHost || !items.length) return;

      onClick = (event) => {
        const button = event.target.closest('.lock-item');
        if (!button || !listHost.contains(button)) return;
        const index = Number(button.getAttribute('data-index'));
        const item = items[index];
        if (!item) return;
        if (modal && modal.destroy) modal.destroy();
        modal = openUnlockModal({
          id: item.id,
          title: item.title,
          date: formatDotDate(item.publishedAt),
          puzzle: item.puzzle,
          url: item.url
        });
      };
      listHost.addEventListener('click', onClick);
      observeItems();
    },

    destroy() {
      if (listHost && onClick) listHost.removeEventListener('click', onClick);
      onClick = null;
      if (disposeObserve) disposeObserve();
      disposeObserve = null;
      if (modal && modal.destroy) modal.destroy();
      modal = null;
      listHost = null;
      items = [];
    }
  };
}
