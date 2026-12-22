
// 为什么把规则写成表：四类可预览图片的「分组容器」不同，点击委托时统一查表即可，
// 新增来源只需补一行，不必改事件逻辑。
const PREVIEW_RULES = [
  { selector: '.note-images img', groupSelector: '.note-images' },
  { selector: '#articleProse img', groupSelector: '#articleProse' },
  { selector: '.detail-view .cover img', groupSelector: null },
  { selector: '.footprints-popup__photos img', groupSelector: '.footprints-popup__photos' }
];

let initialized = false;
let modal = null;
let isOpen = false;
let items = [];
let index = -1;
let triggerEl = null;
let previousFocus = null;
let savedOverflow = '';
let touchStart = null;

function collectGroup(img, rule) {
  // 为什么每次打开都重新 querySelectorAll：SPA 切页会整块替换 #view 的 DOM，
  // 缓存旧节点既会预览到已卸载的图片，也会让计数与当前页面不一致。
  if (!rule.groupSelector) return [img];
  const container = img.closest(rule.groupSelector);
  if (!container) return [img];
  return Array.prototype.slice.call(container.querySelectorAll('img')).filter((el) => {
    // 与点击时的排除规则保持一致：<a> 内图片不参与预览，也不计入多图计数。
    return !el.closest('a');
  });
}

function buildModal() {
  const root = document.createElement('div');
  root.className = 'img-preview';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', '图片预览');

  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'img-preview__close';
  closeButton.setAttribute('aria-label', '关闭预览');
  closeButton.textContent = '×';

  const prevButton = document.createElement('button');
  prevButton.type = 'button';
  prevButton.className = 'img-preview__nav img-preview__nav--prev';
  prevButton.setAttribute('aria-label', '上一张');
  prevButton.textContent = '‹';

  const nextButton = document.createElement('button');
  nextButton.type = 'button';
  nextButton.className = 'img-preview__nav img-preview__nav--next';
  nextButton.setAttribute('aria-label', '下一张');
  nextButton.textContent = '›';

  const image = document.createElement('img');
  image.className = 'img-preview__img';
  image.setAttribute('alt', '');
  image.setAttribute('draggable', 'false');

  const error = document.createElement('p');
  error.className = 'img-preview__error';
  error.textContent = '图片加载失败';
  error.hidden = true;

  const counter = document.createElement('div');
  counter.className = 'img-preview__counter';
  counter.setAttribute('aria-live', 'polite');
  counter.hidden = true;

  root.appendChild(closeButton);
  root.appendChild(prevButton);
  root.appendChild(image);
  root.appendChild(error);
  root.appendChild(nextButton);
  root.appendChild(counter);
  document.body.appendChild(root);

  const controller = {
    root,
    image,
    error,
    counter,
    closeButton,
    prevButton,
    nextButton
  };

  root.addEventListener('click', (event) => {
    // 为什么只认 root 本身：图片与按钮都在 root 内，点图片不能关闭，点空白遮罩才关闭。
    if (event && event.target === root) closePreview();
  });
  closeButton.addEventListener('click', closePreview);
  prevButton.addEventListener('click', () => showItem(index - 1));
  nextButton.addEventListener('click', () => showItem(index + 1));

  image.addEventListener('load', () => {
    if (!modal) return;
    image.hidden = false;
    error.hidden = true;
  });
  image.addEventListener('error', () => {
    if (!modal) return;
    image.hidden = true;
    error.hidden = false;
  });

  root.addEventListener('touchstart', (event) => {
    if (!isOpen || !event.touches || event.touches.length !== 1) {
      touchStart = null;
      return;
    }
    const touch = event.touches[0];
    touchStart = { x: touch.clientX, y: touch.clientY };
  }, { passive: true });

  root.addEventListener('touchend', (event) => {
    if (!isOpen || !touchStart) {
      touchStart = null;
      return;
    }
    const start = touchStart;
    touchStart = null;
    if (items.length <= 1) return;
    const touch = event.changedTouches && event.changedTouches[0];
    if (!touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    // 为什么同时比较 |dx| 与 |dy|：纵向滑动是滚动/误触，只把明显的水平滑动当切换。
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
      if (dx < 0) showItem(index + 1);
      else showItem(index - 1);
    }
  }, { passive: true });

  return controller;
}

function ensureModal() {
  if (!modal) modal = buildModal();
  return modal;
}

