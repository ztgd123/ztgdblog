import { escapeHtml } from '../dom.js';

let activeModal = null;

/**
 * 为什么把模型输出按行转义后拼 <p>：模型文本不是可信 HTML，直接 innerHTML 会造成 XSS；
 * 用 escapeHtml 后再拼静态标签，既能分段也不会执行任意脚本。
 */
export function renderSummaryBody(summary) {
  const lines = String(summary === null || summary === undefined ? '' : summary)
    .replace(/\r\n?/g, '\n')
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => Boolean(line));
  if (!lines.length) return '<p class="ai-summary__line">暂无总结内容</p>';
  return lines.map((line) => `<p class="ai-summary__line">${escapeHtml(line)}</p>`).join('');
}

function loadingHtml() {
  return '<div class="ai-summary__loading"><span class="ai-summary__pulse"></span>'
    + '正在通读全文，稍等片刻…</div>';
}

export function openAiSummary(options) {
  const opts = options || {};
  if (activeModal) activeModal.close();

  const overlay = document.createElement('div');
  overlay.className = 'ai-summary-overlay';
  overlay.setAttribute('data-ai-summary', '1');

  const card = document.createElement('div');
  card.className = 'ai-summary-card';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-label', 'AI 总结');

  // 为什么只有标题和模型名经过 escapeHtml：这里是唯一拼接动态文本的位置，正文另走 renderSummaryBody。
  card.innerHTML = '<div class="ai-summary__head">'
    + '<div><span class="en-label ai-summary__eyebrow">AI SUMMARY</span>'
    + '<h3 class="ai-summary__title">AI 总结</h3></div>'
    + '<button class="ai-summary__close" type="button" aria-label="关闭">×</button>'
    + '</div>'
    + '<p class="ai-summary__sub">'
    + `<span class="ai-summary__article">${escapeHtml(opts.title || '')}</span>`
    + '<span class="ai-summary__note">每篇仅生成一次 · 内容更新后自动重算</span>'
    + '</p>'
    + `<p class="ai-summary__meta">${escapeHtml(opts.model || 'AI')}</p>`
    + `<div class="ai-summary__body">${loadingHtml()}</div>`
    + '<div class="ai-summary__foot">'
    + '<button class="ai-summary__done" type="button">收起</button>'
    + '</div>';

  overlay.appendChild(card);
  document.body.appendChild(overlay);

  const body = card.querySelector('.ai-summary__body');
  const meta = card.querySelector('.ai-summary__meta');
  const closeButton = card.querySelector('.ai-summary__close');
  const doneButton = card.querySelector('.ai-summary__done');
  let closed = false;

  function close() {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKeydown);
    overlay.removeEventListener('click', onOverlayClick);
    if (closeButton) closeButton.removeEventListener('click', close);
    if (doneButton) doneButton.removeEventListener('click', close);
    if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
    if (activeModal === controller) activeModal = null;
  }

  function onKeydown(event) {
    // 为什么监听 document：焦点在按钮或正文内时也要能按 ESC 退出，避免 SPA 切页残留。
    if (event && event.key === 'Escape') close();
  }

  function onOverlayClick(event) {
    if (event && event.target === overlay) close();
  }

  function setResult(data) {
    if (closed || !body) return;
    const result = data || {};
    // 为什么缓存命中也明确告知：用户能理解为什么这次没有等待上游。
    meta.textContent = `${result.model || opts.model || 'AI'} · ${result.cached ? '已缓存，直接显示' : '本次生成'}`;
    body.innerHTML = renderSummaryBody(result.summary);
  }

  function setError(message) {
    if (closed || !body) return;
    meta.textContent = 'AI 总结';
    // 为什么错误信息也转义：错误文案来自服务端响应，仍按不可信文本处理。
    body.innerHTML = `<p class="ai-summary__error">${escapeHtml(message || 'AI 总结暂时不可用')}</p>`;
  }

  document.addEventListener('keydown', onKeydown);
  overlay.addEventListener('click', onOverlayClick);
  if (closeButton) closeButton.addEventListener('click', close);
  if (doneButton) doneButton.addEventListener('click', close);

  const controller = { close, setResult, setError, destroy: close };
  activeModal = controller;
  return controller;
}

export function closeAiSummary() {
  if (activeModal) activeModal.close();
}

export default { open: openAiSummary, close: closeAiSummary, renderSummaryBody };
