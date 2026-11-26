/* views/topics.js · 专题占位页：先占住 /topics 路由，不做硬 404
 *
 * 这是专题扩展位：菜单 SPECIAL 栏已经走后台可配的 specialLinks，将来游戏库/影视库
 * （含游戏条目关联文章）接入时，把这个视图里的静态占位替换为从 specialLinks 或新接口
 * 动态渲染的专题列表即可，路由 /topics 与服务端前缀都不用再改。
 */
import MotionKit from '../motion.js';

/* ===== PURE-START =====
 * 以下纯函数无 DOM 依赖，scripts/check-menu-cleanup.js 会抽取这段源码用 vm 执行做逻辑回归。
 */
/** 占位正文：纯静态文案，当前不请求任何接口，也不渲染 404 视图 */
function topicsBodyHtml() {
  return '<div class="topics-placeholder">'
    + '<p class="topics-intro">专题整理中，游戏库 / 影视库正在筹备。</p>'
    + '<p class="topics-hint">这里会按专题收录文章；条目和关联关系整理好后再开放浏览。</p>'
    + '</div>';
}

/** 页面骨架：标题与副标题沿用全站 page-title / page-sub 样式 */
function topicsHtml() {
  return '<section class="topics-view">'
    + '<h2 class="page-title">SPECIAL</h2>'
    + '<p class="page-sub">专题收纳 · 整理中</p>'
    + topicsBodyHtml()
    + '</section>';
}
/* ===== PURE-END ===== */

export default function createTopics() {
  let disposeObserve = null;

  return {
    render() {
      return topicsHtml();
    },
    mount() {
      disposeObserve = MotionKit.observeList(document.querySelectorAll('.topics-placeholder'), { batch: 4, step: 70 });
    },
    destroy() {
      if (disposeObserve) disposeObserve();
      disposeObserve = null;
    }
  };
}
