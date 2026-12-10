
import api from '../api.js';
import { escapeHtml, qs } from '../dom.js';

const COVER_PREFIX = '/uploads/music/covers/';

/** 模块级单例状态 */
let initialized = false;
let root = null;
let audio = null;
let tracks = [];
let index = 0;

/** 只接受本地封面路径，其它一律用占位块（防外链/注入）。 */
function safeCoverSrc(track) {
  const raw = String((track && track.cover) || '');
  if (raw.indexOf(COVER_PREFIX) !== 0) return '';
  const rest = raw.slice(COVER_PREFIX.length);
  return /^[a-f0-9]{40}\.jpg$/.test(rest) ? raw : '';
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
    return;
  }

  nameNode.innerHTML = escapeHtml(track.name || '未命名');
  artistNode.innerHTML = escapeHtml(track.artist || '未知歌手');
  const src = safeCoverSrc(track);
  coverNode.innerHTML = src
    ? `<img class="mp-cover-img" src="${escapeHtml(src)}" alt="封面">`
    : '<span class="mp-cover-ph" aria-hidden="true">♪</span>';
  if (playBtn) { playBtn.textContent = '▶'; playBtn.setAttribute('aria-label', '播放'); }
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
}

/** 下一首：只切曲并渲染，不重设 src、不触发播放。 */
function onNextClick() {
  if (!tracks.length) return;
  index = (index + 1) % tracks.length;
  render();
  setNotice('已切换到下一首，点播放按钮开始');
}

/** 封面点击委托：仅打开 WebGL 弹窗，绝不播放。 */
function onCoverClick(event) {
  let target = event.target;
  while (target && target !== root && !(target.hasAttribute && target.hasAttribute('data-mp-cover'))) {
    target = target.parentNode;
  }
  if (!target || target === root) return;
  const track = tracks[index];
  if (!track) return;
  import('./musicModal.js')
    .then((mod) => mod.openMusicModal(track))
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
    });
    audio.addEventListener('error', () => setNotice('该歌曲暂无可用音源，点下一首试试'));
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
  initialized = false;
  root = null;
  audio = null;
  tracks = [];
  index = 0;
}

export default { initMusicPlayer, destroy };
