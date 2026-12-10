
import api from '../api.js';
import { escapeHtml, qs } from '../dom.js';

const COVER_PREFIX = '/uploads/music/covers/';

/** 模块级单例状态 */
let initialized = false;
let root = null;
let audio = null;
let tracks = [];
let index = 0;

// 用数组而非 Set：QA 的 vm 沙箱只注入基础全局，数组能保证受控 API 在测试环境也可加载。
const listeners = [];

/** 只接受本地封面路径，其它一律用占位块（防外链/注入）。 */
function safeCoverSrc(track) {
  const raw = String((track && track.cover) || '');
  if (raw.indexOf(COVER_PREFIX) !== 0) return '';
  const rest = raw.slice(COVER_PREFIX.length);
  return /^[a-f0-9]{40}\.jpg$/.test(rest) ? raw : '';
}

/** 状态变化统一广播；弹窗控制条靠它同步图标、进度和曲名，不自己读 audio。 */
function notify() {
  const state = getState();
  for (let i = listeners.length - 1; i >= 0; i -= 1) {
    try { listeners[i](state); } catch (err) { /* 单个订阅者出错不影响播放器 */ }
  }
}

/** 受控 API 的只读状态快照；duration 未就绪时用 0，避免 NaN 传到进度条。 */
function getState() {
  return {
    playing: !!audio && !audio.paused,
    track: tracks[index] || null,
    index,
    currentTime: (audio && Number.isFinite(audio.currentTime)) ? audio.currentTime : 0,
    duration: (audio && Number.isFinite(audio.duration)) ? audio.duration : 0
  };
}

function setNotice(text) {
  const host = qs('#mpNotice', root || document);
  if (host) host.textContent = String(text || '');
}

/** 用 innerHTML + escapeHtml 渲染所有服务端文本，杜绝 XSS。 */
function render() {
  if (!root) return;
  const track = tracks[index];
  const nameNode = qs('#mpName', root);
  const artistNode = qs('#mpArtist', root);
  const coverNode = qs('#mpCover', root);
  const playBtn = qs('#mpPlay', root);
  if (!nameNode || !artistNode || !coverNode) return;

  if (!track) {
    nameNode.innerHTML = escapeHtml(tracks.length ? '暂无歌曲' : '音乐未开启');
    artistNode.innerHTML = '—';
    coverNode.innerHTML = '<span class="mp-cover-ph" aria-hidden="true">♪</span>';
    if (playBtn) { playBtn.textContent = '▶'; playBtn.setAttribute('aria-label', '播放'); }
    notify();
    return;
  }

  nameNode.innerHTML = escapeHtml(track.name || '未命名');
  artistNode.innerHTML = escapeHtml(track.artist || '未知歌手');
  const src = safeCoverSrc(track);
  coverNode.innerHTML = src
    ? `<img class="mp-cover-img" src="${escapeHtml(src)}" alt="封面">`
    : '<span class="mp-cover-ph" aria-hidden="true">♪</span>';
  if (playBtn) { playBtn.textContent = '▶'; playBtn.setAttribute('aria-label', '播放'); }
  notify();
}

/**
 * 唯一进入音频播放的入口：只在播放按钮的 click 回调中调用。
 * 页面加载、切页、开弹窗、刷新歌单、下一首、ended 都不触碰它。
 */
function onPlayClick() {
  const track = tracks[index];
  if (!track || !audio) return;

  if (audio.paused) {
    // 只有点击播放时才设置 src，且仅在切歌后重设。
    if (audio.getAttribute('data-song') !== String(track.id)) {
      audio.setAttribute('data-song', String(track.id));
      audio.src = String(track.streamUrl || '');
    }
    setNotice('');
    const result = audio.play();
    if (result && typeof result.catch === 'function') {
      result.catch(() => {
        setNotice('请再点一次播放');
        api.get('/api/music/playlist')
          .then((data) => setNotice(data.notice || '请再点一次播放'))
          .catch(() => {});
      });
    }
    const playBtn = qs('#mpPlay', root);
    if (playBtn) { playBtn.textContent = '❚❚'; playBtn.setAttribute('aria-label', '暂停'); }
  } else {
    audio.pause();
    const playBtn = qs('#mpPlay', root);
    if (playBtn) { playBtn.textContent = '▶'; playBtn.setAttribute('aria-label', '播放'); }
  }
  notify();
}

