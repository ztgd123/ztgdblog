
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
    if (view && !MotionKit.isReduced()) await wait(180);
  }

  swap(html, layout) {
    if (!this.root) return;
    this.root.innerHTML = html || '';
    document.body.dataset.layout = layout;
    this.root.classList.remove('is-leaving');
    window.scrollTo(0, 0);
  }

  enter(view, token) {
    if (!this.root) return;
    this.root.classList.add('is-entering');

    void this.root.offsetWidth;
    window.requestAnimationFrame(() => {
      if (token !== this.navToken) return;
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

    document.body.dataset.layout = route.layout;
    const previous = this.currentView;
    this.currentView = null;
    await this.beforeLeave(previous);
    if (token !== this.navToken) return;

    let view = null;
    let html = '';
    const isCurrent = () => token === this.navToken;
    try {
      if (typeof route.factory === 'function') {
        view = await route.factory({ path: url.pathname, query, params: route.params, isCurrent });
      }
      if (!isCurrent()) return;
      if (view && typeof view.render === 'function') html = await view.render();
    } catch (err) {
      if (!isCurrent()) return;
      console.error('[router] load error', err);
      view = null;
      html = '<section class="view-placeholder" role="alert">页面加载失败，请刷新重试。</section>';
    }
    if (!isCurrent()) return;

    this.swap(html, route.layout);
    this.currentView = view;
    this.currentPath = url.pathname;
    this.enter(view, token);

    store.setState({ route: { path: url.pathname, layout: route.layout, query } });
  }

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
