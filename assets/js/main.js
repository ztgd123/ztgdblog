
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

import createHome, { loadHomeStats } from './views/home.js';
const createArticles = lazy(() => import('./views/articles.js'));
const createCategories = lazy(() => import('./views/categories.js'));
const createRecent = lazy(() => import('./views/recent.js'));
const createNotice = lazy(() => import('./views/notice.js'));
const createTopics = lazy(() => import('./views/topics.js'));
const createGameTopics = lazy(() => import('./views/gameTopics.js'));
const createReadingTopics = lazy(() => import('./views/readingTopics.js'));
const createStoryTopics = lazy(() => import('./views/storyTopics.js'));
const createTranslationTopics = lazy(() => import('./views/translationTopics.js'));
const createEncryptedTopics = lazy(() => import('./views/encryptedTopics.js'));
const createArticleDetail = lazy(() => import('./views/articleDetail.js'));
const createArchive = lazy(() => import('./views/archive.js'));
const createNotes = lazy(() => import('./views/notes.js'));
const createAbout = lazy(() => import('./views/about.js'));
const createLinks = lazy(() => import('./views/links.js'));
const createFriends = lazy(() => import('./views/friends.js'));
const createFootprints = lazy(() => import('./views/footprints.js'));
const createAlbums = lazy(() => import('./views/albums.js'));
const createSearch = lazy(() => import('./views/search.js'));
const createNotFound = lazy(() => import('./views/notFound.js'));

function lazy(load) {
  return async (context) => {
    const mod = await load();
    return context.isCurrent() ? mod.default(context) : null;
  };
}

function isAdminPath() {
  return window.location.pathname.indexOf('/admin') === 0;
}

function registerViews(home) {

  router.register('/', () => {
    const view = createHome(home);
    home = null;
    return view;
  }, 'site');
  router.register('/articles', createArticles, 'site');
  router.register('/recent', createRecent, 'site');
  router.register('/notice', createNotice, 'site');
  router.register('/topics', createTopics, 'site');
  router.register('/topics/movie', lazy(() => import('./views/movies.js')), 'site');
  router.register('/topics/game', createGameTopics, 'site');
  router.register('/topics/reading', createReadingTopics, 'site');
  router.register('/topics/story', createStoryTopics, 'site');
  router.register('/topics/translation', createTranslationTopics, 'site');
  router.register(/^\/topics\/translation\/(?<id>\d+)$/, createTranslationTopics, 'site');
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

  router.setFallback(createNotFound);
}

function boot() {
  scroll.start();
  const home = window.location.pathname === '/' ? loadHomeStats() : null;
  initLeftNav(home);
  initSiteIdentity();
  initMenu();
  initSearchPanel();
  initFooter();
  initRails();
  initFloating();
  initMusicPlayer();
  initImagePreview();

  registerViews(home);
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
