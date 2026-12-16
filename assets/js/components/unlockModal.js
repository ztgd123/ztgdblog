
import api from '../api.js';
import { escapeHtml } from '../dom.js';

let activeModal = null;

const COOLDOWN_MS = 15 * 60 * 1000;
const ERROR_TEXT = '密码不对，再试一次';

export function openUnlockModal(options) {
  const opts = options || {};
  if (activeModal) activeModal.close();

  const overlay = document.createElement('div');
  overlay.className = 'unlock-overlay';

  const card = document.createElement('div');
  card.className = 'unlock-card';
  card.setAttribute('data-state', 'default');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-label', '解锁文章');

  // 为什么动态文本全部 escapeHtml：标题与谜题来自公开接口，仍按不可信文本处理。
  card.innerHTML = '<div class="u-head">'
    + '<div><span class="u-eyebrow">UNLOCK · 输入密码阅读</span>'
    + '<h3 class="u-title">解锁文章</h3></div>'
    + '<button class="u-close" type="button" aria-label="关闭">×</button>'
    + '</div>'
    + `<p class="u-sub">文章：<b>${escapeHtml(opts.title || '')} · ${escapeHtml(opts.date || '')}</b></p>`
    + '<div class="u-form">'
    + '<span class="puzzle-label">谜题</span>'
    + `<blockquote class="puzzle-quote">${escapeHtml(opts.puzzle || '')}</blockquote>`
    + '<div class="pw-row">'
    // 为什么不预填演示密码：任何示例值都会让「凭密码解锁」失去意义。
    + '<input class="pw-input" type="password" aria-label="阅读密码" autocomplete="off">'
    + '<button class="pw-toggle" type="button">显示</button>'
    + '</div>'
    + `<p class="pw-error">${ERROR_TEXT}</p>`
    + '<div class="u-foot">'
    + '<button class="u-secondary" type="button">稍后再说</button>'
    + '<button class="u-primary" type="button">解锁阅读</button>'
    + '</div>'
    + '</div>'
    + '<div class="u-success">'
    + '<p class="success-line"><span class="tick" aria-hidden="true"></span>已解锁</p>'
    + `<a class="dash-recent__item unlocked-item" href="${escapeHtml(opts.url || '')}" data-link>`
    + '<span class="lock-main">'
    + `<span class="lock-title">${escapeHtml(opts.title || '')}</span>`
    + `<span class="lock-puzzle">${escapeHtml(opts.date || '')}</span>`
    + '</span>'
    + '<span class="chip">已解锁</span>'
    + '</a>'
    + '</div>';

  overlay.appendChild(card);
  document.body.appendChild(overlay);

  const input = card.querySelector('.pw-input');
  const toggle = card.querySelector('.pw-toggle');
  const closeButton = card.querySelector('.u-close');
  const laterButton = card.querySelector('.u-secondary');
  const submitButton = card.querySelector('.u-primary');
  let closed = false;
  let submitting = false;
  let cooldownTimer = null;

  function setState(state) {
    if (closed) return;
    card.setAttribute('data-state', state === 'success' || state === 'error' ? state : 'default');
  }

  function onToggle() {
    if (!input || !toggle) return;
    const show = input.getAttribute('type') === 'password';
    input.setAttribute('type', show ? 'text' : 'password');
    toggle.textContent = show ? '隐藏' : '显示';
    toggle.setAttribute('aria-label', show ? '隐藏密码' : '显示密码');
  }

  async function onSubmit() {
    if (closed || submitting || !submitButton || submitButton.disabled) return;
    submitting = true;
    submitButton.disabled = true;
    try {
      const result = await api.post('/api/encrypted/unlock', {
        id: opts.id,
        password: input ? input.value : ''
      });
      if (closed) return;
      setState('success');
      if (typeof opts.onUnlocked === 'function') opts.onUnlocked(result);
    } catch (err) {
      if (closed) return;
      setState('error');
      // 为什么限流时只禁用按钮、不改文案：错误原因不能通过界面文案区分。
      if (err && err.code === 42901) {
        cooldownTimer = window.setTimeout(() => {
          cooldownTimer = null;
          if (!closed && submitButton) submitButton.disabled = false;
        }, COOLDOWN_MS);
        return;
      }
      if (submitButton) submitButton.disabled = false;
    } finally {
      submitting = false;
    }
  }

  function close() {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKeydown);
    overlay.removeEventListener('click', onOverlayClick);
    if (closeButton) closeButton.removeEventListener('click', close);
    if (laterButton) laterButton.removeEventListener('click', close);
    if (toggle) toggle.removeEventListener('click', onToggle);
    if (submitButton) submitButton.removeEventListener('click', onSubmit);
    if (cooldownTimer) {
      window.clearTimeout(cooldownTimer);
      cooldownTimer = null;
    }
    if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
    if (activeModal === controller) activeModal = null;
  }

  function onKeydown(event) {
    // 为什么监听 document：焦点在密码框内时 ESC 也必须能关闭，且 SPA 切页不会残留监听。
    if (event && event.key === 'Escape') close();
  }

  function onOverlayClick(event) {
    if (event && event.target === overlay) close();
  }

  document.addEventListener('keydown', onKeydown);
  overlay.addEventListener('click', onOverlayClick);
  if (closeButton) closeButton.addEventListener('click', close);
  if (laterButton) laterButton.addEventListener('click', close);
  if (toggle) toggle.addEventListener('click', onToggle);
  if (submitButton) submitButton.addEventListener('click', onSubmit);
  if (input) input.focus();

  const controller = { setState, close, destroy: close };
  activeModal = controller;
  return controller;
}

export function closeUnlockModal() {
  if (activeModal) activeModal.close();
}

export default { open: openUnlockModal, close: closeUnlockModal };
