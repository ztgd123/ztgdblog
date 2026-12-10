
import api from '../../api.js';
import { escapeHtml, qs } from '../../dom.js';

const POLL_INTERVAL_MS = 3000;
const MAX_POLL_MS = 5 * 60 * 1000;

/** 模块级轮询与绑定状态（设置页同一时刻只有一个实例）。 */
let timer = null;
let rootRef = null;
let onClickRef = null;
let startedAt = 0;
let stopped = false;
let toastFn = null;

function toast(message, type) {
  if (typeof toastFn === 'function') toastFn(message, type);
}

/** 北京时间风格的本地展示（不引入额外依赖）。 */
function displayTime(iso) {
  const raw = String(iso || '');
  if (!raw) return '';
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} `
    + `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

/** 根据状态生成面板主体 HTML（所有服务端文本 escapeHtml）。 */
export function renderMusicQrPanel(status) {
  const state = status && status.login ? status.login.status : 'none';
  const nickname = status && status.login ? String(status.login.nickname || '') : '';
  const lastOkAt = status && status.login ? status.login.lastOkAt : '';
  const cacheInfo = status && status.cache ? status.cache : null;

  let badge = '未登录';
  let badgeClass = 'music-qr-badge--none';
  let body = '';

  if (state === 'ok') {
    badge = '已登录';
    badgeClass = 'music-qr-badge--ok';
    body = '<div class="music-qr-ok">'
      + '<div class="music-qr-ok__mark">✓</div>'
      + `<p class="music-qr-ok__text">已登录${nickname ? `：${escapeHtml(nickname)}` : ''}</p>`
      + (lastOkAt ? `<p class="music-qr-ok__time">登录时间：${escapeHtml(displayTime(lastOkAt))}</p>` : '')
      + '<div class="music-qr-actions">'
      + '<button class="btn-ghost" type="button" data-music-qr-start>重新扫码</button>'
      + '<button class="btn-ghost" type="button" data-music-qr-refresh>刷新歌单</button>'
      + '<button class="btn-ghost" type="button" data-music-qr-clear>清空会话</button>'
      + '</div>'
      + '</div>';
  } else if (state === 'expired') {
    badge = '登录已失效';
    badgeClass = 'music-qr-badge--expired';
    body = '<div class="music-qr-expired">'
      + '<p class="music-qr-expired__title">登录已失效，请重新扫码</p>'
      + '<p class="muted">会员歌曲暂时无法播放，重新扫码后即可恢复。</p>'
      + '<div class="music-qr-actions">'
      + '<button class="btn-primary" type="button" data-music-qr-start>去扫码</button>'
      + '<button class="btn-ghost" type="button" data-music-qr-clear>清空会话</button>'
      + '</div>'
      + '</div>';
  } else {
    body = '<div class="music-qr-idle">'
      + '<p class="muted">尚未登录网易云。会员歌单需要扫码授权，Cookie 只保存在服务端，不会下发到浏览器。</p>'
      + '<div class="music-qr-actions">'
      + '<button class="btn-primary" type="button" data-music-qr-start>获取二维码</button>'
      + '</div>'
      + '</div>';
  }

  const cacheLine = cacheInfo && cacheInfo.updatedAt
    ? `<span class="music-qr-cache">歌单缓存：${escapeHtml(displayTime(cacheInfo.updatedAt))} · ${Number(cacheInfo.trackCount) || 0} 首${cacheInfo.stale ? ' · 已过期' : ''}</span>`
    : '<span class="music-qr-cache">歌单缓存：暂无</span>';

  return '<div class="panel__head">'
    + '<h2 class="panel__title">网易云登录</h2>'
    + `<span class="panel__badge music-qr-badge ${badgeClass}" data-music-qr-badge>${escapeHtml(badge)}</span>`
    + '</div>'
    + `<div class="music-qr-body" data-music-qr-body>${body}</div>`
    + `<div class="music-qr-cache-line">${cacheLine}</div>`
    + '<p class="panel__desc">请用网易云 App 扫码（不是微信）。二维码为本地生成，不请求第三方图床；'
    + '若扫码失败，可点下方文字链接手动打开网易云登录页。</p>'
    + '<a class="music-qr-fallback" href="https://music.163.com/login" target="_blank" rel="noopener">'
    + '手动打开网易云登录页 ↗</a>';
}

