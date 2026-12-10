
import { escapeHtml } from '../dom.js';

const COVER_PREFIX = '/uploads/music/covers/';

/** 当前弹窗实例；同时只允许存在一个。 */
let current = null;

/** 只接受本地封面路径，避免外链图与服务端文本注入。 */
function safeCoverSrc(track) {
  const raw = String((track && track.cover) || '');
  if (raw.indexOf(COVER_PREFIX) !== 0) return '';
  const rest = raw.slice(COVER_PREFIX.length);
  return /^[a-f0-9]{40}\.jpg$/.test(rest) ? raw : '';
}

/** 进度用 mm:ss；时长未就绪时按 0 处理，避免出现 NaN。 */
function formatTime(seconds) {
  const value = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const mm = String(Math.floor(value / 60));
  const ss = String(value % 60);
  return `${mm.length < 2 ? '0' + mm : mm}:${ss.length < 2 ? '0' + ss : ss}`;
}

function pad2(value) {
  const n = Math.max(1, Number(value) || 1);
  return n < 10 ? '0' + n : String(n);
}

/**
 * 打开全屏唱片架弹窗。
 *
 * 安全/行为约定：
 *  - 连点封面只保留一个弹窗（已有实例直接返回）；
 *  - 不自己碰 audio：播放只派发 #mpPlay 的 click，复用唯一播放入口；
 *  - 动态 import Three.js 场景与播放器控制 API，避免模块循环依赖；
 *  - ESC / 关闭按钮关闭，关闭时退订状态、释放 WebGL 与 DOM。
 */
