/* components/floating.js · 浮动工具栏 */
import scroll from '../scroll.js';
import MotionKit from '../motion.js';
import { icon } from '../icons.js';

let unsubscribe = null;
let root = null;

function ensureRoot() {
  if (root && document.body.contains(root)) return root;
  root = document.createElement('div');
  root.className = 'floating';
  root.id = 'floatingTools';
  root.setAttribute('aria-label', '浮动工具栏');
  // M09：v1 顶栏进度条已删，这里补一根 scaleX 细条；文字百分比仍是 #floatProgress，id 不变
  root.innerHTML = '<button class="float-btn" type="button" data-float="progress" aria-label="阅读进度">'
    + '<span class="float-progress" id="floatProgress">0%</span>'
    + '<span class="float-bar" aria-hidden="true"><i id="floatProgressBar"></i></span></button>'
    + `<button class="float-btn" type="button" data-float="comment" aria-label="跳到评论">${icon('comment', 16)}</button>`
    + `<button class="float-btn" type="button" data-float="top" aria-label="回到顶部">${icon('arrowUp', 16)}</button>`
    + `<button class="float-btn" type="button" data-float="settings" aria-label="设置（v1.1）" title="设置 · v1.1">${icon('star', 16)}</button>`;
  document.body.appendChild(root);
  return root;
}

export function initFloating() {
  const node = ensureRoot();
  const progressText = node.querySelector('#floatProgress');
  const progressBar = node.querySelector('#floatProgressBar');

  const onClick = (event) => {
    const btn = event.target.closest ? event.target.closest('[data-float]') : null;
    if (!btn) return;
    const action = btn.getAttribute('data-float');
    if (action === 'top') {
      MotionKit.scrollToTop();
    } else if (action === 'comment') {
      const host = document.getElementById('commentsHost');
      if (host) MotionKit.scrollToY(host.getBoundingClientRect().top + window.scrollY - 70, 420);
    } else if (action === 'settings') {
      btn.title = '设置面板将在 v1.1 提供';
    }
  };
  node.addEventListener('click', onClick);

  unsubscribe = scroll.onScroll(({ y, progress }) => {
    node.classList.toggle('is-visible', y > 200);
    if (progressText) progressText.textContent = `${Math.round(progress * 100)}%`;
    if (progressBar) progressBar.style.transform = `scaleX(${progress.toFixed(4)})`;
  });
  scroll.trigger();

  return {
    destroy() {
      if (unsubscribe) unsubscribe();
      node.removeEventListener('click', onClick);
      if (node && node.parentNode) node.parentNode.removeChild(node);
      root = null;
    }
  };
}

export default { initFloating };
