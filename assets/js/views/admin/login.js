/* views/admin/login.js · 后台登录：纸纹底 + 徽章 + 表单，无顶部导航与页脚 */
import api from '../../api.js';
import { qs } from '../../dom.js';

/** 只接受 /admin 开头的回跳地址，避免被构造成开放重定向 */
function safeNext(raw) {
  const value = String(raw || '');
  if (value.indexOf('/admin') === 0 && value.indexOf('//') !== 0) return value;
  return '/admin';
}

export default function createLogin(context) {
  const next = safeNext(context && context.query ? context.query.next : '');
  let form = null;
  let busy = false;

  function fail(message) {
    const box = qs('#loginError');
    if (box) box.textContent = message || '';
  }

  async function submit(event) {
    event.preventDefault();
    if (busy || !form) return;
    const username = String((form.elements.username || {}).value || '').trim();
    const password = String((form.elements.password || {}).value || '');
    if (!username || !password) {
      fail('请输入账号与密码');
      return;
    }

    busy = true;
    const button = qs('#loginSubmit');
    if (button) {
      button.disabled = true;
      button.textContent = '正在校验…';
    }
    fail('');

    try {
      const data = await api.post('/api/auth/login', { username, password });
      document.dispatchEvent(new CustomEvent('admin:login', { detail: { user: data.user } }));
      document.dispatchEvent(new CustomEvent('admin:toast', { detail: { message: '登录成功' } }));
      document.dispatchEvent(new CustomEvent('admin:navigate', { detail: { path: next } }));
    } catch (err) {
      fail(err.message || '登录失败');
      busy = false;
      if (button) {
        button.disabled = false;
        button.textContent = '进入控制台';
      }
    }
  }

  return {
    render() {
      return '<section class="login-wrap" data-view="admin-login">'
        + '<div class="login-card">'
        + '<div class="login-crest"><span class="crest-ring"></span>'
        + '<span class="crest-letters">ZT</span></div>'
        + '<div class="en-label login-label">ATELIER CONSOLE</div>'
        + '<h1 class="login-title">炼金工房 · 登录</h1>'
        + '<p class="login-sub">纸与墨的工房，只对持钥者开放。</p>'
        + '<form class="login-form" id="loginForm" novalidate>'
        + '<label class="login-field"><span>账号</span>'
        + '<input type="text" name="username" maxlength="64" autocomplete="username" '
        + 'placeholder="admin" required></label>'
        + '<label class="login-field"><span>密码</span>'
        + '<input type="password" name="password" maxlength="128" autocomplete="current-password" '
        + 'placeholder="••••••••" required></label>'
        + '<p class="login-error" id="loginError" role="alert"></p>'
        + '<button class="btn-primary login-submit" id="loginSubmit" type="submit">进入控制台</button>'
        + '</form>'
        + '<p class="login-foot"><a href="/">← 回到前台</a></p>'
        + '</div>'
        + '</section>';
    },

    mount() {
      form = qs('#loginForm');
      if (form) form.addEventListener('submit', submit);

      // 已登录直接进仪表盘：省掉"看到登录页再点一次"的往返
      api.get('/api/auth/me')
        .then((data) => {
          if (data && data.user) {
            document.dispatchEvent(new CustomEvent('admin:login', { detail: { user: data.user } }));
            document.dispatchEvent(new CustomEvent('admin:navigate', { detail: { path: next } }));
          }
        })
        .catch(() => {});
    },

    destroy() {
      if (form) form.removeEventListener('submit', submit);
      form = null;
      busy = false;
    }
  };
}
