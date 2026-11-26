/* components/menu.js · M03–M06 全屏分栏菜单，三种关闭方式（X / 点空白 / ESC） */
import MotionKit from '../motion.js';
import * as store from '../store.js';
import { resolveUrl } from './siteIdentity.js';
import { escapeHtml, qs, qsa } from '../dom.js';

let overlay = null;
let trigger = null;
let columnsHost = null;
let isOpen = false;

/** 服务端资源扩展名白名单：这类 URL 由 Express 直接返回文件，不是 SPA 页面，不能交给 Router 拦截 */
const SERVER_RESOURCE_RE = /\.(?:xml|json|txt|rss|atom|pdf)$/i;

/**
 * 判断 URL 是否指向服务端资源（而非 SPA 页面）。
 * 先去掉 query/hash 再匹配扩展名，避免 /rss.xml?v=2 这类带参数的订阅地址被误判成 SPA 路由；
 * SPA 路由都是无扩展名路径（/articles、/category/前端、/2026/11/19/xxx），不会被误伤。
 * @param {string} url 原始 URL
 * @returns {boolean} true 表示应由浏览器原生请求服务端资源
 */
function isServerResource(url) {
  const pathname = String(url || '').split(/[?#]/)[0];
  // 多级路径一律按 SPA 路由处理：slug.js 允许 slug 带点号，/category/前端.pdf、
  // /2026/11/19/foo.xml 都是真实文章/分类路径，若只按扩展名判定会被误伤成服务端资源，
  // 导致菜单漏掉 data-link、原生请求后真实 404。服务端资源都是根级单段路径（/rss.xml 等），
  // 首个 / 之后不应再出现 /，故优先排除多级路径再做扩展名匹配。
  if (pathname.indexOf('/', 1) !== -1) return false;
  return SERVER_RESOURCE_RE.test(pathname);
}

/**
 * 生成菜单 <a> 的属性串（前置一个空格，便于直接拼在 href 之后）。
 * 决策：站内资源型链接不加 data-link、也不加 target —— 交给浏览器原生同窗导航，
 * 行为与侧栏 <a href="/rss.xml" data-rail="rss"> 一致；误加 data-link 会被 Router 拦成 404。
 * 站内 SPA 路由仍加 data-link 交给 Router，外链仍新窗口打开并带 noopener noreferrer。
 * @param {string} url 原始 URL
 * @returns {string} 属性串
 */
function linkAttrs(url) {
  const value = String(url || '');
  if (value.charAt(0) !== '/') return ' target="_blank" rel="noopener noreferrer"';
  if (isServerResource(value)) return '';
  return ' data-link';
}

function column(title, links) {
  return '<section class="menu-column">'
    + `<h3>${escapeHtml(title)}</h3>`
    + links.map((item) => (
      `<a href="${escapeHtml(item.url)}"${linkAttrs(item.url)}>`
      + `${escapeHtml(item.label)}`
      + `${item.isNew ? '<span class="badge-new">NEW</span>' : ''}</a>`
    )).join('')
    + '</section>';
}

function buildColumns(state) {
  if (!columnsHost) return;
  const categories = (state.categories || []).slice(0, 5).map((item) => ({
    label: item.name, url: `/category/${encodeURIComponent(item.slug)}`
  }));
  const years = [];
  // 归档年份列表按北京时间取当前年，否则每年 1 月 1 日 0-8 点会少一个最新年份入口
  const lib = typeof window !== 'undefined' ? window.BeijingTime : null;
  const currentYear = lib && typeof lib.beijingYear === 'function'
    ? lib.beijingYear()
    : new Date().getUTCFullYear();
  for (let i = 0; i < 4; i += 1) years.push({ label: String(currentYear - i), url: `/archive#year-${currentYear - i}` });
  const site = state.site || {};
  const specials = Array.isArray(site.specialLinks) ? site.specialLinks : [];
  const rssUrl = resolveUrl(site.rssUrl, '/rss.xml');

  columnsHost.innerHTML = [
    column('HOME', [
      { label: '首页', url: '/' },
      { label: '最近更新', url: '/recent' },
      { label: '站点公告', url: '/notice' }
    ]),
    column('ARTICLES', [{ label: '全部文章', url: '/articles' }].concat(categories)),
    // NOTES 栏只保留唯一入口「碎碎念」：另外两个入口原先也指向 /notes，属于重复入口，已移除
    column('NOTES', [
      { label: '碎碎念', url: '/notes' }
    ]),
    column('ARCHIVE', years),
    // 专题入口走后台可配的 specialLinks：加一条配置就多一个专题入口，将来游戏库/影视库照此扩展，
    // 不在菜单里硬编码具体专题；没有配置时给一个指向 /topics 的友好占位，而不是导流到文章列表
    column('SPECIAL', specials.length
      ? specials.map((item) => ({ label: item.name || item.label, url: item.url || '/' }))
      : [{ label: '专题整理中', url: '/topics' }]),
    column('ABOUT', [
      { label: '关于我', url: '/about' },
      { label: '友链', url: '/links' },
      { label: '联系', url: '/about#contact' },
      { label: 'RSS', url: rssUrl, isNew: true }
    ])
  ].join('');
}

function open() {
  if (!overlay || isOpen) return;
  isOpen = true;
  overlay.classList.add('is-open');
  overlay.setAttribute('aria-hidden', 'false');
  if (trigger) trigger.setAttribute('aria-expanded', 'true');
  // M05：逐栏 60ms 入场；MotionKit 是唯一 stagger 实现点
  MotionKit.stagger(qsa('.menu-column', overlay), { step: 60, mode: 'in' });
  const closeBtn = qs('.menu-close', overlay);
  if (closeBtn) closeBtn.focus();
}

function close() {
  if (!overlay || !isOpen) return;
  isOpen = false;
  // M06：倒序、逐栏 30ms 收起
  MotionKit.stagger(qsa('.menu-column', overlay), { step: 30, mode: 'out', reverse: true });
  overlay.classList.remove('is-open');
  overlay.setAttribute('aria-hidden', 'true');
  if (trigger) {
    trigger.setAttribute('aria-expanded', 'false');
    trigger.focus();
  }
}

export function initMenu() {
  overlay = document.getElementById('menuOverlay');
  trigger = document.getElementById('menuTrigger');
  columnsHost = document.getElementById('menuColumns');
  if (!overlay || !trigger) return;

  buildColumns(store.getState());
  store.subscribe((state) => {
    if (state.categories || state.site) buildColumns(state);
  });

  trigger.addEventListener('click', () => {
    if (isOpen) close(); else open();
  });

  const closeBtn = document.getElementById('menuClose');
  if (closeBtn) closeBtn.addEventListener('click', close);

  // 点遮罩空白处关闭：只有事件目标就是 overlay 本身才算空白，点栏目不关
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay || event.target.classList.contains('menu-columns')) close();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isOpen) close();
  });

  // 站内链接点击后自动收起，避免菜单盖住新视图
  if (columnsHost) {
    columnsHost.addEventListener('click', (event) => {
      const link = event.target.closest ? event.target.closest('a[data-link]') : null;
      if (link) close();
    });
  }
}

export default { initMenu, open, close };
