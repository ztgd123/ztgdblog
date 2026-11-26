/* admin.js · 后台引导：独立 Router + 纸纹外壳 + 登录守卫
 *
 * 与前台的三点隔离：
 *  1) 后台自己的 Router 实例，不复用前台单例——前台路由表里没有 /admin/*；
 *  2) admin.css 在这里按需注入，index.html 不引用，前台访客不会下载后台样式；
 *  3) 不初始化 topbar/menu/searchPanel/rails/floating 这些常驻栏组件。
 *
 * 视图之间不互相 import（否则 admin.js <-> views 会形成循环依赖），
 * 统一用 CustomEvent 与 admin.js 通信：admin:navigate / admin:toast / admin:login。
 */
import api from './api.js';
import { Router } from './router.js';
import * as store from './store.js';
import { escapeHtml, qs } from './dom.js';

import createLogin from './views/admin/login.js';
import createDashboard from './views/admin/dashboard.js';
import createEditor from './views/admin/editor.js';
import createManage from './views/admin/manage.js';

const adminRouter = new Router();

/** 左侧 9 项管理菜单；en 是纸本风格的小字标签，序数是视觉锚点 */
const MENU = Object.freeze([
  { key: 'dashboard', label: '仪表盘', en: 'DASHBOARD', href: '/admin' },
  { key: 'editor', label: '写文章', en: 'WRITE', href: '/admin/posts/new' },
  { key: 'posts', label: '文章管理', en: 'POSTS', href: '/admin/posts' },
  { key: 'notes', label: '说说管理', en: 'NOTES', href: '/admin/notes' },
  { key: 'comments', label: '评论管理', en: 'COMMENTS', href: '/admin/comments' },
  { key: 'taxonomy', label: '分类标签', en: 'TAXONOMY', href: '/admin/taxonomy' },
  { key: 'links', label: '友链管理', en: 'LINKS', href: '/admin/links' },
  { key: 'settings', label: '站点设置', en: 'SETTINGS', href: '/admin/settings' },
  { key: 'media', label: '媒体与备份', en: 'MEDIA', href: '/admin/media' }
]);

let currentUser = null;
let booted = false;

/* ------------------------------ 样式按需注入 ------------------------------ */

function injectAdminCss() {
  if (qs('#adminStyles')) return;
  const link = document.createElement('link');
  link.id = 'adminStyles';
  link.rel = 'stylesheet';
  link.href = '/assets/css/admin.css';
  document.head.appendChild(link);
}

/* ------------------------------ 提示条 ------------------------------ */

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
  // 两帧后再加 is-in，保证过渡真的触发（同帧加类浏览器会合并样式计算）
  window.requestAnimationFrame(() => node.classList.add('is-in'));
  window.setTimeout(() => {
    node.classList.remove('is-in');
    window.setTimeout(() => node.remove(), 260);
  }, type === 'error' ? 4200 : 2400);
}

/* ------------------------------ 外壳 ------------------------------ */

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

/** 把视图内容套进后台外壳，视图本身只负责 .admin-body 里的部分 */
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

/* ------------------------------ 登录守卫 ------------------------------ */

/** 读一次 /api/auth/me 并缓存；force 用于登录后强制刷新 */
async function ensureUser(force) {
  if (currentUser && !force) return currentUser;
  try {
    const data = await api.get('/api/auth/me');
    currentUser = data && data.user ? data.user : null;
  } catch (err) {
    // 网络异常也按未登录处理：后台宁可多登一次，也不能放过鉴权
    currentUser = null;
  }
  return currentUser;
}

function guarded(factory, activeKey) {
  return async (context) => {
    const user = await ensureUser();
    if (!user) {
      // 未登录时把当前地址替换成登录页，避免用户点两次"后退"又回到受保护页面
      adminRouter.navigate('/admin/login', { replace: true });
      return emptyView();
    }
    return wrapView(await factory(context), activeKey, user);
  };
}

/* ------------------------------ 路由注册 ------------------------------ */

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
  adminRouter.register('/admin/settings', guarded(createManage, 'settings'), 'admin');
  adminRouter.register('/admin/media', guarded(createManage, 'media'), 'admin');
  adminRouter.register('/admin/backup', guarded(createManage, 'media'), 'admin');

  // 未知后台路径回落仪表盘：后台输错地址不应该看到前台 404
  adminRouter.setFallback((context) => guarded(createDashboard, 'dashboard')(context));
}

/* ------------------------------ 全局事件 ------------------------------ */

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

/* ------------------------------ 启动 ------------------------------ */

export function bootAdmin() {
  if (booted) return;
  booted = true;

  injectAdminCss();
  bindGlobalEvents();
  registerAdminRoutes();
  adminRouter.start();

  // 站点名等首屏配置后台也要用（外壳文案），失败不阻断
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
