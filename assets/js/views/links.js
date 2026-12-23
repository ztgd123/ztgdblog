
import api from '../api.js';
import { escapeHtml } from '../dom.js';
import MotionKit from '../motion.js';

const REQUIREMENTS = [
  '广告与外链请克制',
  '站点期望长期稳定可访问',
  '本站只连结个人博客、记录站或小型兴趣站。商业推广、导航站、资源下载站、采集站、纯广告站一律谢绝',
  '内容合规：不含政治敏感、违法违规、色情赌博内容，不含恶意软件或可疑脚本；转载文章须注明出处',
  '由于人工审核，可能有延误。审核通过前不会在前台显示'
];

const OUR_LINK = [
  ['站名', 'ZTGD的小窝'],
  ['网址', 'https://ztgdblog.icu'],
  ['简介', 'Aloha~'],
  ['头像', 'https://ztgdblog.icu/medias/logo.png'],
  ['RSS', 'https://ztgdblog.icu/feed/']
];

function logoOf(link) {
  if (link.logoUrl) return `<img src="${escapeHtml(link.logoUrl)}" alt="">`;
  return escapeHtml(link.logoText || (link.name || '?').slice(0, 1));
}

function applyModalHtml() {
  const requirements = REQUIREMENTS.map((item) => `<li>${escapeHtml(item)}</li>`).join('');
  const ourLink = OUR_LINK.map((item) => (
    '<div class="link-apply-ours__row">'
    + `<dt>${escapeHtml(item[0])}</dt><dd><code>${escapeHtml(item[1])}</code></dd>`
    + '</div>'
  )).join('');

  return '<div class="link-apply-modal" id="linkApplyModal" aria-hidden="true" role="dialog" '
    + 'aria-modal="true" aria-labelledby="linkApplyTitle">'
    + '<div class="link-apply-modal__mask" data-close-apply></div>'
    + '<div class="link-apply-modal__card">'
    + '<button class="link-apply-modal__close" type="button" data-close-apply aria-label="关闭申请弹窗">×</button>'
    + '<h3 id="linkApplyTitle">申请友链</h3>'
    + '<div class="link-apply-modal__grid">'
    + '<section class="link-apply-requirements">'
    + '<h4>友链要求</h4>'
    + `<ol>${requirements}</ol>`
    + '</section>'
    + '<section class="link-apply-ours">'
    + '<h4>请先添加本站</h4>'
    + `<dl>${ourLink}</dl>`
    + '<p>添加完成后再提交申请，审核时会尝试核对</p>'
    + '</section>'
    + '</div>'
    + '<form class="link-apply-form" id="linkApplyForm">'
    + '<label><span>名称 *</span><input name="name" type="text" maxlength="64" required '
    + 'placeholder="与您站点的实际标题一致"></label>'
    + '<label><span>地址 *</span><input name="url" type="url" maxlength="500" required '
    + 'placeholder="https://"></label>'
    + '<label><span>描述 *</span><input name="description" type="text" maxlength="255" required '
    + 'placeholder="一句话介绍您"></label>'
    + '<label><span>Logo 地址 *</span><input name="logoUrl" type="url" maxlength="500" required '
    + 'placeholder="https://.../logo.png"></label>'
    + '<label class="link-apply-form__wide"><span>RSS 地址 *</span>'
    + '<input name="rssUrl" type="url" maxlength="500" required placeholder="https://.../feed/"></label>'
    + '<p class="link-apply-msg" id="linkApplyMsg" role="status" aria-live="polite"></p>'
    + '<div class="link-apply-actions">'
    + '<button class="btn-primary" type="submit" id="linkApplySubmit">提交申请</button>'
    + '<button class="btn-ghost" type="button" data-close-apply>取消</button>'
    + '</div>'
    + '</form>'
    + '</div>'
    + '</div>';
}

function setMessage(node, text, type) {
  if (!node) return;
  node.textContent = text;
  node.className = `link-apply-msg${type ? ` is-${type}` : ''}`;
}

