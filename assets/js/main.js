/* main.js · 前台引导入口：注册 13 个真实视图 + 全局组件 + 浮动工具栏
 *
 * 后台走独立引导（admin.js）：不在 /admin 路径上初始化任何前台组件，
 * 也就不需要把常驻栏/菜单/搜索面板藏起来——它们根本没被挂载。
 */
import api from './api.js';
import router from './router.js';
import MotionKit from './motion.js';
import scroll from './scroll.js';
import * as store from './store.js';
import { initTopbar } from './components/topbar.js';
import { initSiteIdentity } from './components/siteIdentity.js';
import { initRails } from './components/rails.js';
import { initMenu } from './components/menu.js';
import { initSearchPanel } from './components/searchPanel.js';
import { initFooter } from './components/footer.js';
import { initFloating } from './components/floating.js';

import createHome from './views/home.js';
import createArticles from './views/articles.js';
import createCategories from './views/categories.js';
import createRecent from './views/recent.js';
import createNotice from './views/notice.js';
import createTopics from './views/topics.js';
import createArticleDetail from './views/articleDetail.js';
import createArchive from './views/archive.js';
import createNotes from './views/notes.js';
import createAbout from './views/about.js';
import createLinks from './views/links.js';
import createSearch from './views/search.js';
import createNotFound from './views/notFound.js';

/** 后台路径统一交给 admin.js 引导；前台 main.js 在后台路径上直接退出 */
function isAdminPath() {
  return window.location.pathname.indexOf('/admin') === 0;
}

function registerViews() {
  // 字符串精确路由优先；日期正则兜底，避免与 /category、/tag 冲突（A2）
  // 裸 /category 必须单独注册：详情正则要求 /category/<slug>，原先裸路径会落进 404 视图
  router.register('/', createHome, 'site');
  router.register('/articles', createArticles, 'site');
  router.register('/recent', createRecent, 'site');
  router.register('/notice', createNotice, 'site');
  router.register('/topics', createTopics, 'site');
  router.register('/category', createCategories, 'site');
  router.register(/^\/category\/(?<slug>[^/]+)$/, createArticles, 'site');
  router.register(/^\/tag\/(?<slug>[^/]+)$/, createArticles, 'site');
  router.register(/^\/(?<year>\d{4})\/(?<month>\d{2})\/(?<day>\d{2})\/(?<slug>.+)$/, createArticleDetail, 'site');
  router.register('/archive', createArchive, 'site');
  router.register('/notes', createNotes, 'site');
  router.register('/about', createAbout, 'site');
  router.register('/links', createLinks, 'site');
  router.register('/search', createSearch, 'site');

  // 未知前台路由一律 404 视图；后台路由由 admin.js 自己的 Router 处理
  router.setFallback(() => createNotFound());
}

function boot() {
  scroll.start();
  initTopbar();
  initSiteIdentity();
  initMenu();
  initSearchPanel();
  initFooter();
  initRails();
  initFloating();

  registerViews();
  router.start();
  router.navigate(`${window.location.pathname}${window.location.search}${window.location.hash}`, {
    replace: true,
    pop: true
  });

  // 首屏聚合失败不阻断 SPA：组件保留设计稿默认文案
  api.get('/api/site/config')
    .then((data) => store.setState(data))
    .catch((err) => console.warn('[main] 站点配置加载失败，使用默认值', err.message));

  // 供手动调试
  window.__atblog = { router, store, motion: MotionKit, api, scroll };
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', start);
} else {
  start();
}

function start() {
  if (!isAdminPath()) {
    boot();
    return;
  }
  // 动态 import：后台代码与 admin.css 不进前台首屏，前台访客一个字节都不下载
  import('./admin.js')
    .then((mod) => mod.bootAdmin())
    .catch((err) => {
      console.error('[main] 后台引导加载失败', err);
      document.getElementById('view').innerHTML =
        '<section class="view-placeholder"><h1>后台加载失败</h1>'
        + '<p class="muted">请刷新重试；若持续失败请查看服务端日志。</p></section>';
    });
}
