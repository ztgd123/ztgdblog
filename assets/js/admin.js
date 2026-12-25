
import api from './api.js';
import { Router } from './router.js';
import * as store from './store.js';
import { escapeHtml, qs } from './dom.js';

import createLogin from './views/admin/login.js';
import createDashboard from './views/admin/dashboard.js';
import createEditor from './views/admin/editor.js';
import createManage from './views/admin/manage.js';

const adminRouter = new Router();

const MENU = Object.freeze([
  { key: 'dashboard', label: '仪表盘', en: 'DASHBOARD', href: '/admin' },
  { key: 'editor', label: '写文章', en: 'WRITE', href: '/admin/posts/new' },
  { key: 'posts', label: '文章管理', en: 'POSTS', href: '/admin/posts' },
  { key: 'notes', label: '说说管理', en: 'NOTES', href: '/admin/notes' },
  { key: 'comments', label: '评论管理', en: 'COMMENTS', href: '/admin/comments' },
  { key: 'taxonomy', label: '分类标签', en: 'TAXONOMY', href: '/admin/taxonomy' },
  { key: 'links', label: '友链管理', en: 'LINKS', href: '/admin/links' },
  { key: 'movies', label: '影视库管理', en: 'MOVIES', href: '/admin/movies' },
  { key: 'games', label: '游戏管理', en: 'GAMES', href: '/admin/games' },
  { key: 'books', label: '书籍管理', en: 'BOOKS', href: '/admin/books' },
  { key: 'translations', label: '翻译管理', en: 'TRANSLATION', href: '/admin/translations' },
  { key: 'footprints', label: '足迹管理', en: 'FOOTPRINTS', href: '/admin/footprints' },
  { key: 'albums', label: '相册管理', en: 'ALBUMS', href: '/admin/albums' },
  { key: 'settings', label: '站点设置', en: 'SETTINGS', href: '/admin/settings' },
  { key: 'media', label: '媒体与备份', en: 'MEDIA', href: '/admin/media' }
]);

let currentUser = null;
let booted = false;



function injectAdminCss() {
  if (qs('#adminStyles')) return;
  const link = document.createElement('link');
  link.id = 'adminStyles';
  link.rel = 'stylesheet';
  link.href = '/assets/css/admin.css';
  document.head.appendChild(link);
}



function toastHost() {
  let host = qs('#adminToast');
  if (!host) {
    host = document.createElement('div');
    host.id = 'adminToast';
    host.className = 'admin-toast-host';
    document.body.appendChild(host);
  }
  return host;
}

function showToast(message, type) {
  const host = toastHost();
  const node = document.createElement('div');
  node.className = `admin-toast admin-toast--${type || 'ok'}`;
  node.textContent = String(message || '');
  host.appendChild(node);

  window.requestAnimationFrame(() => node.classList.add('is-in'));
  window.setTimeout(() => {
    node.classList.remove('is-in');
    window.setTimeout(() => node.remove(), 260);
  }, type === 'error' ? 4200 : 2400);
}



function shellHtml(activeKey, bodyHtml, user) {
  const items = MENU.map((item, index) => {
    const active = item.key === activeKey ? ' is-active' : '';
    return `<a class="admin-menu__item${active}" href="${item.href}" data-link>`
      + `<span class="admin-menu__no">${String(index + 1).padStart(2, '0')}</span>`
      + `<span class="admin-menu__label">${escapeHtml(item.label)}</span>`
      + `<span class="admin-menu__en">${item.en}</span>`
      + '</a>';
  }).join('');

  const active = MENU.filter((item) => item.key === activeKey)[0] || MENU[0];

  return '<div class="admin-shell">'
    + '<aside class="admin-side">'
    + '<a class="admin-brand" href="/admin" data-link>'
    + '<span class="brand-crest"><span class="crest-ring"></span><span class="crest-letters">ZT</span></span>'
    + '<span class="admin-brand__text"><b>炼金工房</b><i>ATELIER CONSOLE</i></span>'
    + '</a>'
    + `<nav class="admin-menu" aria-label="后台管理">${items}</nav>`
    + '<div class="admin-side__foot">'
    + `<span class="admin-user" title="当前登录账号">${escapeHtml(user.username)}</span>`
    + '<button class="admin-logout" type="button" data-admin="logout">退出登录</button>'
    + '<a class="admin-back" href="/">← 返回前台</a>'
    + '</div>'
    + '</aside>'
    + '<section class="admin-main">'
    + '<header class="admin-top">'
    + `<div class="admin-crumb"><span class="admin-crumb__en">ADMIN</span>`
    + `<span class="admin-crumb__sep">/</span><span>${escapeHtml(active.label)}</span></div>`
    + '<div class="admin-top__right"><span class="admin-dot" aria-hidden="true"></span>'
    + '<span class="admin-top__hint">纸与墨的炼金工房 · 控制台</span></div>'
    + '</header>'
    + `<div class="admin-body">${bodyHtml}</div>`
    + '</section>'
    + '</div>';
}