function linkCard(link) {
  return `<a class="link-card" href="${escapeHtml(link.url)}" target="_blank" rel="noopener noreferrer">`
    + `<div class="lg">${logoOf(link)}</div>`
    + `<b>${escapeHtml(link.name)}</b>`
    + `<small>${escapeHtml(link.description || '')}</small>`
    + '</a>';
}

export default function createLinks() {
  return {
    async render() {
      const list = await api.get('/api/links');
      const mutual = list.filter((link) => link.relation !== 'following');
      const following = list.filter((link) => link.relation === 'following');
      return '<section class="links-view">'
        + '<h2 class="page-title">LINKS</h2>'
        + '<p class="page-sub">一些值得常去的地方</p>'
        + '<p class="friends-entry">看看这些站点的<a href="/friends" data-link class="friends-entry__link">最近更新</a></p>'
        + '<h3 class="section-title">相互友链</h3>'
        + `<div class="link-grid">${mutual.map(linkCard).join('')}`
        + '<button class="link-card link-apply" type="button" id="linkApplyOpen">'
        + '<div class="lg">+</div><b>申请友链</b><small>填写信息吧~</small></button>'
        + '</div>'
        + (following.length ? '<h3 class="section-title">单向关注</h3>'
          + `<div class="link-grid">${following.map(linkCard).join('')}</div>` : '')
        + applyModalHtml()
        + '</section>';
    },
    mount() {
      MotionKit.observeList(document.querySelectorAll('.link-card'), { batch: 8, step: 70 });
      const modal = document.getElementById('linkApplyModal');
      const form = document.getElementById('linkApplyForm');
      const submit = document.getElementById('linkApplySubmit');
      const msg = document.getElementById('linkApplyMsg');
      const openBtn = document.getElementById('linkApplyOpen');
      if (!modal || !form || !openBtn) return;

      const isOpen = () => modal.classList.contains('is-open');
      const open = () => {
        modal.classList.add('is-open');
        modal.setAttribute('aria-hidden', 'false');
        const first = form.querySelector('input');
        if (first) first.focus();
      };
      const close = () => {
        modal.classList.remove('is-open');
        modal.setAttribute('aria-hidden', 'true');
      };

      const onOpen = () => {
        setMessage(msg, '', '');
        open();
      };
      const onClick = (event) => {
        if (event.target.closest && event.target.closest('[data-close-apply]')) close();
      };
      const onKey = (event) => {
        if (event.key === 'Escape' && isOpen()) close();
      };
      const onSubmit = async (event) => {
        event.preventDefault();
        const value = (key) => String((form.elements[key] || {}).value || '').trim();
        const payload = {
          name: value('name'),
          url: value('url'),
          description: value('description'),
          logoUrl: value('logoUrl'),
          rssUrl: value('rssUrl')
        };
        if (submit) {
          submit.disabled = true;
          submit.textContent = '提交中…';
        }
        setMessage(msg, '正在提交申请…', '');
        try {
          await api.post('/api/links/apply', payload);
          form.reset();
          setMessage(msg, '申请已提交。审核结果只在站内更新，通过前不会显示在前台，请耐心等待。', 'ok');
        } catch (err) {
          setMessage(msg, err.message || '提交失败，请稍后再试。', 'error');
        } finally {
          if (submit) {
            submit.disabled = false;
            submit.textContent = '提交申请';
          }
        }
      };

      openBtn.addEventListener('click', onOpen);
      modal.addEventListener('click', onClick);
      document.addEventListener('keydown', onKey);
      form.addEventListener('submit', onSubmit);
      this._cleanup = () => {
        openBtn.removeEventListener('click', onOpen);
        modal.removeEventListener('click', onClick);
        document.removeEventListener('keydown', onKey);
        form.removeEventListener('submit', onSubmit);
      };
    },
    destroy() {
      if (this._cleanup) this._cleanup();
    }
  };
}