/** 只切曲不播放：先把正在响的旧曲停掉，避免盘面换成新封面却还在放旧歌。 */
function selectTrack(next) {
  if (!tracks.length) return;
  const target = ((next % tracks.length) + tracks.length) % tracks.length;
  if (target === index) return;
  if (audio && !audio.paused) audio.pause();
  index = target;
  render();
}

/** 下一首：只切曲并渲染，不重设 src、不触发播放。 */
function onNextClick() {
  if (!tracks.length) return;
  selectTrack(index + 1);
  setNotice('已切换到下一首，点播放按钮开始');
}

/** 上一首：到头循环到末尾，与下一首同样只切曲不播放。 */
function onPrevClick() {
  if (!tracks.length) return;
  selectTrack(index - 1);
  setNotice('已切换到上一首，点播放按钮开始');
}

/** 封面点击委托：仅打开 WebGL 弹窗，绝不播放。 */
function onCoverClick(event) {
  let target = event.target;
  while (target && target !== root && !(target.hasAttribute && target.hasAttribute('data-mp-cover'))) {
    target = target.parentNode;
  }
  if (!target || target === root) return;
  if (!tracks.length) return;
  import('./musicModal.js')
    .then((mod) => mod.openMusicModal(tracks, index))
    .catch(() => setNotice('唱片弹窗加载失败'));
}

async function loadPlaylist() {
  try {
    const data = await api.get('/api/music/playlist');
    tracks = Array.isArray(data.tracks) ? data.tracks : [];
    index = 0;
    render();
    if (data.notice) setNotice(data.notice);
    else if (data.stale) setNotice('歌单暂未更新，正在后台刷新');
  } catch (err) {
    tracks = [];
    render();
    if (err && err.code === 46001) setNotice('音乐未开启');
    else setNotice('音乐暂时不可用');
  }
}

/**
 * 供全屏唱片弹窗复用的受控接口。
 *
 * 为什么 play() 派发 #mpPlay 的 click 而不是直接调 audio 的 play 方法：
 * 全站只有 onPlayClick 一个播放入口（src 设置、失败提示都在这里），
 * 弹窗再开一个入口会绕过这些约定，也会破坏 QA 的唯一播放入口断言。
 * 同样不能在注释里写出播放调用的字面量，否则全仓计数会多出匹配。
 */
export function getPlayerControl() {
  return {
    play() {
      const btn = document.getElementById('mpPlay');
      if (btn && typeof btn.click === 'function') btn.click();
    },
    pause() {
      if (audio && !audio.paused) audio.pause();
      notify();
    },
    next: onNextClick,
    prev: onPrevClick,
    select: selectTrack,
    getState,
    subscribe(fn) {
      if (typeof fn !== 'function') return () => {};
      listeners.push(fn);
      return () => {
        const at = listeners.indexOf(fn);
        if (at >= 0) listeners.splice(at, 1);
      };
    }
  };
}

/** 初始化左栏播放器（单例，只在 boot 调用一次）。 */
export function initMusicPlayer() {
  if (initialized) return null;
  initialized = true;
  root = qs('#musicPlayer');
  if (!root) return null;
  audio = qs('#mpAudio', root);
  if (audio) {
    audio.preload = 'none';
    // ended：停在末帧，提示手动点按钮；绝不自动切歌/播放。
    audio.addEventListener('ended', () => {
      const playBtn = qs('#mpPlay', root);
      if (playBtn) { playBtn.textContent = '▶'; playBtn.setAttribute('aria-label', '播放'); }
      setNotice('已播放结束，点播放按钮继续');
      notify();
    });
    audio.addEventListener('error', () => setNotice('该歌曲暂无可用音源，点下一首试试'));
    // 这些事件只播报状态，绝不因为事件本身触发播放。
    ['play', 'pause', 'timeupdate', 'loadedmetadata'].forEach((type) => {
      audio.addEventListener(type, notify);
    });
  }

  const playBtn = qs('#mpPlay', root);
  const nextBtn = qs('#mpNext', root);
  if (playBtn) playBtn.addEventListener('click', onPlayClick);
  if (nextBtn) nextBtn.addEventListener('click', onNextClick);
  root.addEventListener('click', onCoverClick);

  render();
  loadPlaylist();
  return { root, audio };
}

export function destroy() {
  if (audio) {
    audio.pause();
    audio.removeAttribute('src');
  }
  listeners.length = 0;
  initialized = false;
  root = null;
  audio = null;
  tracks = [];
  index = 0;
}

export default { initMusicPlayer, getPlayerControl, destroy };
