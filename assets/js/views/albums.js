
import api from '../api.js';
import { escapeHtml } from '../dom.js';

const LIST_API = '/api/albums/list';
const DEFAULT_COVER = 'https://cdn.jsdelivr.net/gh/ztgd123/picx-images-hosting@main/default/ztgd-default.6c3f00.webp';
const BEIJING_OFFSET_MS = 8 * 3600 * 1000;
// 与后端 VIDEO_EXT_RE 保持一致：前端兜底识别旧数据（无 mediaType 字段时）也能正确按视频渲染。
const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v|ogv)(?:[?#].*)?$/i;

function isVideoUrl(url) {
  return VIDEO_EXT_RE.test(text(url).trim());
}

// 给封面视频拼 #t=0.1，让浏览器预加载元数据时尽量定位到首帧作为静态画面；
// 只用于封面 <video> 的 src，播放地址本身仍保持原链接，避免影响查看器里的进度。
function videoPosterSrc(url) {
  const raw = text(url).trim();
  if (!raw || raw.includes('#')) return raw;
  return `${raw}#t=0.1`;
}

function text(value) {
  return value === null || value === undefined ? '' : String(value);
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

function beijingParts(iso) {
  const lib = typeof window !== 'undefined' ? window.BeijingTime : null;
  if (lib && typeof lib.beijingParts === 'function') {
    const parts = lib.beijingParts(iso);
    if (parts) return parts;
  }
  const raw = text(iso).trim();
  if (!raw) return null;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return null;
  const date = new Date(ms + BEIJING_OFFSET_MS);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate()
  };
}

function formatDotDate(iso) {
  const lib = typeof window !== 'undefined' ? window.BeijingTime : null;
  if (lib && typeof lib.formatDotDate === 'function') {
    const formatted = lib.formatDotDate(iso);
    if (formatted) return formatted;
  }
  const parts = beijingParts(iso);
  return parts ? `${parts.year}.${pad2(parts.month)}.${pad2(parts.day)}` : '';
}

function seasonOf(month) {
  if (month >= 3 && month <= 5) return '春';
  if (month >= 6 && month <= 8) return '夏';
  if (month >= 9 && month <= 11) return '秋';
  return '冬';
}

function yearSeason(iso) {
  const parts = beijingParts(iso);
  return parts ? `${parts.year} · ${seasonOf(parts.month)}` : '';
}

function currentYear() {
  const lib = typeof window !== 'undefined' ? window.BeijingTime : null;
  if (lib && typeof lib.beijingYear === 'function') {
    const year = lib.beijingYear();
    if (Number.isFinite(Number(year)) && Number(year) > 0) return String(year);
  }
  return String(new Date().getFullYear());
}

function normalizeAlbum(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const rawItems = Array.isArray(source.items) ? source.items : [];
  const items = rawItems
    .filter((item) => item && typeof item === 'object')
    .map((item) => ({
      id: item.id,
      imageUrl: text(item.imageUrl).trim(),
      description: text(item.description).trim(),
      descriptionHtml: text(item.descriptionHtml),
      mediaType: item.mediaType === 'video' || isVideoUrl(item.imageUrl) ? 'video' : 'image',
      createdAt: text(item.createdAt)
    }));

  return {
    id: source.id,
    title: text(source.title).trim() || '未命名相册',
    description: text(source.description).trim(),
    descriptionHtml: text(source.descriptionHtml),
    cover: text(source.cover).trim() || DEFAULT_COVER,
    // 兼容旧接口数据（无 coverType 时按链接后缀兜底判断），保证视频封面始终走 <video> 渲染。
    coverType: source.coverType === 'video' || isVideoUrl(source.cover) ? 'video' : 'image',
    createdAt: text(source.createdAt),
    updatedAt: text(source.updatedAt),
    items
  };
}

function albumDateLabel(album) {
  const latest = album.items.length && album.items[0] ? album.items[0].createdAt : '';
  return yearSeason(latest) || yearSeason(album.createdAt);
}

// 相册里图片和视频混排，数量文案按实际组成展示；空相册仍沿用「0 张照片」。
function mediaCountLabel(album) {
  const items = album && Array.isArray(album.items) ? album.items : [];
  let photoCount = 0;
  let videoCount = 0;
  items.forEach((item) => {
    if (item && item.mediaType === 'video') videoCount += 1;
    else photoCount += 1;
  });
  const parts = [];
  if (photoCount || !videoCount) parts.push(`${photoCount} 张照片`);
  if (videoCount) parts.push(`${videoCount} 个视频`);
  return parts.join(' · ');
}

function cardHtml(album, index) {
  const countLabel = mediaCountLabel(album);
  const dateLabel = albumDateLabel(album);
  const cover = album.cover || DEFAULT_COVER;
  const pattern = index % 9;
  const ariaLabel = `打开相册：${album.title}（${countLabel}）`;
  // 服务端已对 Markdown 渲染结果做过 sanitize，优先直接用；缺失时回退为转义后的纯文本。
  const descContent = album.descriptionHtml || (album.description ? escapeHtml(album.description) : '');
  const descHtml = descContent
    ? `<div class="album-card__desc">${descContent}</div>`
    : '';
  const dateHtml = dateLabel
    ? `<span>${escapeHtml(dateLabel)}</span><i aria-hidden="true"></i>`
    : '';
  const infoHtml = `<p class="album-card__info">${dateHtml}<span>${countLabel}</span></p>`;
  // 视频封面用静音 <video> 渲染首帧，播放按钮角标提示可悬停预览；图片封面沿用原有 <img> 与兜底逻辑。
  const coverHtml = album.coverType === 'video'
    ? `<video class="album-card__video" src="${escapeHtml(videoPosterSrc(cover))}" muted loop playsinline`
      + ' preload="metadata" tabindex="-1" aria-hidden="true"></video>'
      + '<span class="album-card__play" aria-hidden="true">▶</span>'
    : `<img src="${escapeHtml(cover)}" alt="${escapeHtml(album.title)}" loading="lazy" decoding="async"`
      + ' referrerpolicy="no-referrer" draggable="false"'
      + ` onerror="this.onerror=null;this.src='${DEFAULT_COVER}'">`;

  return `<article class="album-card album-card--c${pattern}" role="button" tabindex="0"`
    + ` data-album-index="${index}" aria-label="${escapeHtml(ariaLabel)}">`
    + '<span class="album-tape" aria-hidden="true"></span>'
    + '<div class="album-card__photo">'
    + coverHtml
    + '</div>'
    + '<div class="album-card__meta">'
    + `<h2 class="album-card__title">${escapeHtml(album.title)}</h2>`
    + descHtml
    + infoHtml
    + '</div>'
    + '</article>';
}

function notesHtml() {
  return '<div class="album-notes">'
    + '<div class="album-note album-note--left" aria-hidden="true">'
    + '<span class="album-tape album-tape--rose"></span>'
    + '<p class="album-note__quote">此人无话可说，<br>但求对称。</p>'
    + '<p class="album-note__sign">—— ztgd</p>'
    + '</div>'
    + '<div class="album-note album-note--right" aria-hidden="true">'
    + '<span class="album-tape"></span>'
    + '<p>点开任意相册<br>左右翻看照片</p>'
    + '<p class="album-note__arrows">← →</p>'
    + '</div>'
    + '</div>';
}

function wallInnerHtml(list) {
  const cards = list.map((album, index) => cardHtml(album, index)).join('');
  const empty = list.length === 0 ? '<p class="album-empty">还没有相册</p>' : '';
  return cards + empty + notesHtml();
}

function errorHtml() {
  return '<div class="album-error" role="alert">'
    + '<p class="album-error__title">相册加载失败</p>'
    + '<p class="album-error__desc">暂时没能取回相册内容，请检查网络后重试，或刷新页面。</p>'
    + '<button class="album-error__retry" type="button" data-album-retry>重试</button>'
    + '</div>';
}

function viewerHtml() {
  return '<div class="album-viewer" role="dialog" aria-modal="true" aria-hidden="true" aria-label="相册浏览" tabindex="-1">'
    + '<div class="album-viewer__backdrop" data-album-close></div>'
    + '<header class="album-viewer__head">'
    + '<div class="album-viewer__titlewrap">'
    + '<p class="album-viewer__kicker" data-album-kicker>ALBUM</p>'
    + '<h2 class="album-viewer__title" data-album-title></h2>'
    + '</div>'
    + '<div class="album-viewer__tools">'
    + '<span class="album-viewer__count" data-album-count>01 / 01</span>'
    + '<button class="album-viewer__close" type="button" data-album-close aria-label="关闭浏览">'
    + '<span class="album-viewer__close-text">关闭</span>'
    + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">'
    + '<path d="M5 5l14 14M19 5L5 19"/></svg>'
    + '</button>'
    + '</div>'
    + '</header>'
    + '<button class="album-viewer__nav album-viewer__nav--prev" type="button" data-album-prev aria-label="上一张">'
    + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">'
    + '<path d="M15 5l-7 7 7 7"/></svg>'
    + '</button>'
    + '<div class="album-viewer__stage" data-album-stage>'
    + '<figure class="album-viewer__frame" data-album-frame>'
    + '<div class="album-viewer__media" data-album-media></div>'
    + '<figcaption class="album-viewer__cap">'
    + '<span class="album-viewer__capno" data-album-no>No.01</span>'
    + '<span class="album-viewer__captext" data-album-cap></span>'
    + '</figcaption>'
    + '</figure>'
    + '</div>'
    + '<button class="album-viewer__nav album-viewer__nav--next" type="button" data-album-next aria-label="下一张">'
    + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">'
    + '<path d="M9 5l7 7-7 7"/></svg>'
    + '</button>'
    + '<footer class="album-viewer__foot">'
    + '<div class="album-viewer__thumbs" data-album-thumbs aria-label="相册内照片"></div>'
    + '<div class="album-viewer__hint">← → 切换 · Esc 关闭 · 手机左右滑动</div>'
    + '</footer>'
    + '</div>';
}

function pageHtml(list, failed) {
  const wallContent = failed ? errorHtml() : wallInnerHtml(list);
  return '<div class="album-page">'
    + '<header class="album-topbar">'
    + '<a class="album-brand" href="/" data-link aria-label="返回首页">ZTGD<span>的小窝</span></a>'
    + '<nav class="album-topnav" aria-label="主导航">'
    + '<a href="/" data-link>首页</a>'
    + '<a href="/archive" data-link>归档</a>'
    + '<a class="is-active" href="/albums" data-link aria-current="page">相册</a>'
    + '<a href="/about" data-link>关于</a>'
    + '</nav>'
    + '</header>'
    + '<main class="album-main">'
    + '<section class="album-intro">'
    + '<p class="album-intro__kicker">ALBUM · 相册</p>'
    + '<h1 class="album-intro__title">相册</h1>'
    + '<p class="album-intro__sub">把日子过成一张张底片。点开任意一个相册，左右翻看里面的照片。</p>'
    + '</section>'
    + '<section class="album-wall" data-album-wall aria-label="相册列表">'
    + wallContent
    + '</section>'
    + '</main>'
    + `<footer class="album-foot">© ${escapeHtml(currentYear())} ZTGD 的小窝 · 相册</footer>`
    + viewerHtml()
    + '</div>';
}

export default function createAlbums(context) {
  void context;
  let albums = [];
  let loadFailed = false;
  let mounted = false;
  let destroyed = false;
  let cleanups = [];
  let viewer = null;
  let wall = null;
  let els = null;
  let touchX = null;
  let touchY = null;
  let renderToken = 0;

  const state = {
    open: false,
    albumIndex: 0,
    index: 0,
    lastCard: null
  };

  function on(target, type, handler, options) {
    if (!target) return;
    target.addEventListener(type, handler, options);
    cleanups.push(() => target.removeEventListener(type, handler, options));
  }

  async function fetchAlbums() {
    try {
      const data = await api.get(LIST_API);
      const rawList = data && Array.isArray(data.list) ? data.list : [];
      return { list: rawList.map(normalizeAlbum), failed: false };
    } catch (err) {
      return { list: [], failed: true };
    }
  }

  function showMediaError(url, kind) {
    if (!els || !els.media) return;
    const label = kind || '图片';
    els.media.innerHTML = '';
    const p = document.createElement('p');
    p.className = 'album-viewer__error';
    p.appendChild(document.createTextNode(`${label}加载失败：`));
    p.appendChild(document.createTextNode(url));
    p.appendChild(document.createElement('br'));
    p.appendChild(document.createTextNode(`请检查${label}链接是否有效。`));
    els.media.appendChild(p);
  }

  function setCaption(item) {
    if (!els || !els.cap) return;
    els.cap.textContent = '';
    const date = formatDotDate(item.createdAt);
    if (item.description) {
      const main = document.createElement('span');
      main.className = 'album-viewer__capmain';
      // descriptionHtml 由服务端渲染并 sanitize，可直接注入以支持换行和链接。
      main.innerHTML = item.descriptionHtml || escapeHtml(item.description);
      els.cap.appendChild(main);
      if (date) {
        const small = document.createElement('span');
        small.className = 'album-viewer__capdate';
        small.textContent = date;
        els.cap.appendChild(small);
      }
    } else {
      els.cap.textContent = date;
    }
  }

  const thumbLimit = 31;
  let thumbStart = 0;
  let activeThumb = null;

  function buildThumbs(album) {
    if (!els || !els.thumbs) return;
    thumbStart = Math.max(0, Math.min(state.index - Math.floor(thumbLimit / 2), album.items.length - thumbLimit));
    activeThumb = null;
    const fragment = document.createDocumentFragment();
    album.items.slice(thumbStart, thumbStart + thumbLimit).forEach((item, offset) => {
      const i = thumbStart + offset;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'album-thumb';
      button.setAttribute('aria-label', `第 ${i + 1} 张照片`);

      if (item.mediaType === 'video') {
        // 视频不做首帧截图（避免额外解码和跨域问题），用播放符号占位。
        button.classList.add('album-thumb--video');
        const play = document.createElement('span');
        play.className = 'album-thumb__play';
        play.setAttribute('aria-hidden', 'true');
        play.textContent = '▶';
        button.appendChild(play);
      } else {
        const img = document.createElement('img');
        img.src = item.imageUrl || DEFAULT_COVER;
        img.alt = '';
        img.draggable = false;
        img.loading = 'lazy';
        img.referrerPolicy = 'no-referrer';
        img.addEventListener('error', () => {
          if (img.getAttribute('data-fallback') === '1') return;
          img.setAttribute('data-fallback', '1');
          img.src = DEFAULT_COVER;
        });
        button.appendChild(img);
      }

      button.addEventListener('click', () => jumpTo(i));
      fragment.appendChild(button);
    });
    els.thumbs.replaceChildren(fragment);
    els.thumbs.hidden = album.items.length === 0;
  }

  function renderStage(dir) {
    const album = albums[state.albumIndex];
    if (!album || !els || !els.media) return;
    const len = album.items.length;
    const token = ++renderToken;

    els.media.innerHTML = '';

    if (els.frame) {
      els.frame.style.setProperty('--tilt', state.index % 2 === 0 ? '-0.8deg' : '0.7deg');
      els.frame.classList.remove('slide-next', 'slide-prev');
      void els.frame.offsetWidth;
      if (dir === 1) els.frame.classList.add('slide-next');
      else if (dir === -1) els.frame.classList.add('slide-prev');
    }

    if (len === 0) {
      const cover = document.createElement('img');
      cover.src = DEFAULT_COVER;
      cover.alt = album.title;
      cover.draggable = false;
      cover.referrerPolicy = 'no-referrer';
      cover.addEventListener('error', () => {
        if (token !== renderToken || !cover.parentNode) return;
        showMediaError(DEFAULT_COVER, '图片');
      });
      els.media.appendChild(cover);

      if (els.prev) els.prev.hidden = true;
      if (els.next) els.next.hidden = true;
      if (els.count) els.count.hidden = true;
      if (els.thumbs) els.thumbs.hidden = true;
      if (els.no) {
        els.no.hidden = true;
        els.no.textContent = '';
      }
      if (els.cap) els.cap.textContent = '这个相册还没有照片或视频';
      return;
    }

    const item = album.items[state.index];
    if (!item) return;

    if (els.prev) els.prev.hidden = false;
    if (els.next) els.next.hidden = false;
    if (els.count) els.count.hidden = false;
    if (els.thumbs) els.thumbs.hidden = false;
    if (els.no) els.no.hidden = false;

    const url = item.imageUrl || DEFAULT_COVER;
    if (item.mediaType === 'video') {
      // 不自动播放：避免打开相册就突然出声或消耗流量，由用户手动点击播放。
      const video = document.createElement('video');
      video.src = url;
      video.controls = true;
      video.playsInline = true;
      video.preload = 'metadata';
      video.setAttribute('playsinline', '');
      video.setAttribute('webkit-playsinline', '');
      video.addEventListener('error', () => {
        if (token !== renderToken || !video.parentNode) return;
        showMediaError(url, '视频');
      });
      els.media.appendChild(video);
    } else {
      const img = document.createElement('img');
      img.src = url;
      img.alt = item.description || album.title;
      img.draggable = false;
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', () => {
        if (token !== renderToken || !img.parentNode) return;
        showMediaError(url, '图片');
      });
      els.media.appendChild(img);
    }

    if (els.no) els.no.textContent = `No.${pad2(state.index + 1)}`;
    setCaption(item);
    if (els.count) els.count.textContent = `${pad2(state.index + 1)} / ${pad2(len)}`;

    if (els.thumbs) {
      const end = thumbStart + els.thumbs.children.length;
      if ((thumbStart > 0 && state.index <= thumbStart + 3) || (end < len && state.index >= end - 4)) {
        buildThumbs(album);
      }
      if (activeThumb) {
        activeThumb.classList.remove('is-active');
        activeThumb.removeAttribute('aria-current');
      }
      const activeEl = els.thumbs.children[state.index - thumbStart];
      if (activeEl) {
        activeThumb = activeEl;
        activeEl.classList.add('is-active');
        activeEl.setAttribute('aria-current', 'true');
        const left = activeEl.offsetLeft - (els.thumbs.clientWidth - activeEl.offsetWidth) / 2;
        const target = Math.max(0, left);
        if (typeof els.thumbs.scrollTo === 'function') {
          els.thumbs.scrollTo({ left: target, behavior: 'smooth' });
        } else {
          els.thumbs.scrollLeft = target;
        }
      }
    }
  }

  function openAlbum(albumIndex, card) {
    const album = albums[albumIndex];
    if (!album || !viewer || !els) return;
    state.open = true;
    state.albumIndex = albumIndex;
    state.index = 0;
    state.lastCard = card || document.activeElement;

    // 打开查看器时暂停所有封面视频，避免背景里多个视频同时播放分散注意力/耗流量。
    if (wall) {
      Array.prototype.forEach.call(wall.querySelectorAll('.album-card__video'), (video) => {
        video.pause();
        try {
          video.currentTime = 0;
        } catch (err) {
          void 0;
        }
      });
    }

    if (els.title) els.title.textContent = album.title;
    if (els.kicker) {
      const dateLabel = albumDateLabel(album);
      els.kicker.textContent = dateLabel ? `${dateLabel} · ALBUM` : 'ALBUM';
    }

    buildThumbs(album);

    viewer.classList.add('is-open');
    viewer.setAttribute('aria-hidden', 'false');
    document.body.classList.add('album-locked');

    renderStage(0);
    viewer.focus({ preventScroll: true });
  }

  function closeViewer() {
    if (!state.open || !viewer) return;
    state.open = false;
    viewer.classList.remove('is-open');
    viewer.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('album-locked');
    const card = state.lastCard;
    state.lastCard = null;
    if (card && card.isConnected && typeof card.focus === 'function') {
      card.focus({ preventScroll: true });
    }
  }

  function go(dir) {
    if (!state.open) return;
    const album = albums[state.albumIndex];
    if (!album) return;
    const len = album.items.length;
    if (len <= 0) return;
    state.index = (state.index + dir + len) % len;
    renderStage(dir);
  }

  function jumpTo(target) {
    if (!state.open) return;
    const album = albums[state.albumIndex];
    if (!album) return;
    const len = album.items.length;
    if (!Number.isInteger(target) || target < 0 || target >= len) return;
    if (target === state.index) return;
    const dir = target > state.index ? 1 : -1;
    state.index = target;
    renderStage(dir);
  }

  function onDocumentKeydown(event) {
    if (!state.open) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeViewer();
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      go(1);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      go(-1);
    }
  }

  function onTouchStart(event) {
    // 触摸落在视频控件上时不记手势起点，否则拖动进度条会被误判为左右翻页。
    if (!state.open || event.touches.length !== 1 || (event.target && event.target.closest && event.target.closest('video'))) {
      touchX = null;
      touchY = null;
      return;
    }
    touchX = event.touches[0].clientX;
    touchY = event.touches[0].clientY;
  }

  function onTouchEnd(event) {
    if (touchX === null) return;
    const touch = event.changedTouches && event.changedTouches[0];
    if (!touch) {
      touchX = null;
      touchY = null;
      return;
    }
    const dx = touch.clientX - touchX;
    const dy = touch.clientY - touchY;
    touchX = null;
    touchY = null;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      go(dx < 0 ? 1 : -1);
    }
  }

  function onWallClick(event) {
    if (!event.target || !event.target.closest) return;
    const retry = event.target.closest('[data-album-retry]');
    if (retry) {
      retryAlbums(retry);
      return;
    }
    // 描述里的链接必须能正常跳转，不能被整卡点击劫持成打开相册；
    // 站内链接由 router 在 document 级拦截 a[data-link]，这里直接放行即可。
    if (event.target.closest('a')) return;
    const card = event.target.closest('.album-card');
    if (!card || !wall || !wall.contains(card)) return;
    const index = Number(card.getAttribute('data-album-index'));
    if (!Number.isInteger(index)) return;
    openAlbum(index, card);
  }

  function onWallKeydown(event) {
    if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Spacebar') return;
    if (!event.target || !event.target.closest) return;
    // 焦点落在卡片内链接上时回车应触发链接，而不是同时打开相册。
    if (event.target.closest('a')) return;
    const card = event.target.closest('.album-card');
    if (!card) return;
    event.preventDefault();
    const index = Number(card.getAttribute('data-album-index'));
    if (!Number.isInteger(index)) return;
    openAlbum(index, card);
  }

  function prefersReducedMotion() {
    return typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  // 视频封面的 error 事件不冒泡，且 retryAlbums 会整块重绘 wall，
  // 因此每次渲染后都重新给新节点绑定：加载失败就换回默认封面图，避免留下黑块。
  function bindCoverVideos() {
    if (!wall) return;
    Array.prototype.forEach.call(wall.querySelectorAll('.album-card__video'), (video) => {
      if (video.getAttribute('data-cover-bound') === '1') return;
      video.setAttribute('data-cover-bound', '1');
      video.addEventListener('error', () => {
        const parent = video.parentNode;
        if (!parent) return;
        const img = document.createElement('img');
        img.src = DEFAULT_COVER;
        img.alt = '';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
        img.draggable = false;
        parent.replaceChild(img, video);
        const play = parent.querySelector('.album-card__play');
        if (play) play.remove();
      });
    });
  }

  // 悬停播放用事件委托挂在 wall 上，只需绑定一次，destroy 时由 on() 统一清理。
  function onWallMouseOver(event) {
    if (!wall || !event.target || !event.target.closest) return;
    const card = event.target.closest('.album-card');
    if (!card || !wall.contains(card)) return;
    // 鼠标在卡片内部子元素间移动会反复触发 mouseover，relatedTarget 仍在卡片内就忽略。
    if (event.relatedTarget && card.contains(event.relatedTarget)) return;
    const video = card.querySelector('.album-card__video');
    if (!video || prefersReducedMotion()) return;
    const result = video.play();
    if (result && typeof result.catch === 'function') result.catch(() => {});
  }

  function onWallMouseOut(event) {
    if (!wall || !event.target || !event.target.closest) return;
    const card = event.target.closest('.album-card');
    if (!card || !wall.contains(card)) return;
    if (event.relatedTarget && card.contains(event.relatedTarget)) return;
    const video = card.querySelector('.album-card__video');
    if (!video) return;
    video.pause();
    try {
      // 回到首帧，下次悬停重新开始预览。
      video.currentTime = 0;
    } catch (err) {
      void 0;
    }
  }

  async function retryAlbums(button) {
    if (!wall) return;
    if (button) {
      button.disabled = true;
      button.textContent = '加载中…';
    }
    const result = await fetchAlbums();
    if (destroyed || !wall) return;
    albums = result.list;
    loadFailed = result.failed;
    if (result.failed) {
      if (button) {
        button.disabled = false;
        button.textContent = '重试';
      }
      const desc = wall.querySelector('.album-error__desc');
      if (desc) desc.textContent = '还是没有连上，请稍后再试，或刷新页面。';
      return;
    }
    wall.innerHTML = wallInnerHtml(albums);
    bindCoverVideos();
  }

  function bindViewer() {
    els = {
      kicker: viewer.querySelector('[data-album-kicker]'),
      title: viewer.querySelector('[data-album-title]'),
      count: viewer.querySelector('[data-album-count]'),
      frame: viewer.querySelector('[data-album-frame]'),
      media: viewer.querySelector('[data-album-media]'),
      no: viewer.querySelector('[data-album-no]'),
      cap: viewer.querySelector('[data-album-cap]'),
      thumbs: viewer.querySelector('[data-album-thumbs]'),
      stage: viewer.querySelector('[data-album-stage]'),
      prev: viewer.querySelector('[data-album-prev]'),
      next: viewer.querySelector('[data-album-next]')
    };

    Array.prototype.forEach.call(viewer.querySelectorAll('[data-album-close]'), (btn) => {
      on(btn, 'click', closeViewer);
    });
    on(els.prev, 'click', () => go(-1));
    on(els.next, 'click', () => go(1));
    on(els.stage, 'click', (event) => {
      if (event.target === els.stage) closeViewer();
    });
    on(viewer, 'touchstart', onTouchStart, { passive: true });
    on(viewer, 'touchend', onTouchEnd, { passive: true });
  }

  return {
    async render() {
      const result = await fetchAlbums();
      albums = result.list;
      loadFailed = result.failed;
      return pageHtml(albums, loadFailed);
    },

    mount() {
      if (mounted || destroyed) return;
      mounted = true;
      wall = document.querySelector('.album-wall');
      viewer = document.querySelector('.album-viewer');
      if (viewer) {
        // #view 带 transform（motion.css），fixed 会相对它定位；挂到 body 下才能盖满视口
        document.body.appendChild(viewer);
      }
      if (wall) {
        on(wall, 'click', onWallClick);
        on(wall, 'keydown', onWallKeydown);
        on(wall, 'mouseover', onWallMouseOver);
        on(wall, 'mouseout', onWallMouseOut);
        bindCoverVideos();
      }
      if (viewer) bindViewer();
      on(document, 'keydown', onDocumentKeydown);
    },

    destroy() {
      destroyed = true;
      state.open = false;
      state.lastCard = null;
      cleanups.forEach((fn) => {
        try {
          fn();
        } catch (err) {
          void 0;
        }
      });
      cleanups = [];
      if (viewer) {
        viewer.classList.remove('is-open');
        viewer.setAttribute('aria-hidden', 'true');
        if (viewer.parentNode) viewer.parentNode.removeChild(viewer);
      }
      document.body.classList.remove('album-locked');
      renderToken += 1;
      touchX = null;
      touchY = null;
      state.albumIndex = 0;
      state.index = 0;
      els = null;
      wall = null;
      viewer = null;
      albums = [];
      mounted = false;
    }
  };
}