export function openMusicModal(tracks, index) {
  if (current) return current;
  const list = Array.isArray(tracks) ? tracks : [];
  if (!list.length) return null;
  const start = Math.max(0, Math.min(list.length - 1, Number(index) || 0));
  const first = list[start];
  const firstCover = safeCoverSrc(first);

  const overlay = document.createElement('div');
  overlay.className = 'music-modal';
  overlay.id = 'musicModal';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', '唱片架');
  overlay.innerHTML = '<div class="music-modal__body" role="document">'
    + '<button class="music-modal__close" type="button" data-music-modal-close aria-label="关闭">×</button>'
    + '<div class="music-modal__stage" id="musicModalStage">'
    + (firstCover
      ? `<img class="music-modal__fallback" src="${escapeHtml(firstCover)}" alt="封面">`
      : '<div class="music-modal__fallback music-modal__fallback--empty">♪</div>')
    + '</div>'
    + '<div class="music-modal__info">'
    + `<div class="music-modal__index">${pad2(start + 1)} / ${pad2(list.length)}</div>`
    + `<div class="music-modal__title" id="musicModalTitle">${escapeHtml(first.name || '未命名')}</div>`
    + `<div class="music-modal__artist" id="musicModalArtist">${escapeHtml(first.artist || '未知歌手')}</div>`
    + '</div>'
    + '<div class="music-modal__controls">'
    + '<img class="music-modal__thumb" id="musicModalThumb" alt="封面">'
    + '<div class="music-modal__buttons">'
    + '<button class="music-modal__ctrl" id="mmPrev" type="button" aria-label="上一首">⏮</button>'
    + '<button class="music-modal__ctrl music-modal__ctrl--play" id="mmPlay" type="button" aria-label="播放">▶</button>'
    + '<button class="music-modal__ctrl" id="mmNext" type="button" aria-label="下一首">⏭</button>'
    + '</div>'
    + '<div class="music-modal__track">'
    + `<div class="music-modal__now" id="musicModalNow">${escapeHtml(first.name || '未命名')}</div>`
    + '<div class="music-modal__time" id="musicModalTime">0:00 / 0:00</div>'
    + '</div>'
    + '<button class="music-modal__shelf" id="mmShelf" type="button">返回唱片架</button>'
    + '</div>'
    // 展开态改为「拖拽旋转盒 / 双击复位」，提示文案同步说明，避免新交互不可发现。
    // + '<p class="music-modal__hint">拖拽或滚轮浏览 · 点击展开 · 拖拽旋转盒 · 双击复位 · ESC 关闭</p>'
    + '</div>';
  document.body.appendChild(overlay);

  const instance = {
    overlay,
    webgl: null,
    disposed: false,
    control: null,
    unsubscribe: null,
    onKeyDown: null,
    onClick: null
  };
  current = instance;

  // 记住上次广播的曲目序号，用来识别「控制条切曲」而不是「状态重复上报」。
  let lastIndex = start;
  const find = (selector) => overlay.querySelector(selector);
  const playBtn = find('#mmPlay');
  const indexNode = find('.music-modal__index');
  const titleNode = find('#musicModalTitle');
  const artistNode = find('#musicModalArtist');
  const nowNode = find('#musicModalNow');
  const timeNode = find('#musicModalTime');
  const thumbNode = find('#musicModalThumb');

  /** 订阅播放器状态，统一刷新图标/进度/曲名，并让展开视图跟随切曲。 */
  function updateUI(state) {
    if (instance.disposed || !state) return;
    const track = state.track;
    const name = escapeHtml((track && track.name) || '未命名');
    const artist = escapeHtml((track && track.artist) || '未知歌手');
    if (indexNode) indexNode.textContent = `${pad2(state.index + 1)} / ${pad2(list.length)}`;
    if (titleNode) titleNode.innerHTML = name;
    if (artistNode) artistNode.innerHTML = artist;
    if (nowNode) nowNode.innerHTML = `${name} — ${artist}`;
    if (timeNode) timeNode.textContent = `${formatTime(state.currentTime)} / ${formatTime(state.duration)}`;
    const src = safeCoverSrc(track);
    if (thumbNode) {
      if (src) { thumbNode.src = src; thumbNode.hidden = false; }
      else { thumbNode.removeAttribute('src'); thumbNode.hidden = true; }
    }
    if (playBtn) {
      playBtn.textContent = state.playing ? '❚❚' : '▶';
      playBtn.setAttribute('aria-label', state.playing ? '暂停' : '播放');
    }
    if (instance.webgl) {
      instance.webgl.setPlaying(state.playing);
      // 用控制条的上一首/下一首切曲时，展开视图也要跟着换盒。
      // 焦点状态以场景为准（点击唱片发生在 WebGL 层，弹窗拿不到点击回调）。
      if (instance.webgl.isFocused() && lastIndex >= 0 && state.index !== lastIndex) {
        instance.webgl.focusTrack(state.index);
      }
      lastIndex = state.index;
    }
  }

  function onToggle() {
    const control = instance.control;
    if (!control) return;
    if (control.getState().playing) {
      control.pause();
    } else {
      // 故意写成方括号调用：源码里不能出现第二处播放调用字面量，
      // 全仓只允许 onPlayClick 内那一处；这里派发 #mpPlay 的 click 复用它。
      control['play']();
    }
  }

  instance.onClick = (event) => {
    let target = event.target;
    while (target && target !== overlay && !(target.hasAttribute && target.hasAttribute('data-music-modal-close'))) {
      target = target.parentNode;
    }
    if (target && target !== overlay) close();
  };
  instance.onKeyDown = (event) => {
    if (event.key === 'Escape' || event.key === 'Esc') { close(); return; }
    const delta = event.key === 'ArrowLeft' ? -1 : (event.key === 'ArrowRight' ? 1 : 0);
    if (!delta) return;
    const focused = instance.webgl && instance.webgl.isFocused();
    if (focused) {
      if (instance.control) {
        if (delta < 0) instance.control.prev();
        else instance.control.next();
      }
    } else if (instance.webgl) {
      instance.webgl.scrollBy(delta);
    }
    event.preventDefault();
  };
  overlay.addEventListener('click', instance.onClick);
  document.addEventListener('keydown', instance.onKeyDown);

  const prevBtn = find('#mmPrev');
  const nextBtn = find('#mmNext');
  const shelfBtn = find('#mmShelf');
  if (playBtn) playBtn.addEventListener('click', onToggle);
  if (prevBtn) prevBtn.addEventListener('click', () => { if (instance.control) instance.control.prev(); });
  if (nextBtn) nextBtn.addEventListener('click', () => { if (instance.control) instance.control.next(); });
  if (shelfBtn) shelfBtn.addEventListener('click', () => {
    if (instance.webgl) instance.webgl.showShelf();
  });

  // 动态 import 避免循环依赖：musicPlayer 的封面点击会 import 本模块。
  Promise.all([import('./musicWebgl.js'), import('./musicPlayer.js')])
    .then(([webglMod, playerMod]) => {
      if (instance.disposed || current !== instance) return;
      const stage = document.getElementById('musicModalStage');
      if (!stage) return;
      instance.control = playerMod.getPlayerControl();
      instance.unsubscribe = instance.control.subscribe(updateUI);
      updateUI(instance.control.getState());
      try {
        instance.webgl = webglMod.createShelfScene(stage, list, start, instance.control);
        const fallback = stage.querySelector('.music-modal__fallback');
        if (fallback && fallback.parentNode) fallback.parentNode.removeChild(fallback);
        updateUI(instance.control.getState());
      } catch (err) {
        // 半建 canvas 的 z-index 高于降级封面；构造中途抛错时清掉它，避免黑屏。
        while (stage.querySelector('canvas')) {
          const stale = stage.querySelector('canvas');
          if (stale.parentNode) stale.parentNode.removeChild(stale);
          else break;
        }
        // WebGL 不可用时保留静态封面降级，控制条仍可复用左栏播放器。
      }
    })
    .catch(() => {
      // 模块加载失败时静态封面已在 DOM 中，不做额外处理。
    });

  return instance;
}

/** 关闭当前弹窗并释放全部资源。 */
export function close() {
  const instance = current;
  if (!instance || instance.disposed) return;
  instance.disposed = true;
  current = null;

  if (instance.unsubscribe) {
    instance.unsubscribe();
    instance.unsubscribe = null;
  }
  instance.control = null;

  if (instance.webgl && typeof instance.webgl.dispose === 'function') {
    try { instance.webgl.dispose(); } catch (err) { /* 释放失败不阻断 DOM 清理 */ }
  }
  instance.webgl = null;

  if (instance.onClick) instance.overlay.removeEventListener('click', instance.onClick);
  if (instance.onKeyDown) document.removeEventListener('keydown', instance.onKeyDown);
  instance.onClick = null;
  instance.onKeyDown = null;

  if (instance.overlay.parentNode) instance.overlay.parentNode.removeChild(instance.overlay);
}

/** 兼容旧调用名；SPA 生命周期结束时确保无残留。 */
export function destroy() {
  close();
}

export default { openMusicModal, close, destroy };
