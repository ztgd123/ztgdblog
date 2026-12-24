import api from '../../api.js';
import { escapeHtml } from '../../dom.js';

const ALBUM_DEFAULT_COVER = 'https://cdn.jsdelivr.net/gh/ztgd123/picx-images-hosting@main/default/ztgd-default.6c3f00.webp';

function isHttpUrl(value) {
  return /^https?:\/\//i.test(String(value || '').trim());
}

// 与后端 VIDEO_EXT_RE 一致：后台列表即使拿到旧数据也能识别视频并显示播放占位。
const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v|ogv)(?:[?#].*)?$/i;

function isVideoUrl(url) {
  return VIDEO_EXT_RE.test(String(url || '').trim());
}

// 与前台一致：给封面视频拼 #t=0.1 尽量显示首帧，仅用于封面预览，不改真实链接。
function videoPosterSrc(url) {
  const raw = String(url || '').trim();
  if (!raw || raw.includes('#')) return raw;
  return `${raw}#t=0.1`;
}

function mediaCountLabel(album) {
  const items = Array.isArray(album.items) ? album.items : [];
  let photoCount = 0;
  let videoCount = 0;
  items.forEach((item) => {
    if (item && (item.mediaType === 'video' || isVideoUrl(item.imageUrl))) videoCount += 1;
    else photoCount += 1;
  });
  const parts = [];
  if (photoCount || !videoCount) parts.push(`${photoCount} 张照片`);
  if (videoCount) parts.push(`${videoCount} 个视频`);
  return parts.join(' · ');
}

function albumTimeText(iso) {
  const pad = (n) => (n < 10 ? `0${n}` : String(n));
  const lib = typeof window !== 'undefined' ? window.BeijingTime : null;
  if (lib && typeof lib.beijingParts === 'function') {
    const p = lib.beijingParts(iso);
    if (p) {
      return `${p.year}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}`;
    }
  }
  const ms = Date.parse(String(iso || ''));
  if (isNaN(ms)) return '—';
  const d = new Date(ms + 8 * 3600 * 1000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} `
    + `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

function albumImgHtml(url, className) {
  const fallback = ALBUM_DEFAULT_COVER.replace(/'/g, "\\'");
  return `<img class="${className}" src="${escapeHtml(url)}" alt="" loading="lazy" `
    + 'referrerpolicy="no-referrer" '
    + `onerror="if(this.dataset.fallback){this.style.display='none';}`
    + `else{this.dataset.fallback='1';this.src='${fallback}';}">`;
}

function imageRow(item) {
  const url = String(item.imageUrl || '');
  const safe = isHttpUrl(url) ? url.trim() : '';
  // 视频链接不能放进 <img>（会裂图），预览列用统一的播放符号占位。
  const isVideo = item.mediaType === 'video' || isVideoUrl(safe || url);
  const preview = safe
    ? (isVideo
      ? '<span class="album-admin-thumb album-admin-thumb--video" aria-label="视频">▶</span>'
      : albumImgHtml(safe, 'album-admin-thumb'))
    : '—';
  const link = safe
    ? `<a class="table-link album-admin-url" href="${escapeHtml(safe)}" target="_blank" `
      + `rel="noopener noreferrer">${escapeHtml(safe)}</a>`
    : `<span class="album-admin-url">${escapeHtml(url || '—')}</span>`;
  return '<tr>'
    + `<td class="album-admin-preview-cell">${preview}</td>`
    + `<td class="album-admin-url-cell">${link}</td>`
    + `<td class="album-admin-desc-cell">${escapeHtml(item.description || '—')}</td>`
    + `<td class="num album-admin-time">${escapeHtml(albumTimeText(item.createdAt))}</td>`
    + '<td class="ops">'
    + `<button class="op op--danger" type="button" data-del-album-item="${escapeHtml(item.id)}">删除</button>`
    + '</td>'
    + '</tr>';
}

function albumCard(album, open) {
  const coverUrl = isHttpUrl(album.cover) ? String(album.cover).trim() : ALBUM_DEFAULT_COVER;
  // 封面可能是视频：用静音 <video> 显示首帧；加载失败时换回默认封面图，避免后台出现裂图/黑块。
  const coverIsVideo = album.coverType === 'video' || isVideoUrl(coverUrl);
  const coverFallback = ALBUM_DEFAULT_COVER.replace(/'/g, "\\'");
  const cover = coverIsVideo
    ? `<video class="album-admin-cover" src="${escapeHtml(videoPosterSrc(coverUrl))}" muted playsinline`
      + ' preload="metadata" referrerpolicy="no-referrer"'
      + ` onerror="this.onerror=null;this.outerHTML='&lt;img class=&quot;album-admin-cover&quot; src=&quot;${coverFallback}&quot; alt=&quot;&quot; referrerpolicy=&quot;no-referrer&quot;&gt;'"></video>`
    : albumImgHtml(coverUrl, 'album-admin-cover');
  const sortOrder = album.sortOrder ?? 0;
  return `<section class="panel album-admin-card" data-album-id="${escapeHtml(album.id)}">`
    + '<div class="panel__head album-admin-card__head">'
    + '<div class="album-admin-card__main">'
    + cover
    + '<div class="album-admin-card__info">'
    + `<h2 class="panel__title">${escapeHtml(album.title)}</h2>`
    + `<p class="album-admin-card__desc">${escapeHtml(album.description || '—')}</p>`
    + `<div class="album-admin-card__meta">${mediaCountLabel(album)} · 排序 ${escapeHtml(sortOrder)}</div>`
    + '</div>'
    + '</div>'
    + '<div class="album-admin-card__actions">'
    + `<button class="op" type="button" data-toggle aria-expanded="${open}">${open ? '收起' : '查看图片'}</button>`
    + '<button class="op" type="button" data-edit>编辑</button>'
    + '<button class="op op--danger" type="button" data-delete>删除</button>'
    + '<button class="btn-primary album-admin-add-btn" type="button" data-add>新增图片 / 视频</button>'
    + '</div></div>'
    + (open ? '<div data-images></div>' : '')
    + '</section>';
}

export function albumsHtml() {
  return '<div class="admin-head">'
    + '<div><div class="en-label">ALBUMS</div><h1 class="admin-h1">相册管理</h1></div>'
    + '</div>'
    + '<p class="panel__desc">封面自动取相册最新一项（图片或视频），没有内容时使用默认封面；'
    + '图片或视频直接填链接添加，视频按链接后缀识别（.mp4 / .webm / .mov / .m4v / .ogv），上传日期自动记录不可修改。描述支持 Markdown，可换行和添加链接。</p>'
    + '<section class="panel">'
    + '<div class="panel__head"><h2 class="panel__title" id="albumFormTitle">新增相册</h2></div>'
    + '<form class="inline-form" id="albumForm">'
    + '<input type="hidden" id="albumId" value="">'
    + '<div class="inline-form__row">'
    + '<label class="side-field"><span>相册名称</span>'
    + '<input type="text" id="albumTitle" maxlength="120" required placeholder="填写相册名称"></label>'
    + '<label class="side-field"><span>描述（选填，支持 Markdown）</span>'
    + '<textarea id="albumDesc" rows="3" maxlength="500" '
    + 'placeholder="支持 Markdown，可换行；链接写法：[文章标题](/2026/12/24/your-slug)"></textarea></label>'
    + '<label class="side-field"><span>排序（选填）</span>'
    + '<input type="number" id="albumSort" value="0"></label>'
    + '</div>'
    + '<div class="inline-form__actions">'
    + '<button class="btn-primary" type="submit">保存相册</button>'
    + '<button class="btn-ghost" type="button" id="albumReset">清空</button>'
    + '</div>'
    + '</form>'
    + '</section>'
    + '<section class="panel" id="imagePanel" hidden><h2 class="panel__title"></h2>'
    + '<form class="inline-form album-admin-item-form">'
    + '<div class="inline-form__row">'
    + '<label class="side-field"><span>图片 / 视频 URL</span>'
    + '<input type="text" inputmode="url" name="imageUrl" placeholder="https://..." '
    + 'maxlength="1000" required></label>'
    + '<label class="side-field"><span>描述（选填，支持 Markdown）</span>'
    + '<textarea name="description" rows="2" maxlength="500" '
    + 'placeholder="支持 Markdown，可换行"></textarea></label>'
    + '</div>'
    + '<p class="side-hint album-admin-item-hint">上传日期自动记录为添加时间，不可修改</p>'
    + '<div class="inline-form__actions">'
    + '<button class="btn-primary" type="submit">添加图片 / 视频</button>'
    + '<button class="btn-ghost" type="button" data-cancel-album-item>取消</button>'
    + '</div>'
    + '</form>'
    + '</section>'
    + '<div class="album-admin-tools"><label class="side-field">'
    + '<input type="search" id="albumSearch" placeholder="搜索相册名称或描述" aria-label="搜索相册名称或描述"></label>'
    + '<div id="albumPages" aria-live="polite"></div></div><div id="albumCards"></div>';
}

function pageOf(list, requested, size) {
  const count = Math.max(1, Math.ceil(list.length / size));
  const page = Math.min(count, Math.max(1, requested));
  const start = (page - 1) * size;
  const controls = `<span>共 ${list.length} 条 · ${page} / ${count} 页</span>`
    + (count === 1 ? '' : [['首页', 1], ['上一页', page - 1], ['下一页', page + 1], ['末页', count]]
      .map(([label, target]) => `<button type="button" class="op" data-page="${target}" `
        + `${target === page || target < 1 || target > count ? 'disabled' : ''}>${label}</button>`).join(''));
  return { page, controls, rows: list.slice(start, start + size) };
}

function matches(list, value, key) {
  const term = value.trim().toLowerCase();
  if (!term) return list;
  return list.filter((entry) => `${entry[key] || ''}\n${entry.description || ''}`.toLowerCase().includes(term));
}

export function bindAlbums(data, toast, loadAlbums) {
  const get = (id) => document.getElementById(id);
  const form = get('albumForm');
  if (!form || !data) return;
  const imagePanel = get('imagePanel');
  const imageForm = imagePanel.querySelector('form');
  const search = get('albumSearch');
  const pages = get('albumPages');
  const cards = get('albumCards');
  const albumId = get('albumId');
  const base = '/api/admin/albums';
  let list = data.list || [];
  let filtered = list;
  let page = 1;
  let openId = '';
  let imagePage = 1;
  let imageQuery = '';
  let images = [];
  let busy = false;
  let dirty = false;
  let visible = new Map();

  function renderImages() {
    const host = cards.querySelector('[data-image-results]');
    if (!host) return;
    const result = pageOf(images, imagePage, 20);
    imagePage = result.page;
    const empty = imageQuery.trim() ? '没有匹配的图片或视频' : '还没有内容，点击「新增图片 / 视频」添加';
    host.innerHTML = `<div class="album-admin-tools">${result.controls}</div>`
      + '<div class="table-wrap album-admin-table-wrap"><table class="admin-table">'
      + '<thead><tr><th>预览</th><th>链接</th><th>描述</th><th>上传日期</th><th>操作</th></tr></thead>'
      + `<tbody>${result.rows.map(imageRow).join('') || `<tr><td class="table-empty" colspan="5">${empty}</td></tr>`}</tbody>`
      + '</table></div>';
  }

  function filterImages() {
    const album = visible.get(openId);
    images = matches(album && Array.isArray(album.items) ? album.items : [], imageQuery, 'imageUrl');
    renderImages();
  }

  function render() {
    const result = pageOf(filtered, page, 10);
    page = result.page;
    pages.innerHTML = result.controls;
    visible = new Map(result.rows.map((album) => [String(album.id), album]));
    cards.innerHTML = result.rows.map((album) => albumCard(album, String(album.id) === openId)).join('')
      || `<p class="muted album-admin-empty">${list.length ? '没有匹配的相册' : '还没有相册'}</p>`;
    const host = cards.querySelector('[data-images]');
    if (!host) return;
    host.innerHTML = '<label class="side-field"><input type="search" placeholder="搜索链接或描述" '
      + 'aria-label="搜索链接或描述"></label><div data-image-results></div>';
    const input = host.querySelector('input');
    input.value = imageQuery;
    input.addEventListener('input', () => {
      imageQuery = input.value;
      imagePage = 1;
      filterImages();
    });
    filterImages();
  }

  function resetAlbum() {
    form.reset();
    albumId.value = '';
    get('albumFormTitle').textContent = '新增相册';
    dirty = false;
  }

  function resetImage() {
    imageForm.reset();
    imagePanel.hidden = true;
    imagePanel.dataset.id = '';
  }

  async function save(action, done) {
    if (busy) return;
    busy = true;
    const fields = [form, imageForm].flatMap((node) => Array.from(node.elements));
    fields.forEach((field) => { field.disabled = true; });
    let saved = false;
    try {
      await action();
      saved = true;
      if (done) done();
      const fresh = await loadAlbums();
      list = fresh.list;
      filtered = matches(list, search.value, 'title');
      render();
      toast('操作成功');
    } catch (err) {
      toast(saved ? '操作已保存，列表刷新失败，请手动刷新' : err.message || '操作失败', 'error');
    } finally {
      busy = false;
      fields.forEach((field) => { field.disabled = false; });
    }
  }

  form.addEventListener('input', () => { dirty = true; });
  get('albumReset').addEventListener('click', resetAlbum);
  imageForm.querySelector('[data-cancel-album-item]').addEventListener('click', resetImage);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const id = albumId.value;
    const title = get('albumTitle').value.trim();
    if (!title) return toast('请填写相册名称', 'error');
    const payload = { title, description: get('albumDesc').value.trim(), sortOrder: Number(get('albumSort').value) };
    save(() => id ? api.put(`${base}/${id}`, payload) : api.post(base, payload), resetAlbum);
  });
  imageForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const imageUrl = imageForm.elements.imageUrl.value.trim();
    const description = imageForm.elements.description.value.trim();
    if (!isHttpUrl(imageUrl)) return toast('请填写完整的 HTTP 或 HTTPS 图片或视频链接', 'error');
    const id = imagePanel.dataset.id;
    save(() => api.post(`${base}/${id}/items`, { imageUrl, description }), resetImage);
  });

  search.addEventListener('input', () => {
    page = 1;
    filtered = matches(list, search.value, 'title');
    render();
  });
  pages.addEventListener('click', (event) => {
    const button = event.target.closest('[data-page]');
    if (!button) return;
    page = Number(button.dataset.page);
    render();
  });
  cards.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button || busy) return;
    const id = button.closest('[data-album-id]').dataset.albumId;
    const album = visible.get(id);
    const action = button.dataset;
    if ('page' in action) {
      imagePage = Number(action.page);
      renderImages();
    } else if ('toggle' in action) {
      openId = openId === id ? '' : id;
      imageQuery = '';
      imagePage = 1;
      render();
    } else if ('edit' in action) {
      if (dirty && !window.confirm('放弃当前相册的未保存修改？')) return;
      albumId.value = id;
      get('albumTitle').value = album.title || '';
      get('albumDesc').value = album.description || '';
      get('albumSort').value = album.sortOrder ?? 0;
      get('albumFormTitle').textContent = `编辑相册 #${id}`;
      dirty = false;
      get('albumTitle').focus();
    } else if ('add' in action) {
      if (imagePanel.dataset.id !== id) {
        if (!imagePanel.hidden && !window.confirm('放弃尚未添加的内容？')) return;
        imageForm.reset();
        imagePanel.dataset.id = id;
      }
      imagePanel.querySelector('h2').textContent = `新增图片 / 视频 · ${album.title} #${id}`;
      imagePanel.hidden = false;
      imageForm.elements.imageUrl.focus();
    } else if ('delete' in action && window.confirm(`确认删除相册「${album.title}」和其中的全部图片 / 视频？`)) {
      save(() => api.del(`${base}/${id}`), () => {
        if (id === albumId.value) resetAlbum();
        if (id === imagePanel.dataset.id) resetImage();
        if (id === openId) openId = '';
      });
    } else if (action.delAlbumItem && window.confirm('删除后无法恢复，确认删除这条内容？')) {
      save(() => api.del(`${base}/${id}/items/${action.delAlbumItem}`));
    }
  });
  render();
}
