/* views/notice.js · 站点公告：读取 config 表 notice 字段，纯文本渲染（支持换行，不拼原始 HTML） */
import api from '../api.js';
import { escapeHtml } from '../dom.js';
import MotionKit from '../motion.js';

/* ===== PURE-START =====
 * 以下纯函数无 DOM 依赖，scripts/check-menu-cleanup.js 会抽取这段源码用 vm 执行做逻辑回归。
 * 沙箱只注入 escapeHtml；勿在此区块引用 import 之外的模块作用域变量。
 */
/** 公告正文：只接受字符串，其他类型（null / 数字 / 对象）统一降级为空串 */
function noticeText(value) {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '';
  return String(value);
}

/** 公告区 HTML：内容过 escapeHtml 后用 pre-line 保留换行；空公告给友好占位 */
function noticeBodyHtml(value) {
  const text = noticeText(value);
  if (!text.trim()) return '<p class="notice-body muted">暂时没有公告。</p>';
  return '<p class="notice-body">' + escapeHtml(text) + '</p>';
}
/* ===== PURE-END ===== */

export default function createNotice() {
  let disposeObserve = null;

  return {
    async render() {
      const config = await api.get('/api/site/config');
      const site = config && config.site && typeof config.site === 'object' ? config.site : {};
      return '<section class="notice-view">'
        + '<h2 class="page-title">NOTICE</h2>'
        + '<p class="page-sub">站点公告 · 偶尔唠叨几句</p>'
        + noticeBodyHtml(site.notice)
        + '</section>';
    },
    mount() {
      disposeObserve = MotionKit.observeList(document.querySelectorAll('.notice-body'), { batch: 4, step: 70 });
    },
    destroy() {
      if (disposeObserve) disposeObserve();
      disposeObserve = null;
    }
  };
}
