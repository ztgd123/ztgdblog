
import MotionKit from '../motion.js';



/* ===== PURE-START ===== */

function topicsBodyHtml() {
  return '<div class="topics-placeholder">'
    + '<p class="topics-intro">专题整理中，游戏库 / 影视库正在筹备。</p>'
    + '<p class="topics-hint">这里会按专题收录文章；条目和关联关系整理好后再开放浏览。</p>'
    + '</div>';
}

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
