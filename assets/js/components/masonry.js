import MotionKit from '../motion.js';

const GAP = 14;
export const DEFAULT_RATIO = 4 / 3;
export const POSTER_MAX_WIDTH = 240;
export const POSTER_MAX_HEIGHT = 240;
export const POPUP_WIDTH = 288;
export const POPUP_MAX_HEIGHT = 260;

export function displayWidth(ratio, colWidth) {
  const width = Number(colWidth) || 0;
  const value = Number(ratio) > 0 ? Number(ratio) : DEFAULT_RATIO;
  if (width <= 0) return 0;
  return Math.min(width, POSTER_MAX_WIDTH, POSTER_MAX_HEIGHT / value);
}

export function displayHeight(ratio, colWidth) {
  const value = Number(ratio) > 0 ? Number(ratio) : DEFAULT_RATIO;
  return displayWidth(value, colWidth) * value;
}

export function posterRatio(item) {
  const width = Number(item && item.coverWidth) || 0;
  const height = Number(item && item.coverHeight) || 0;
  return width > 0 && height > 0 ? height / width : DEFAULT_RATIO;
}

function escapeText(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function rectOf(node) {
  const empty = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  if (!node) return empty;
  if (typeof node.getBoundingClientRect === 'function') {
    const rect = node.getBoundingClientRect();
    if (!rect) return empty;
    return {
      left: Number(rect.left) || 0,
      top: Number(rect.top) || 0,
      right: Number(rect.right) || 0,
      bottom: Number(rect.bottom) || 0,
      width: Number(rect.width) || 0,
      height: Number(rect.height) || 0
    };
  }
  const left = Number(node.offsetLeft) || 0;
  const top = Number(node.offsetTop) || 0;
  const width = Number(node.offsetWidth) || 0;
  const height = Number(node.offsetHeight) || 0;
  return { left, top, right: left + width, bottom: top + height, width, height };
}

function containsNode(parent, node) {
  let current = node;
  while (current) {
    if (current === parent) return true;
    current = current.parentNode;
  }
  return false;
}

function clamp(value, min, max) {
  const low = Number(min) || 0;
  const high = Math.max(low, Number(max) || low);
  return Math.max(low, Math.min(high, Number(value) || 0));
}

function frameSize(item, laneWidth) {
  const ratio = posterRatio(item);
  const naturalWidth = Number(item && item.coverWidth) || 0;
  const availableWidth = naturalWidth > 0 ? Math.min(laneWidth, naturalWidth) : laneWidth;
  const width = availableWidth > 0 ? Math.max(1, Math.round(displayWidth(ratio, availableWidth))) : 0;
  const height = availableWidth > 0 ? Math.max(1, Math.round(displayHeight(ratio, availableWidth))) : 0;
  return { width, height };
}

function popupMarkup() {
  return '<svg class="game-popup__leader" data-popup-leader aria-hidden="true">'
    + '<path class="game-popup__leader-path" data-popup-path></path>'
    + '<circle class="game-popup__leader-dot" data-popup-dot r="2.5"></circle>'
    + '</svg>'
    + '<div class="game-popup__card" data-popup-card role="dialog" aria-label="游戏信息">'
    + '<button class="game-popup__close" type="button" data-popup-close aria-label="关闭游戏信息">×</button>'
    + '<h3 class="game-name" data-popup-name></h3>'
    + '<div class="game-platforms" data-popup-platforms></div>'
    + '<p class="game-review" data-popup-review></p>'
    + '<a class="game-link" data-popup-link target="_blank" rel="noopener noreferrer">查看游戏详情</a>'
    + '</div>';
}

function createPopup(doc) {
  const popup = doc.createElement('div');
  popup.className = 'game-popup';
  popup.setAttribute('data-game-popup', '');
  popup.hidden = true;
  popup.innerHTML = popupMarkup();
  return popup;
}

export function createMasonry(host) {
  const state = {
    host,
    items: [],
    layoutItems: [],
    placements: [],
    lanes: [],
    cards: new Map(),
    imageHandlers: [],
    correctedIds: new Set(),
    openId: null,
    popup: null,
    popupCard: null,
    columnCount: 0,
    width: 0,
    observer: null,
    relayoutTimer: null,
    destroyed: false,
    hasWindowResize: false
  };

  function columnCountFor(width) {
    if (!width || width <= 0) return 3;
    if (width < 480) return 1;
    if (width < 760) return 2;
    if (width < 1040) return 3;
    return 4;
  }

  function laneWidthFor(width, count) {
    return Math.max(0, Math.floor((width - (count - 1) * GAP) / count));
  }

  function packItems(items, count, laneWidth) {
    const lanes = [];
    for (let i = 0; i < count; i += 1) lanes.push({ left: 0, width: 0, height: 0 });
    const cursor = [];
    for (let i = 0; i < count; i += 1) cursor.push(0);
    const placements = [];
    items.forEach((item) => {
      let shortest = 0;
      for (let i = 1; i < count; i += 1) {
        if (cursor[i] < cursor[shortest]) shortest = i;
      }
      const size = frameSize(item, laneWidth);
      placements.push({ item, lane: shortest, left: 0, top: cursor[shortest], width: size.width, height: size.height });
      cursor[shortest] += size.height + GAP;
    });
    return { lanes, placements };
  }

  function syncGeometry(width, count) {
    const laneWidth = laneWidthFor(width, count);
    const cursor = [];
    for (let i = 0; i < count; i += 1) cursor.push(0);
    state.lanes.forEach((lane) => { lane.width = 0; lane.height = 0; });
    state.placements.forEach((placement) => {
      const size = frameSize(placement.item, laneWidth);
      placement.width = size.width;
      placement.height = size.height;
      placement.top = cursor[placement.lane];
      cursor[placement.lane] += size.height + GAP;
      const lane = state.lanes[placement.lane];
      if (lane) lane.width = Math.max(lane.width, size.width);
    });
    let left = 0;
    state.lanes.forEach((lane, index) => {
      if (lane.width <= 0) return;
      lane.left = left;
      lane.height = Math.max(0, cursor[index] - GAP);
      left += lane.width + GAP;
    });
    state.placements.forEach((placement) => {
      const lane = state.lanes[placement.lane];
      placement.left = lane ? lane.left : 0;
    });
    let contentHeight = 0;
    cursor.forEach((height) => { contentHeight = Math.max(contentHeight, Math.max(0, height - GAP)); });
    state.host.style.setProperty('height', Math.round(contentHeight) + 'px');
  }

  function applyStyles() {
    if (state.destroyed) return;
    state.placements.forEach((placement) => {
      const entry = state.cards.get(Number(placement.item.id));
      if (!entry) return;
      const frame = entry.card.querySelector('.game-poster__frame');
      const left = Math.round(placement.left) + 'px';
      const top = Math.round(placement.top) + 'px';
      const width = Math.round(placement.width) + 'px';
      const height = Math.round(placement.height) + 'px';
      entry.card.style.setProperty('left', left);
      entry.card.style.setProperty('top', top);
      entry.card.style.setProperty('width', width);
      entry.card.style.setProperty('height', height);
      if (frame) {
        frame.style.setProperty('width', width);
        frame.style.setProperty('height', height);
        frame.style.removeProperty('aspect-ratio');
      }
    });
  }

  function applyFrameHeights() {
    if (state.destroyed) return;
    const width = state.width > 0 ? state.width : state.host.clientWidth;
    const count = state.columnCount || columnCountFor(width);
    if (!state.lanes.length) return;
    syncGeometry(width, count);
    applyStyles();
  }

  function fillPopup(item) {
    if (!state.popupCard) return;
    const name = state.popupCard.querySelector('[data-popup-name]');
    const platforms = state.popupCard.querySelector('[data-popup-platforms]');
    const review = state.popupCard.querySelector('[data-popup-review]');
    const link = state.popupCard.querySelector('[data-popup-link]');
    if (name) name.textContent = String(item.name || '');
    if (platforms) {
      const list = Array.isArray(item.platforms) ? item.platforms : [];
      platforms.innerHTML = list.map((value) => (
        '<span class="game-platform">' + escapeText(value) + '</span>'
      )).join('');
    }
    if (review) {
      review.textContent = String(item.review || '');
      review.hidden = !item.review;
    }
    if (link) {
      if (item.linkUrl) {
        link.setAttribute('href', String(item.linkUrl));
        link.hidden = false;
      } else {
        link.removeAttribute('href');
        link.hidden = true;
      }
    }
  }

  function positionPopup() {
    if (state.destroyed || state.openId === null || !state.popupCard || !state.popup) return;
    const entry = state.cards.get(state.openId);
    if (!entry) {
      closeDetail();
      return;
    }
    const imageNode = entry.card.querySelector('.game-poster__frame')
      || entry.card.querySelector('[data-poster]');
    const hostRect = rectOf(state.host);
    const posterRect = rectOf(imageNode);
    const cardRect = rectOf(state.popupCard);
    const hostWidth = hostRect.width || Number(state.host.clientWidth) || 0;
    const hostHeight = hostRect.height || Number(state.host.offsetHeight) || 0;
    const popupWidth = cardRect.width || POPUP_WIDTH;
    const popupHeight = cardRect.height || POPUP_MAX_HEIGHT;
    const box = {
      left: posterRect.left - hostRect.left,
      top: posterRect.top - hostRect.top,
      right: posterRect.right - hostRect.left,
      bottom: posterRect.bottom - hostRect.top,
      width: posterRect.width || Math.max(0, posterRect.right - posterRect.left),
      height: posterRect.height || Math.max(0, posterRect.bottom - posterRect.top)
    };
    const padding = 8;
    const gap = 24;
    const maxLeft = Math.max(padding, hostWidth - popupWidth - padding);
    const maxTop = Math.max(padding, hostHeight - popupHeight - padding);
    let side = 'right';
    let left = 0;
    let top = 0;

    if (box.right + gap + popupWidth <= maxLeft) {
      side = 'right';
      left = box.right + gap;
      top = box.top + box.height / 2 - popupHeight / 2;
    } else if (box.left - gap - popupWidth >= padding) {
      side = 'left';
      left = box.left - gap - popupWidth;
      top = box.top + box.height / 2 - popupHeight / 2;
    } else if (box.bottom + gap + popupHeight <= maxTop) {
      side = 'bottom';
      left = box.left + box.width / 2 - popupWidth / 2;
      top = box.bottom + gap;
    } else if (box.top - gap - popupHeight >= padding) {
      side = 'top';
      left = box.left + box.width / 2 - popupWidth / 2;
      top = box.top - gap - popupHeight;
    } else {
      side = 'right';
      left = box.right + gap;
      top = box.top + box.height / 2 - popupHeight / 2;
    }

    left = clamp(left, padding, maxLeft);
    top = clamp(top, padding, maxTop);
    state.popupCard.style.setProperty('left', Math.round(left) + 'px');
    state.popupCard.style.setProperty('top', Math.round(top) + 'px');

    let startX = 0;
    let startY = 0;
    let endX = 0;
    let endY = 0;
    let path = '';
    if (side === 'right') {
      startX = box.right;
      startY = box.top + box.height / 2;
      endX = left;
      endY = top + popupHeight / 2;
      path = 'M ' + startX + ' ' + startY + ' L ' + ((startX + endX) / 2) + ' ' + startY
        + ' L ' + ((startX + endX) / 2) + ' ' + endY + ' L ' + endX + ' ' + endY;
    } else if (side === 'left') {
      startX = box.left;
      startY = box.top + box.height / 2;
      endX = left + popupWidth;
      endY = top + popupHeight / 2;
      path = 'M ' + startX + ' ' + startY + ' L ' + ((startX + endX) / 2) + ' ' + startY
        + ' L ' + ((startX + endX) / 2) + ' ' + endY + ' L ' + endX + ' ' + endY;
    } else if (side === 'bottom') {
      startX = box.left + box.width / 2;
      startY = box.bottom;
      endX = left + popupWidth / 2;
      endY = top;
      path = 'M ' + startX + ' ' + startY + ' L ' + startX + ' ' + ((startY + endY) / 2)
        + ' L ' + endX + ' ' + ((startY + endY) / 2) + ' L ' + endX + ' ' + endY;
    } else {
      startX = box.left + box.width / 2;
      startY = box.top;
      endX = left + popupWidth / 2;
      endY = top + popupHeight;
      path = 'M ' + startX + ' ' + startY + ' L ' + startX + ' ' + ((startY + endY) / 2)
        + ' L ' + endX + ' ' + ((startY + endY) / 2) + ' L ' + endX + ' ' + endY;
    }

    state.popup.setAttribute('data-side', side);
    const leader = state.popup.querySelector('[data-popup-leader]');
    const line = state.popup.querySelector('[data-popup-path]');
    const dot = state.popup.querySelector('[data-popup-dot]');
    if (leader) {
      leader.setAttribute('viewBox', '0 0 ' + hostWidth + ' ' + hostHeight);
    }
    if (line) line.setAttribute('d', path);
    if (dot) {
      dot.setAttribute('cx', String(startX));
      dot.setAttribute('cy', String(startY));
    }
  }

  function openDetail(id) {
    if (state.destroyed || !state.popup) return;
    const numericId = Number(id);
    const entry = state.cards.get(numericId);
    if (!entry) return;
    if (state.openId === numericId) {
      closeDetail();
      return;
    }
    if (state.openId !== null) closeDetail();
    fillPopup(entry.item);
    state.popup.hidden = false;
    state.openId = numericId;
    entry.card.classList.add('is-selected');
    const poster = entry.card.querySelector('[data-poster]');
    if (poster) poster.setAttribute('aria-expanded', 'true');
    positionPopup();
    const children = state.popupCard && state.popupCard.children;
    if (children && children.length) MotionKit.stagger(children, { step: 45 });
  }

  function closeDetail() {
    if (state.openId !== null) {
      const entry = state.cards.get(state.openId);
      if (entry) {
        entry.card.classList.remove('is-selected');
        const poster = entry.card.querySelector('[data-poster]');
        if (poster) poster.setAttribute('aria-expanded', 'false');
      }
    }
    state.openId = null;
    if (state.popup) state.popup.hidden = true;
  }

  function relayout() {
    if (state.destroyed) return;
    closeDetail();
    const width = state.width > 0 ? state.width : state.host.clientWidth;
    const count = columnCountFor(width);
    state.columnCount = count;
    state.layoutItems = state.items.filter((item) => state.cards.has(Number(item.id)));
    const packed = packItems(state.layoutItems, count, laneWidthFor(width, count));
    state.lanes = packed.lanes;
    state.placements = packed.placements;
    syncGeometry(width, count);
    applyStyles();
  }

  function scheduleRelayout() {
    if (state.relayoutTimer !== null) return;
    state.relayoutTimer = window.setTimeout(() => {
      state.relayoutTimer = null;
      relayout();
    }, 120);
  }

  function notifyImageReady(id, width, height) {
    if (state.destroyed) return;
    const numericId = Number(id);
    const entry = state.cards.get(numericId);
    const realWidth = Number(width) || 0;
    const realHeight = Number(height) || 0;
    if (!entry || !realWidth || !realHeight || state.correctedIds.has(numericId)) return;
    const item = entry.item;
    const oldRatio = posterRatio(item);
    const newRatio = realHeight / realWidth;
    if (Math.abs(newRatio - oldRatio) / oldRatio <= 0.02) return;
    item.coverWidth = realWidth;
    item.coverHeight = realHeight;
    state.correctedIds.add(numericId);
    applyFrameHeights();
    scheduleRelayout();
  }

  function setItems(items, renderCard) {
    if (state.destroyed) return;
    state.imageHandlers.forEach((record) => {
      record.img.removeEventListener('load', record.handler);
    });
    state.imageHandlers = [];
    closeDetail();
    state.items = Array.isArray(items) ? items.slice() : [];
    state.cards.clear();
    state.correctedIds.clear();
    state.layoutItems = [];
    state.placements = [];
    state.lanes = [];
    state.host.style.setProperty('--game-poster-max', POSTER_MAX_HEIGHT + 'px');
    state.host.style.setProperty('--game-poster-max-width', POSTER_MAX_WIDTH + 'px');
    state.host.style.setProperty('--game-popup-width', POPUP_WIDTH + 'px');
    state.host.innerHTML = '';
    const render = typeof renderCard === 'function' ? renderCard : () => '';
    state.items.forEach((item) => {
      const wrapper = document.createElement('div');
      wrapper.innerHTML = String(render(item) || '').trim();
      const card = wrapper.firstElementChild;
      if (!card) return;
      const numericId = Number(item.id);
      state.cards.set(numericId, { item, card });
      state.host.appendChild(card);
      const img = card.querySelector('img[data-cover]');
      if (img) {
        const handler = () => {
          const realWidth = img.naturalWidth || 0;
          const realHeight = img.naturalHeight || 0;
          if (realWidth && realHeight) notifyImageReady(numericId, realWidth, realHeight);
        };
        img.addEventListener('load', handler);
        state.imageHandlers.push({ img, handler });
        if (img.complete && img.naturalWidth) handler();
      }
    });
    state.width = state.host.clientWidth || 0;
    relayout();
    const doc = state.host.ownerDocument || document;
    state.popup = createPopup(doc);
    state.popupCard = state.popup.querySelector('[data-popup-card]');
    state.host.appendChild(state.popup);
  }

  function onDocumentClick(event) {
    if (state.destroyed || !event) return;
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    if (target.closest('[data-popup-close]')) {
      closeDetail();
      return;
    }
    if (target.closest('[data-game-popup]')) return;
    const poster = target.closest('[data-poster]');
    if (poster && containsNode(state.host, poster)) {
      const card = poster.closest('.game-card');
      if (card) openDetail(card.getAttribute('data-id'));
      return;
    }
    if (state.openId !== null) closeDetail();
  }

  function onKeydown(event) {
    if (event && event.key === 'Escape' && state.openId !== null) closeDetail();
  }

  function onViewportChange(width) {
    state.width = width;
    relayout();
  }

  function onWindowResize() {
    onViewportChange(state.host.clientWidth || 0);
  }

  document.addEventListener('click', onDocumentClick);
  document.addEventListener('keydown', onKeydown);

  if (typeof ResizeObserver !== 'undefined') {
    state.observer = new ResizeObserver((entries) => {
      const width = entries && entries[0] && entries[0].contentRect
        ? entries[0].contentRect.width
        : state.host.clientWidth;
      onViewportChange(width);
    });
    state.observer.observe(state.host);
  } else {
    window.addEventListener('resize', onWindowResize);
    state.hasWindowResize = true;
  }

  function destroy() {
    if (state.destroyed) return;
    state.destroyed = true;
    if (state.observer) {
      state.observer.disconnect();
      state.observer = null;
    }
    if (state.hasWindowResize) {
      window.removeEventListener('resize', onWindowResize);
      state.hasWindowResize = false;
    }
    document.removeEventListener('click', onDocumentClick);
    document.removeEventListener('keydown', onKeydown);
    if (state.relayoutTimer !== null) {
      window.clearTimeout(state.relayoutTimer);
      state.relayoutTimer = null;
    }
    state.imageHandlers.forEach((record) => {
      record.img.removeEventListener('load', record.handler);
    });
    state.imageHandlers = [];
    state.host.innerHTML = '';
    state.layoutItems = [];
    state.placements = [];
    state.lanes = [];
    state.items = [];
    state.cards.clear();
    state.correctedIds.clear();
    state.openId = null;
    state.popup = null;
    state.popupCard = null;
  }

  return { setItems, relayout, openDetail, closeDetail, notifyImageReady, destroy };
}

export default createMasonry;