/** 动态加载本地 vendor 二维码库（UMD，暴露 window.qrcode）。 */
function loadQrLibrary() {
  return new Promise((resolve, reject) => {
    if (typeof window.qrcode === 'function') {
      resolve(window.qrcode);
      return;
    }
    if (qs('#musicQrVendor')) {
      reject(new Error('二维码库尚未就绪'));
      return;
    }
    const script = document.createElement('script');
    script.id = 'musicQrVendor';
    script.src = '/assets/vendor/qrcode.min.js';
    script.onload = () => {
      if (typeof window.qrcode === 'function') resolve(window.qrcode);
      else reject(new Error('二维码库加载失败'));
    };
    script.onerror = () => reject(new Error('二维码库加载失败'));
    document.head.appendChild(script);
  });
}

/** 用本地 qrcode-generator 把 URL 画到 canvas，不请求第三方服务。 */
function drawQr(canvas, text) {
  const factory = window.qrcode;
  const qr = factory(0, 'M');
  qr.addData(String(text));
  qr.make();
  const modules = qr.getModuleCount();
  const cell = Math.max(3, Math.floor(220 / modules));
  const size = cell * modules;
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#1b1410';
  for (let row = 0; row < modules; row += 1) {
    for (let col = 0; col < modules; col += 1) {
      if (qr.isDark(row, col)) ctx.fillRect(col * cell, row * cell, cell, cell);
    }
  }
}

function setBadge(text, className) {
  const badge = qs('[data-music-qr-badge]', rootRef);
  if (!badge) return;
  badge.textContent = String(text);
  badge.className = `panel__badge music-qr-badge ${className || ''}`;
}

function paintBody(html) {
  const body = qs('[data-music-qr-body]', rootRef);
  if (body) body.innerHTML = html;
}

/** 停止轮询（幂等）。 */
function stopPolling() {
  if (timer !== null) {
    clearInterval(timer);
    timer = null;
  }
}

/** 开始 3s 轮询；800/803 立即停止。 */
function startPolling(key) {
  stopPolling();
  startedAt = Date.now();
  const check = async () => {
    if (stopped || !rootRef) { stopPolling(); return; }
    if (Date.now() - startedAt > MAX_POLL_MS) {
      stopPolling();
      setBadge('二维码已过期', 'music-qr-badge--expired');
      paintBody('<p class="music-qr-expired__title">二维码已过期，请重新获取</p>'
        + '<div class="music-qr-actions"><button class="btn-primary" type="button" data-music-qr-start>重新获取</button></div>');
      return;
    }
    try {
      const result = await api.get('/api/admin/music/qr/check', { key });
      if (stopped || !rootRef) return;
      const stateText = qs('[data-music-qr-state]', rootRef);
      if (stateText) {
        const labels = {
          waiting: '等待扫码',
          scanned: result.nickname ? `等待确认（${result.nickname}）` : '等待确认',
          success: '登录成功',
          expired: '二维码已过期'
        };
        stateText.textContent = labels[result.state] || '等待扫码';
      }
      if (result.state === 'success') {
        stopPolling();
        setBadge('已登录', 'music-qr-badge--ok');
        toast('网易云登录成功', 'ok');
        refreshStatus();
      } else if (result.state === 'expired') {
        stopPolling();
        setBadge('二维码已过期', 'music-qr-badge--expired');
        paintBody('<p class="music-qr-expired__title">二维码已过期，请重新获取</p>'
          + '<div class="music-qr-actions"><button class="btn-primary" type="button" data-music-qr-start>重新获取</button></div>');
      }
    } catch (err) {
      if (err && err.code === 46005) {
        stopPolling();
        setBadge('二维码已过期', 'music-qr-badge--expired');
      }
      // 其它错误保留二维码，下一轮继续尝试，避免抖动。
    }
  };
  timer = setInterval(check, POLL_INTERVAL_MS);
}

