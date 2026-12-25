
import MotionKit from '../motion.js';



/* ===== PURE-START ===== */

function topicsBodyHtml() {
  return '<div class="topics-grid">'
    + '<a class="topic-card" href="/topics/game" data-link>'
    + '<span class="topic-card__en">GAME</span>'
    + '<b class="topic-card__name">游戏</b>'
    + '<span class="topic-card__desc">游戏记录 · 海报墙</span>'
    + '<span class="topic-card__arrow">→</span>'
    + '</a>'
    + '<a class="topic-card" href="/topics/story" data-link>'
    + '<span class="topic-card__en">STORY</span>'
    + '<b class="topic-card__name">故事</b>'
    + '<span class="topic-card__desc">我写的小说 · 按书籍分卷</span>'
    + '<span class="topic-card__arrow">→</span>'
    + '</a>'
    + '<a class="topic-card" href="/topics/translation" data-link>'
    + '<span class="topic-card__en">TRANSLATION</span>'
    + '<b class="topic-card__name">翻译</b>'
    + '<span class="topic-card__desc">翻译作品 · 按书籍分章</span>'
    + '<span class="topic-card__arrow">→</span>'
    + '</a>'
    + '<a class="topic-card" href="/topics/reading" data-link>'
    + '<span class="topic-card__en">READING</span>'
    + '<b class="topic-card__name">阅读</b>'
    + '<span class="topic-card__desc">阅读记录 · 年度书单</span>'
    + '<span class="topic-card__arrow">→</span>'
    + '</a>'
    + '<a class="topic-card" href="/topics/movie" data-link>'
    + '<span class="topic-card__en">MOVIE</span>'
    + '<b class="topic-card__name">影视库</b>'
    + '<span class="topic-card__desc">个人观影记录 · 海报与随笔</span>'
    + '<span class="topic-card__arrow">→</span>'
    + '</a>'
    + '</div>';
}

function topicsHtml() {
  return '<section class="topics-view">'
    + '<h2 class="page-title">SPECIAL</h2>'
    + '<p class="page-sub">专题收纳 · 一点一点整理</p>'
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
      disposeObserve = MotionKit.observeList(document.querySelectorAll('.topic-card'), { batch: 4, step: 70 });
    },
    destroy() {
      if (disposeObserve) disposeObserve();
      disposeObserve = null;
    }
  };
}
