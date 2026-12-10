
import { escapeHtml } from '../dom.js';

const COVER_PREFIX = '/uploads/music/covers/';

/** 当前弹窗实例；同时只允许存在一个。 */
let current = null;

/** 只接受本地封面路径。 */
function safeCoverSrc(track) {
  const raw = String((track && track.cover) || '');
  if (raw.indexOf(COVER_PREFIX) !== 0) return '';
  const rest = raw.slice(COVER_PREFIX.length);
  return /^[a-f0-9]{40}\.jpg$/.test(rest) ? raw : '';
}

/**
 * 打开唱片大弹窗。
 *
 * 安全/行为约定：
 *  - 连点封面只保留一个弹窗（已有实例直接返回）；
 *  - 全程不触碰 audio 元素，不触发任何播放；
 *  - 动态 import Three.js 场景，加载失败时降级为封面大图 + 静态 CD 框；
 *  - ESC / 关闭按钮 / 背景点击关闭，关闭时释放 WebGL 与 DOM。
 */
export function openMusicModal(track) {
  if (current) return current;
  if (!track) return null;

  const coverSrc = safeCoverSrc(track);
  const overlay = document.createElement('div');
  overlay.className = 'music-modal';
  overlay.id = 'musicModal';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', '唱片封面');
  overlay.innerHTML = '<div class="music-modal__backdrop" data-music-modal-close></div>'
    + '<div class="music-modal__body" role="document">'
    + '<button class="music-modal__close" type="button" data-music-modal-close aria-label="关闭">×</button>'
    + '<div class="music-modal__stage" id="musicModalStage">'
    + (coverSrc
      ? `<img class="music-modal__fallback" src="${escapeHtml(coverSrc)}" alt="封面">`
      : '<div class="music-modal__fallback music-modal__fallback--empty">♪</div>')
    + '</div>'
    + '<div class="music-modal__info">'
    + `<div class="music-modal__title">${escapeHtml(track.name || '未命名')}</div>`
    + `<div class="music-modal__artist">${escapeHtml(track.artist || '未知歌手')}</div>`
    + '<p class="music-modal__hint">点击关闭或按 ESC 返回 · 播放请点左栏播放按钮</p>'
    + '</div>'
    + '</div>';
  document.body.appendChild(overlay);

  const instance = {
    overlay,
    coverSrc,
    webgl: null,
    disposed: false,
    onKeyDown: null,
    onClick: null
  };
  current = instance;

  instance.onClick = (event) => {
    let target = event.target;
    while (target && target !== overlay && !(target.hasAttribute && target.hasAttribute('data-music-modal-close'))) {
      target = target.parentNode;
    }
    if (target && target !== overlay) close();
  };
  instance.onKeyDown = (event) => {
    if (event.key === 'Escape' || event.key === 'Esc') close();
  };
  overlay.addEventListener('click', instance.onClick);
  document.addEventListener('keydown', instance.onKeyDown);

  // 按需加载 WebGL 场景；失败时保留上面的静态封面降级。
  import('./musicWebgl.js')
    .then((mod) => {
      if (instance.disposed || current !== instance) return;
      const stage = document.getElementById('musicModalStage');
      if (!stage) return;
      instance.webgl = mod.createCdScene(stage, coverSrc);
    })
    .catch(() => {
      // 降级：静态封面已在 DOM 中，无需额外处理。
    });

  return instance;
}

/** 关闭当前弹窗并释放全部资源。 */
export function close() {
  const instance = current;
  if (!instance || instance.disposed) return;
  instance.disposed = true;
  current = null;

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