function emptyView() {
  return { render() { return ''; }, mount() {}, destroy() {} };
}

function wrapView(view, activeKey, user) {
  return {
    render: async () => shellHtml(activeKey, await view.render(), user),
    mount() {
      if (view && typeof view.mount === 'function') view.mount();
    },
    destroy() {
      if (view && typeof view.destroy === 'function') view.destroy();
    }
  };
}



async function ensureUser(force) {
  if (currentUser && !force) return currentUser;
  try {
    const data = await api.get('/api/auth/me');
    currentUser = data && data.user ? data.user : null;
  } catch (err) {

    currentUser = null;
  }
  return currentUser;
}

function guarded(factory, activeKey) {
  return async (context) => {
    const user = await ensureUser();
    if (!context.isCurrent()) return emptyView();
    if (!user) {

      adminRouter.navigate('/admin/login', { replace: true });
      return emptyView();
    }
    return wrapView(await factory(context), activeKey, user);
  };
}



function registerAdminRoutes() {
  adminRouter.register('/admin/login', createLogin, 'login');

  adminRouter.register('/admin', guarded(createDashboard, 'dashboard'), 'admin');
  adminRouter.register('/admin/posts/new', guarded(createEditor, 'editor'), 'admin');
  adminRouter.register(/^\/admin\/posts\/(?<id>\d+)\/edit$/, guarded(createEditor, 'editor'), 'admin');

  adminRouter.register('/admin/posts', guarded(createManage, 'posts'), 'admin');
  adminRouter.register('/admin/notes', guarded(createManage, 'notes'), 'admin');
  adminRouter.register('/admin/comments', guarded(createManage, 'comments'), 'admin');
  adminRouter.register('/admin/taxonomy', guarded(createManage, 'taxonomy'), 'admin');
  adminRouter.register('/admin/links', guarded(createManage, 'links'), 'admin');
  adminRouter.register('/admin/movies', guarded(async () => (await import('./views/admin/movies.js')).default(), 'movies'), 'admin');
  adminRouter.register('/admin/games', guarded(createManage, 'games'), 'admin');
  adminRouter.register('/admin/books', guarded(createManage, 'books'), 'admin');
  adminRouter.register('/admin/translations', guarded(createManage, 'translations'), 'admin');
  adminRouter.register('/admin/footprints', guarded(createManage, 'footprints'), 'admin');
  adminRouter.register('/admin/albums', guarded(createManage, 'albums'), 'admin');
  adminRouter.register('/admin/settings', guarded(createManage, 'settings'), 'admin');
  adminRouter.register('/admin/media', guarded(createManage, 'media'), 'admin');
  adminRouter.register('/admin/backup', guarded(createManage, 'media'), 'admin');

  adminRouter.setFallback((context) => guarded(createDashboard, 'dashboard')(context));
}



function bindGlobalEvents() {
  document.addEventListener('click', (event) => {
    let target = event.target;
    while (target && target !== document && (!target.matches || !target.matches('[data-admin="logout"]'))) {
      target = target.parentNode;
    }
    if (!target || target === document) return;
    event.preventDefault();
    api.post('/api/auth/logout', {})
      .then(() => {
        currentUser = null;
        showToast('已退出登录');
        adminRouter.navigate('/admin/login', { replace: true });
      })
      .catch((err) => showToast(err.message || '退出失败', 'error'));
  });

  document.addEventListener('admin:navigate', (event) => {
    const path = event.detail && event.detail.path;
    if (path) adminRouter.navigate(path);
  });

  document.addEventListener('admin:toast', (event) => {
    const detail = event.detail || {};
    showToast(detail.message, detail.type);
  });

  document.addEventListener('admin:login', (event) => {
    currentUser = (event.detail && event.detail.user) || null;
  });

  document.addEventListener('admin:refresh-user', () => {
    ensureUser(true);
  });
}



export function bootAdmin() {
  if (booted) return;
  booted = true;

  injectAdminCss();
  bindGlobalEvents();
  registerAdminRoutes();
  adminRouter.start();

  api.get('/api/site/config')
    .then((data) => store.setState(data))
    .catch(() => {});

  adminRouter.navigate(`${window.location.pathname}${window.location.search}`, {
    replace: true,
    pop: true
  });

  window.__atblogAdmin = { router: adminRouter, store, api };
}

export default { bootAdmin };
