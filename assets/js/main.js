
import api from './api.js';
import router from './router.js';
import MotionKit from './motion.js';
import scroll from './scroll.js';
import * as store from './store.js';
import { initLeftNav } from './components/leftnav.js';
import { initSiteIdentity } from './components/siteIdentity.js';
import { initRails } from './components/rails.js';
import { initMenu } from './components/menu.js';
import { initSearchPanel } from './components/searchPanel.js';
import { initFooter } from './components/footer.js';
import { initFloating } from './components/floating.js';
import { initMusicPlayer } from './components/musicPlayer.js';
import { initImagePreview } from './components/imagePreview.js';

import createHome from './views/home.js';
import createArticles from './views/articles.js';
import createCategories from './views/categories.js';
import createRecent from './views/recent.js';
import createNotice from './views/notice.js';
import createTopics from './views/topics.js';
import createGameTopics from './views/gameTopics.js';
import createReadingTopics from './views/readingTopics.js';
import createStoryTopics from './views/storyTopics.js';
import createEncryptedTopics from './views/encryptedTopics.js';
import createArticleDetail from './views/articleDetail.js';
import createArchive from './views/archive.js';
import createNotes from './views/notes.js';
import createAbout from './views/about.js';
import createLinks from './views/links.js';
import createFriends from './views/friends.js';
import createFootprints from './views/footprints.js';
import createAlbums from './views/albums.js';
import createSearch from './views/search.js';
import createNotFound from './views/notFound.js';

function isAdminPath() {
  return window.location.pathname.indexOf('/admin') === 0;
}

function registerViews() {

  router.register('/', createHome, 'site');
  router.register('/articles', createArticles, 'site');
  router.register('/recent', createRecent, 'site');
  router.register('/notice', createNotice, 'site');
  router.register('/topics', createTopics, 'site');
  router.register('/topics/game', createGameTopics, 'site');
  router.register('/topics/reading', createReadingTopics, 'site');
  router.register('/topics/story', createStoryTopics, 'site');
  router.register('/topics/encrypted', createEncryptedTopics, 'site');
  router.register('/category', createCategories, 'site');
  router.register(/^\/category\/(?<slug>[^/]+)$/, createArticles, 'site');
  router.register(/^\/tag\/(?<slug>[^/]+)$/, createArticles, 'site');
  router.register(/^\/(?<year>\d{4})\/(?<month>\d{2})\/(?<day>\d{2})\/(?<slug>.+)$/, createArticleDetail, 'site');
  router.register('/archive', createArchive, 'site');
  router.register('/notes', createNotes, 'site');
  router.register('/about', createAbout, 'site');
  router.register('/links', createLinks, 'site');
  router.register('/friends', createFriends, 'site');
  router.register('/footprints', createFootprints, 'site');
  router.register('/albums', createAlbums, 'album');
  router.register('/search', createSearch, 'site');

  router.setFallback(() => createNotFound());
}

function boot() {
  scroll.start();
  initLeftNav();
  initSiteIdentity();
  initMenu();
  initSearchPanel();
  initFooter();
  initRails();
  initFloating();
  initMusicPlayer();
  initImagePreview();

  registerViews();
  router.start();
  router.navigate(`${window.location.pathname}${window.location.search}${window.location.hash}`, {
    replace: true,
    pop: true
  });

  api.get('/api/site/config')
    .then((data) => store.setState(data))
    .catch((err) => console.warn('[main] 站点配置加载失败，使用默认值', err.message));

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

  import('./admin.js')
    .then((mod) => mod.bootAdmin())
    .catch((err) => {
      console.error('[main] 后台引导加载失败', err);
      document.getElementById('view').innerHTML =
        '<section class="view-placeholder"><h1>后台加载失败</h1>'
        + '<p class="muted">请刷新重试；若持续失败请查看服务端日志。</p></section>';
    });
}