/** 重新读取后台状态并刷新面板。 */
async function refreshStatus() {
  if (stopped || !rootRef) return;
  try {
    const status = await api.get('/api/admin/music/status');
    if (stopped || !rootRef) return;
    // 只替换 body/badge，保留面板外层结构。
    const html = renderMusicQrPanel(status);
    const wrapper = document.createElement('div');
    wrapper.innerHTML = html;
    const body = wrapper.querySelector('[data-music-qr-body]');
    const badge = wrapper.querySelector('[data-music-qr-badge]');
    if (body) paintBody(body.innerHTML);
    if (badge) {
      const modifier = badge.className.split(/\s+/)
        .filter((name) => name.indexOf('music-qr-badge--') === 0)
        .join(' ');
      setBadge(badge.textContent, modifier);
    }
  } catch (err) {
    // 状态读取失败不影响页面其它部分。
  }
}

async function startQr() {
  try {
    const data = await api.post('/api/admin/music/qr/start');
    await loadQrLibrary();
    if (stopped || !rootRef) return;
    paintBody('<div class="music-qr-scan">'
      + '<canvas class="music-qr-canvas" data-music-qr-canvas aria-label="扫码二维码"></canvas>'
      + '<p class="music-qr-scan__state" data-music-qr-state>等待扫码</p>'
      + '<p class="muted">请用网易云 App 扫码确认（不是微信），最长有效 5 分钟。</p>'
      + '<div class="music-qr-actions"><button class="btn-ghost" type="button" data-music-qr-start>重新获取</button></div>'
      + '</div>');
    const canvas = qs('[data-music-qr-canvas]', rootRef);
    if (canvas) drawQr(canvas, data.qrUrl);
    setBadge('等待扫码', 'music-qr-badge--pending');
    startPolling(data.key);
  } catch (err) {
    toast(err && err.message ? err.message : '二维码获取失败', 'error');
  }
}

async function clearSession() {
  try {
    await api.post('/api/admin/music/session/clear', {});
    stopPolling();
    toast('登录会话已清空');
    refreshStatus();
  } catch (err) {
    toast(err && err.message ? err.message : '清空失败', 'error');
  }
}

async function refreshPlaylist() {
  try {
    const result = await api.post('/api/admin/music/refresh', {});
    toast(`歌单已刷新，共 ${Number(result.trackCount) || 0} 首`);
    refreshStatus();
  } catch (err) {
    toast(err && err.message ? err.message : '刷新失败', 'error');
  }
}

/** 绑定事件并异步读取初始状态，返回可销毁的句柄。 */
export function bindMusicQr(root, ctx) {
  stopPolling();
  rootRef = root || null;
  stopped = false;
  toastFn = (ctx && ctx.toast) || null;

  if (!rootRef) return { destroy };
  // 用统一的渲染函数生成面板骨架（随后 refreshStatus 会填充真实状态）。
  rootRef.innerHTML = renderMusicQrPanel(null);
  onClickRef = (event) => {
    let target = event.target;
    while (target && target !== rootRef) {
      if (target.hasAttribute && (
        target.hasAttribute('data-music-qr-start')
        || target.hasAttribute('data-music-qr-clear')
        || target.hasAttribute('data-music-qr-refresh')
      )) break;
      target = target.parentNode;
    }
    if (!target || target === rootRef) return;
    if (target.hasAttribute('data-music-qr-start')) startQr();
    else if (target.hasAttribute('data-music-qr-clear')) clearSession();
    else if (target.hasAttribute('data-music-qr-refresh')) refreshPlaylist();
  };
  rootRef.addEventListener('click', onClickRef);
  refreshStatus();

  return { destroy };
}

/** 销毁：清定时器 + 解绑事件（SPA 离开设置页必须调用）。 */
export function destroy() {
  stopped = true;
  stopPolling();
  if (rootRef && onClickRef) rootRef.removeEventListener('click', onClickRef);
  rootRef = null;
  onClickRef = null;
  startedAt = 0;
  toastFn = null;
}

export default { renderMusicQrPanel, bindMusicQr, destroy };