function showItem(nextIndex) {
  if (!modal || !items.length) return;
  // 为什么夹取而不是循环：首尾按钮直接禁用、不绕回，交互状态更直观。
  const clamped = Math.max(0, Math.min(items.length - 1, nextIndex));
  if (clamped === index) return;
  index = clamped;

  const total = items.length;
  const multiple = total > 1;
  modal.prevButton.hidden = !multiple;
  modal.nextButton.hidden = !multiple;
  modal.counter.hidden = !multiple;
  if (multiple) {
    modal.counter.textContent = `${index + 1} / ${total}`;
    modal.prevButton.disabled = index <= 0;
    modal.nextButton.disabled = index >= total - 1;
  }

  modal.image.hidden = false;
  modal.error.hidden = true;
  // 为什么先 removeAttribute：重新打开上次加载失败的同一地址时，需要让浏览器重新发起加载并触发事件。
  modal.image.removeAttribute('src');
  modal.image.setAttribute('src', items[index]);
}

function openPreview(group, startImg) {
  const entries = [];
  for (let i = 0; i < group.length; i += 1) {
    const el = group[i];
    const url = String(el.currentSrc || el.src || '').trim();
    if (url) entries.push({ el, url });
  }
  if (!entries.length) return;

  let startIndex = -1;
  for (let i = 0; i < entries.length; i += 1) {
    if (entries[i].el === startImg) {
      startIndex = i;
      break;
    }
  }
  if (startIndex < 0) return;

  const controller = ensureModal();
  items = entries.map((entry) => entry.url);
  index = -1;
  triggerEl = startImg;
  // 为什么给触发图补 tabindex="-1"：img 默认不可聚焦，关闭后需要把焦点还回去。
  if (!triggerEl.hasAttribute('tabindex')) triggerEl.setAttribute('tabindex', '-1');
  previousFocus = document.activeElement;
  savedOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
  isOpen = true;

  showItem(startIndex);
  controller.root.classList.add('is-open');
  controller.closeButton.focus({ preventScroll: true });
}

function closePreview() {
  if (!isOpen || !modal) return;
  isOpen = false;
  touchStart = null;
  modal.root.classList.remove('is-open');
  document.body.style.overflow = savedOverflow;
  savedOverflow = '';

  const focusTarget = triggerEl || previousFocus;
  triggerEl = null;
  previousFocus = null;
  items = [];
  index = -1;

  if (focusTarget && typeof focusTarget.focus === 'function'
    && (focusTarget.isConnected === undefined || focusTarget.isConnected)) {
    try {
      focusTarget.focus({ preventScroll: true });
    } catch (err) {
      focusTarget.focus();
    }
  }
}

function onDocumentClick(event) {
  if (isOpen || !event) return;
  const rawTarget = event.target;
  // 为什么做 nodeType 防御：event.target 在极端情况下可能不是 Element（或已被移除），
  // 直接调用 closest 会抛错，导致整站点击委托失效。
  const target = rawTarget && rawTarget.nodeType === 1
    ? rawTarget
    : (rawTarget && rawTarget.parentElement);
  if (!target || typeof target.closest !== 'function') return;

  let rule = null;
  let img = null;
  for (let i = 0; i < PREVIEW_RULES.length; i += 1) {
    const matched = target.closest(PREVIEW_RULES[i].selector);
    if (matched) {
      rule = PREVIEW_RULES[i];
      img = matched;
      break;
    }
  }
  if (!rule || !img) return;
  // 为什么排除 <a> 内图片：图片可能包在链接里，点击应保留原有的跳转/下载行为。
  if (img.closest('a')) return;

  openPreview(collectGroup(img, rule), img);
}

function onDocumentKeydown(event) {
  if (!isOpen || !event) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    closePreview();
    return;
  }
  if (event.key === 'ArrowLeft') {
    event.preventDefault();
    showItem(index - 1);
    return;
  }
  if (event.key === 'ArrowRight') {
    event.preventDefault();
    showItem(index + 1);
  }
}

export function initImagePreview() {
  // 模块顶层不碰 document/window：静态测试可能在 Node 环境 import 本文件。
  if (initialized || typeof document === 'undefined' || typeof window === 'undefined') return;
  initialized = true;

  // 为什么委托到 document：SPA 切页会整块替换 #view 内的图片节点，
  // 委托后无需改 notes.js / articleDetail.js / footprints.js，也不会残留旧监听。
  document.addEventListener('click', onDocumentClick);
  document.addEventListener('keydown', onDocumentKeydown);
  window.addEventListener('popstate', () => {
    if (isOpen) closePreview();
  });
}

export default { init: initImagePreview };
