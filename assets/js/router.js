/**
 * router.js · 原生 History 路由 + M01 四阶段生命周期（§5.1）。
 * 站内链接统一 data-link 委托拦截，永不整页跳转。
 * navToken 保证快速连点时旧异步结果被丢弃，动画可中断、内容不会错覆盖。
 */
import { wait } from './dom.js';
import MotionKit from './motion.js';
import * as store from './store.js';

function layoutFor(path) {
  if (path.indexOf('/admin/login') === 0) return 'login';
  if (path.indexOf('/admin') === 0) return 'admin';
  return 'site';
}

export class Router {
  constructor(root) {
    this.root = root || document.getElementById('view');
    this.routes = [];
    this.fallback = null;
    this.navToken = 0;
    this.currentView = null;
    this.currentPath = '';
  }

  register(pattern, factory, layout) {
    this.routes.push({ pattern, factory, layout: layout || 'site' });
  }

  setFallback(factory) {
    this.fallback = factory;
  }

  match(pathname) {
    for (let i = 0; i < this.routes.length; i += 1) {
      const route = this.routes[i];
      if (typeof route.pattern === 'string' && route.pattern === pathname) {
        return { factory: route.factory, layout: route.layout, params: {} };
      }
      if (route.pattern instanceof RegExp) {
        const matched = pathname.match(route.pattern);
        if (matched) {
          // 同时接受命名组与数字捕获：正则写法在 T04 两种都会用到
          const params = Object.assign({}, matched.groups || {});
          for (let i = 1; i < matched.length; i += 1) params[i] = matched[i];
          return { factory: route.factory, layout: route.layout, params };
        }
      }
    }
    return {
      factory: this.fallback,
      layout: layoutFor(pathname),
      params: {}
    };
  }

  /** 阶段 1：离场 180ms，先让当前视图解绑 observer / 滚动回调 */
  async beforeLeave(view) {
    if (!this.root) return;
    this.root.classList.remove('is-ready', 'is-entering');
    this.root.classList.add('is-leaving');
    if (view && typeof view.destroy === 'function') {
      try {
        view.destroy();
      } catch (err) {
        console.error('[router] destroy error', err);
      }
    }
    await wait(MotionKit.isReduced() ? 0 : 180);
  }

  /** 阶段 2：换 DOM 与布局模式 */
  swap(html, layout) {
    if (!this.root) return;
    this.root.innerHTML = html || '';
    document.body.dataset.layout = layout;
    this.root.classList.remove('is-leaving');
    window.scrollTo(0, 0);
  }

  /** 阶段 3+4：进入动画 360ms out-quint，动画开始后调 mount 挂事件 */
  enter(view) {
    if (!this.root) return;
    this.root.classList.add('is-entering');
    // 强制 reflow，让起始态 (opacity:0 / translateY(12px)) 真正生效
    void this.root.offsetWidth;
    window.requestAnimationFrame(() => {
      this.root.classList.remove('is-entering');
      this.root.classList.add('is-ready');
      if (view && typeof view.mount === 'function') {
        try {
          view.mount();
        } catch (err) {
          console.error('[router] mount error', err);
        }
      }
    });
  }

  async navigate(rawPath, options) {
    const opts = options || {};
    const token = ++this.navToken;

    const url = new URL(String(rawPath || '/'), window.location.origin);
    if (url.origin !== window.location.origin) {
      window.location.href = rawPath;
      return;
    }
    const target = `${url.pathname}${url.search}${url.hash}`;
    if (!opts.pop && target !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
      window.history[opts.replace ? 'replaceState' : 'pushState']({}, '', target);
    }

    const route = this.match(url.pathname);
    const query = {};
    url.searchParams.forEach((value, key) => { query[key] = value; });

    // 布局先切，避免离场时还带着上一页的常驻栏
    document.body.dataset.layout = route.layout;
    await this.beforeLeave(this.currentView);
    if (token !== this.navToken) return;

    let view = null;
    if (typeof route.factory === 'function') {
      try {
        view = await route.factory({ path: url.pathname, query, params: route.params });
      } catch (err) {
        console.error('[router] factory error', err);
      }
    }
    if (token !== this.navToken) return;

    const html = view && typeof view.render === 'function' ? await view.render() : '';
    if (token !== this.navToken) return;

    this.swap(html, route.layout);
    this.currentView = view;
    this.currentPath = url.pathname;
    this.enter(view);

    store.setState({ route: { path: url.pathname, layout: route.layout, query } });
  }

  /** 全局委托：只拦站内、左键、无修饰键、非 new tab 的真实路径链接 */
  start() {
    document.addEventListener('click', (event) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      let anchor = event.target;
      while (anchor && anchor !== document && (!anchor.matches || !anchor.matches('a[data-link]'))) {
        anchor = anchor.parentNode;
      }
      if (!anchor || anchor === document) return;
      if (anchor.target && anchor.target !== '_self') return;
      if (anchor.hasAttribute('download')) return;
      const href = anchor.getAttribute('href') || '';
      if (!href || href.charAt(0) !== '/') return;
      event.preventDefault();
      this.navigate(href);
    });

    window.addEventListener('popstate', () => {
      this.navigate(`${window.location.pathname}${window.location.search}${window.location.hash}`, { pop: true });
    });
  }
}

const router = new Router();
export default router;
