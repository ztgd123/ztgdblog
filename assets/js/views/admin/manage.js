
import api from '../../api.js';
import { PLATFORMS } from '../../gamePlatforms.js';
import {
  escapeHtml, qs, qsa, formatMonthDay
} from '../../dom.js';



function toast(message, type) {
  document.dispatchEvent(new CustomEvent('admin:toast', { detail: { message, type } }));
}

function go(path) {
  document.dispatchEvent(new CustomEvent('admin:navigate', { detail: { path } }));
}

function sectionOf(path) {
  if (path.indexOf('/admin/posts') === 0) return 'posts';
  if (path.indexOf('/admin/notes') === 0) return 'notes';
  if (path.indexOf('/admin/comments') === 0) return 'comments';
  if (path.indexOf('/admin/taxonomy') === 0) return 'taxonomy';
  if (path.indexOf('/admin/links') === 0) return 'links';
  if (path.indexOf('/admin/games') === 0) return 'games';
  if (path.indexOf('/admin/books') === 0) return 'books';
  if (path.indexOf('/admin/footprints') === 0) return 'footprints';
  if (path.indexOf('/admin/albums') === 0) return 'albums';
  if (path.indexOf('/admin/settings') === 0) return 'settings';
  if (path.indexOf('/admin/media') === 0 || path.indexOf('/admin/backup') === 0) return 'media';
  return 'posts';
}

function pageNav(base, query, data) {
  if (!data || !data.pages || data.pages <= 1) return '';
  const keep = [];
  Object.keys(query || {}).forEach((key) => {
    if (key === 'page') return;
    const value = query[key];
    if (value === undefined || value === null || value === '') return;
    keep.push(`${encodeURIComponent(key)}=${encodeURIComponent(value)}`);
  });
  const prefix = keep.length ? `${base}?${keep.join('&')}&page=` : `${base}?page=`;

  const items = [];
  for (let p = 1; p <= data.pages; p += 1) {

    const far = data.pages > 9 && Math.abs(p - data.page) > 2 && p !== 1 && p !== data.pages;
    if (far) {
      if (p === 2 || p === data.pages - 1) items.push('<span class="pg-gap">…</span>');
      continue;
    }
    items.push(`<a class="pg${p === data.page ? ' is-active' : ''}" href="${prefix}${p}" data-link>${p}</a>`);
  }
  return `<nav class="pager" aria-label="分页">${items.join('')}</nav>`;
}

function emptyRow(colspan, text) {
  return `<tr><td class="table-empty" colspan="${colspan}">${escapeHtml(text)}</td></tr>`;
}

function statusTag(status) {
  const map = {
    published: ['已发布', 'ok'],
    draft: ['草稿', 'muted'],
    pending: ['待审核', 'warn'],
    approved: ['已通过', 'ok'],
    rejected: ['已拒绝', 'bad'],
    spam: ['垃圾', 'bad']
  };
  const pair = map[status] || [status, 'muted'];
  return `<span class="tag tag--${pair[1]}">${escapeHtml(pair[0])}</span>`;
}



async function loadPosts(query) {
  return api.get('/api/admin/articles', {
    status: query.status || '',
    keyword: query.keyword || '',
    page: query.page || 1,
    pageSize: 20
  });
}

function postsHtml(data, query) {
  const rows = (data.list || []).map((item) => (
    '<tr>'
    + `<td><a class="table-link" href="${escapeHtml(item.url)}">${escapeHtml(item.title)}</a>`
    // 为什么只放一个无文字标记：列表不显示谜题与密码，避免后台也泄露线索。
    + (item.isEncrypted ? '<span class="admin-lock" aria-label="加密文章" title="加密文章"></span>' : '')
    + `<div class="table-sub">${escapeHtml(item.slug)}</div></td>`
    + `<td>${statusTag(item.status)}</td>`
    + `<td class="num">${escapeHtml(item.category || '—')}</td>`
    + `<td class="num">${escapeHtml(formatMonthDay(item.publishedAt))}</td>`
    + `<td class="num">${item.wordCount} 字 / ${item.readingMinutes}′</td>`
    + `<td class="num">${item.viewCount}</td>`
    + `<td class="num">${item.commentCount}</td>`
    + '<td class="ops">'
    + `<a class="op" href="/admin/posts/${item.id}/edit" data-link>编辑</a>`
    + `<button class="op op--danger" type="button" data-del-post="${item.id}">删除</button>`
    + '</td>'
    + '</tr>'
  )).join('');

  const filter = ['', 'published', 'draft'].map((value) => {
    const label = value === '' ? '全部' : (value === 'published' ? '已发布' : '草稿');
    const active = String(query.status || '') === value ? ' is-active' : '';
    const href = value ? `/admin/posts?status=${value}` : '/admin/posts';
    return `<a class="chip${active}" href="${href}" data-link>${label}</a>`;
  }).join('');

  return '<div class="admin-head">'
    + '<div><div class="en-label">POSTS</div><h1 class="admin-h1">文章管理</h1></div>'
    + '<div class="admin-head__actions"><a class="btn-primary" href="/admin/posts/new" data-link>写文章</a></div>'
    + '</div>'
    + `<div class="filters">${filter}<span class="filters__count">共 ${data.total} 篇</span></div>`
    + '<div class="table-wrap"><table class="admin-table">'
    + '<thead><tr><th>标题</th><th>状态</th><th>分类</th><th>日期</th><th>篇幅</th>'
    + '<th>阅读</th><th>评论</th><th>操作</th></tr></thead>'
    + `<tbody>${rows || emptyRow(8, '还没有文章')}</tbody>`
    + '</table></div>'
    + pageNav('/admin/posts', query, data);
}

async function loadNotes(query) {
  return api.get('/api/admin/notes', {
    status: query.status || '',
    page: query.page || 1,
    pageSize: 20
  });
}

// 列表行渲染抽成公共函数：首次渲染与同步后原地刷新共用，避免两处各写一份导致不一致。
function noteRowsHtml(data) {
  const rows = (data.list || []).map((item) => (
    '<tr>'
    + `<td class="note-cell"><div class="note-text">${escapeHtml(item.content)}</div>`
    + `<div class="table-sub">${escapeHtml(item.label || '无标签')} · `
    + `${(item.images || []).length} 张图</div></td>`
    + `<td>${statusTag(item.status || 'published')}</td>`
    + `<td class="num">${escapeHtml(formatMonthDay(item.publishedAt))}</td>`
    + '</tr>'
  )).join('');
  return rows || emptyRow(3, '还没有说说，点上方按钮从 Memos 同步');
}

function notesHtml(data) {
  return '<div class="admin-head">'
    + '<div><div class="en-label">NOTES</div><h1 class="admin-h1">说说管理</h1></div>'
    + '</div>'
    // 碎碎念改为 memos 的只读镜像：不再提供手动新建/编辑，只保留手动同步入口。
    + '<section class="panel">'
    + '<div class="panel__head"><h2 class="panel__title">从 Memos 同步</h2></div>'
    + '<p class="panel__desc">碎碎念来自 Memos，点同步拉取访客可见的内容。'
    + '只同步访客可见（PUBLIC）的碎碎念，私密、需密码、空间内的内容会被拦截，不会同步过来。</p>'
    + '<div class="inline-form__actions">'
    + '<button class="btn-primary" type="button" id="memosSyncBtn">从 Memos 同步</button>'
    + '</div>'
    + '<p class="muted">需要先在「站点设置」配置 Memos 站点地址与访问令牌。</p>'
    + '<div class="panel__desc" id="memosSyncResult" hidden></div>'
    + '</section>'
    + '<div class="table-wrap"><table class="admin-table">'
    + '<thead><tr><th>内容</th><th>状态</th><th>日期</th></tr></thead>'
    + `<tbody id="notesTbody">${noteRowsHtml(data)}</tbody>`
    + '</table></div>'
    + pageNav('/admin/notes', {}, data);
}

async function loadComments(query) {
  return api.get('/api/admin/comments', {
    status: query.status || '',
    page: query.page || 1,
    pageSize: 20
  });
}

function commentsHtml(data, query) {
  const rows = (data.list || []).map((item) => {

    const avatar = item.authorAvatar
      ? `<img class="cmt-author__avatar" src="${escapeHtml(item.authorAvatar)}" alt="" loading="lazy" onerror="this.style.display='none'">`
      : '';
    return '<tr>'
      + `<td><div class="cmt-author">${avatar}${escapeHtml(item.authorName)}`
      + `<span class="table-sub">${escapeHtml(item.authorEmail || '')}</span></div>`
      + `<div class="note-text">${escapeHtml(item.content)}</div></td>`
      + `<td class="num">${escapeHtml(item.targetTitle || item.targetType)}</td>`
      + `<td>${statusTag(item.status)}</td>`
      + `<td class="num">${escapeHtml(formatMonthDay(item.createdAt))}</td>`
      + '<td class="ops">'
      + (item.status !== 'approved'
        ? `<button class="op" type="button" data-moderate="${item.id}" data-status="approved">通过</button>`
        : `<button class="op" type="button" data-moderate="${item.id}" data-status="pending">撤下</button>`)
      + `<button class="op" type="button" data-moderate="${item.id}" data-status="spam">垃圾</button>`
      + `<button class="op op--danger" type="button" data-del-comment="${item.id}">删除</button>`
      + '</td>'
      + '</tr>';
  }).join('');

  const tabs = [
    ['', '全部'], ['pending', '待审核'], ['approved', '已通过'], ['spam', '垃圾']
  ].map((pair) => {
    const active = String(query.status || '') === pair[0] ? ' is-active' : '';
    const href = pair[0] ? `/admin/comments?status=${pair[0]}` : '/admin/comments';
    return `<a class="chip${active}" href="${href}" data-link>${pair[1]}</a>`;
  }).join('');

  return '<div class="admin-head">'
    + '<div><div class="en-label">COMMENTS</div><h1 class="admin-h1">评论管理</h1></div>'
    + '</div>'
    + `<div class="filters">${tabs}<span class="filters__count">共 ${data.total} 条</span></div>`
    + '<p class="panel__desc">前台提交的评论一律 pending，审核通过后才会出现在文章页，'
    + '同时把该文章的评论数 +1。</p>'
    + '<div class="table-wrap"><table class="admin-table">'
    + '<thead><tr><th>评论</th><th>目标</th><th>状态</th><th>时间</th><th>操作</th></tr></thead>'
    + `<tbody>${rows || emptyRow(5, '没有评论')}</tbody>`
    + '</table></div>'
    + pageNav('/admin/comments', query, data);
}



async function loadTaxonomy() {
  const [categoryData, tagData] = await Promise.all([
    api.get('/api/admin/categories'),
    api.get('/api/admin/tags')
  ]);
  return { categories: categoryData.list || [], tags: tagData.list || [] };
}

function taxonomyColumn(kind, label, list) {
  const rows = list.map((item) => (
    '<li class="tax-row">'
    + `<span class="tax-name">${escapeHtml(item.name)}</span>`
    + `<span class="tax-slug">${escapeHtml(item.slug)}</span>`
    + `<span class="tax-count">${item.count}</span>`
    + '<span class="tax-ops">'
    + `<button class="op" type="button" data-edit-tax="${kind}" data-id="${item.id}" `
    + `data-name="${escapeHtml(item.name)}" data-slug="${escapeHtml(item.slug)}" `
    + `data-description="${escapeHtml(item.description || '')}" data-sort="${item.sortOrder || 0}">改</button>`
    + `<button class="op op--danger" type="button" data-del-tax="${kind}" data-id="${item.id}">删</button>`
    + '</span>'
    + '</li>'
  )).join('');

  return '<section class="panel tax-panel">'
    + `<div class="panel__head"><h2 class="panel__title">${label}</h2>`
    + `<span class="panel__badge">${list.length}</span></div>`
    + `<ul class="tax-list" id="taxList-${kind}">${rows || '<li class="tax-row muted">暂无</li>'}</ul>`
    + `<form class="inline-form" id="taxForm-${kind}">`
    + '<input type="hidden" id="taxId-' + kind + '" value="">'
    + `<label class="side-field"><span>名称</span><input type="text" id="taxName-${kind}" `
    + 'maxlength="64" required></label>'
    + `<label class="side-field"><span>slug（留空自动）</span><input type="text" `
    + `id="taxSlug-${kind}" maxlength="120"></label>`
    + (kind === 'categories'
      ? `<label class="side-field"><span>描述</span><input type="text" id="taxDesc-${kind}" `
        + 'maxlength="255"></label>'
        + `<label class="side-field"><span>排序</span><input type="number" id="taxSort-${kind}" `
        + 'value="0"></label>'
      : '')
    + '<div class="inline-form__actions">'
    + `<button class="btn-primary" type="submit">保存${label.slice(0, 2)}</button>`
    + `<button class="btn-ghost" type="button" data-reset-tax="${kind}">清空</button>`
    + '</div>'
    + '</form>'
    + '</section>';
}

function taxonomyHtml(data) {
  return '<div class="admin-head">'
    + '<div><div class="en-label">TAXONOMY</div><h1 class="admin-h1">分类与标签</h1></div>'
    + '</div>'
    + '<div class="tax-grid">'
    + taxonomyColumn('categories', '分类', data.categories)
    + taxonomyColumn('tags', '标签', data.tags)
    + '</div>';
}



async function loadLinks() {
  return api.get('/api/admin/links');
}

function linkStatusTag(status) {
  if (status === 'active') return statusTag('published');
  if (status === 'pending') return statusTag('pending');
  if (status === 'rejected') return statusTag('rejected');
  return statusTag('draft');
}

function linksHtml(data) {
  const list = data.list || [];
  const pending = list.filter((item) => item.status === 'pending').length;
  const rows = list.map((item) => {
    const review = item.status === 'pending'
      ? `<button class="op" type="button" data-review-link="${item.id}" data-review-status="active">通过</button>`
        + `<button class="op op--danger" type="button" data-review-link="${item.id}" data-review-status="rejected">拒绝</button>`
      : item.status === 'active'
        ? `<button class="op" type="button" data-review-link="${item.id}" data-review-status="hidden">隐藏</button>`
        : `<button class="op" type="button" data-review-link="${item.id}" data-review-status="active">恢复</button>`;
    return '<tr>'
      + `<td>${escapeHtml(item.name)}</td>`
      + `<td><a class="table-link" href="${escapeHtml(item.url)}" target="_blank" `
      + `rel="noopener noreferrer">${escapeHtml(item.url)}</a></td>`
      + `<td>${item.rssUrl ? `<a class="table-link" href="${escapeHtml(item.rssUrl)}" target="_blank" `
        + `rel="noopener noreferrer">${escapeHtml(item.rssUrl)}</a>` : '—'}</td>`
      + `<td>${linkStatusTag(item.status)}</td>`
      + '<td class="ops">'
      + review
      + `<button class="op" type="button" data-edit-link="${item.id}" data-name="${escapeHtml(item.name)}" `
      + `data-url="${escapeHtml(item.url)}" data-description="${escapeHtml(item.description || '')}" `
      + `data-logo-text="${escapeHtml(item.logoText || '')}" data-logo-url="${escapeHtml(item.logoUrl || '')}" `
      + `data-rss-url="${escapeHtml(item.rssUrl || '')}" `
      + `data-max-posts="${item.maxPosts === undefined ? 5 : item.maxPosts}" `
      + `data-sort="${item.sortOrder || 0}" data-status="${item.status}">改</button>`
      + `<button class="op op--danger" type="button" data-del-link="${item.id}">删</button>`
      + '</td>'
      + '</tr>';
  }).join('');

  return '<div class="admin-head">'
    + '<div><div class="en-label">LINKS</div><h1 class="admin-h1">友链管理</h1></div>'
    + '</div>'
    + `<p class="panel__desc">待审核 ${pending} 条；通过后才会在前台 LINKS 页显示，拒绝与隐藏都不公开。</p>`
    + '<section class="panel">'
    + '<div class="panel__head"><h2 class="panel__title" id="linkFormTitle">新增友链</h2></div>'
    + '<form class="inline-form" id="linkForm">'
    + '<input type="hidden" id="linkId" value="">'
    + '<div class="inline-form__row">'
    + '<label class="side-field"><span>名称</span><input type="text" id="linkName" maxlength="64" required></label>'
    + '<label class="side-field"><span>地址</span><input type="url" id="linkUrl" maxlength="500" '
    + 'placeholder="https://" required></label>'
    + '</div>'
    + '<div class="inline-form__row">'
    + '<label class="side-field"><span>描述</span><input type="text" id="linkDesc" maxlength="255"></label>'
    + '<label class="side-field"><span>字标（最多 2 字）</span><input type="text" id="linkLogoText" '
    + 'maxlength="8"></label>'
    + '</div>'
    + '<div class="inline-form__row">'
    + '<label class="side-field"><span>Logo 地址</span><input type="url" id="linkLogoUrl" maxlength="500" '
    + 'placeholder="https://"></label>'
    + '<label class="side-field"><span>RSS 地址</span><input type="url" id="linkRssUrl" maxlength="500" '
    + 'placeholder="https://"></label>'
    + '</div>'
    + '<div class="inline-form__row">'
    + '<label class="side-field"><span>排序</span><input type="number" id="linkSort" value="0"></label>'
    + '<label class="side-field"><span>朋友圈条数（0–50）</span><input type="number" id="linkMaxPosts" '
    + 'min="0" max="50" step="1" value="5"></label>'
    + '</div>'
    + '<div class="inline-form__row">'
    + '<label class="side-field"><span>状态</span><select id="linkStatus">'
    + '<option value="active">显示</option><option value="pending">待审核</option>'
    + '<option value="hidden">隐藏</option><option value="rejected">拒绝</option></select></label>'
    + '</div>'
    + '<div class="inline-form__actions">'
    + '<button class="btn-primary" type="submit">保存友链</button>'
    + '<button class="btn-ghost" type="button" id="linkReset">清空</button>'
    + '</div>'
    + '</form>'
    + '</section>'
    + '<div class="table-wrap"><table class="admin-table">'
    + '<thead><tr><th>名称</th><th>地址</th><th>RSS</th><th>状态</th><th>操作</th></tr></thead>'
    + `<tbody>${rows || emptyRow(5, '还没有友链')}</tbody>`
    + '</table></div>';
}





async function loadGames() {
  return api.get('/api/admin/games');
}

async function loadFootprints() {
  return api.get('/api/admin/footprints');
}

async function loadAlbums() {
  return api.get('/api/admin/albums');
}

async function loadBooks() {
  return api.get('/api/admin/books');
}

function footprintsHtml(data) {
  const list = (data && data.list) || [];
  const cats = Array.isArray(data && data.categories) ? data.categories : [];
  const rows = list.map((item) => {
    const photos = Array.isArray(item.photos) ? item.photos : [];
    const thumb = photos.length
      ? `<img class="footprint-photo-thumb" src="${escapeHtml(photos[0])}" alt="" loading="lazy">`
      : '—';
    return '<tr>'
      + `<td><b>${escapeHtml(item.placeName)}</b></td>`
      + `<td>${escapeHtml(item.visitMonth || item.visitDate)}</td>`
      + `<td>${escapeHtml(item.city || '—')}</td>`
      + `<td>${escapeHtml(item.category || '—')}</td>`
      + `<td>${thumb}</td>`
      + '<td class="ops">'
      + `<button class="op" type="button" data-edit-footprint="${item.id}">改</button>`
      + `<button class="op op--danger" type="button" data-del-footprint="${item.id}">删</button>`
      + '</td>'
      + '</tr>';
  }).join('');
  const options = ['<option value="">未分类</option>'].concat(cats.map((cat) => (
    `<option value="${escapeHtml(cat)}">${escapeHtml(cat)}</option>`
  ))).join('');

  return '<div class="admin-head">'
    + '<div><div class="en-label">FOOTPRINTS</div><h1 class="admin-h1">足迹管理</h1></div>'
    + '</div>'
    + '<p class="panel__desc">足迹用于地图打点展示。经纬度请填天地图或 WGS84 坐标，不要用高德/腾讯的 GCJ-02 坐标，否则点位会偏移。</p>'
    + '<section class="panel">'
    + '<div class="panel__head"><h2 class="panel__title" id="footprintFormTitle">新增足迹</h2></div>'
    + '<form class="inline-form" id="footprintForm">'
    + '<input type="hidden" id="footprintId" value="">'
    + '<input type="hidden" id="footprintPhotos" value="">'
    + '<div class="inline-form__row">'
    + '<label class="side-field"><span>地点名</span>'
    + '<input type="text" id="footprintPlace" maxlength="200" required placeholder="例：西安城墙"></label>'
    + '<label class="side-field"><span>时间</span>'
    + '<input type="date" id="footprintDate" required></label>'
    + '</div>'
    + '<div class="inline-form__row">'
    + '<label class="side-field"><span>城市</span>'
    + '<input type="text" id="footprintCity" maxlength="100" placeholder="例：西安"></label>'
    + '<label class="side-field"><span>分类</span>'
    + `<select id="footprintCategory">${options}</select></label>`
    + '</div>'
    + '<div class="side-field"><span>照片（最多 12 张）</span><span class="footprint-photo-row">'
    + '<input type="file" id="footprintFile" class="file-hidden" accept=".jpg,.jpeg,.png,.webp,.gif" multiple>'
    + '<button class="btn-ghost" type="button" id="footprintUpload">上传照片</button>'
    + '</span></div>'
    + '<div class="footprint-photo-preview" id="footprintPreview"></div>'
    + '<label class="side-field"><span>去的原因</span>'
    + '<textarea id="footprintReason" rows="3" maxlength="2000" placeholder="当时为什么去这里"></textarea></label>'
    + '<div class="inline-form__row">'
    + '<label class="side-field"><span>纬度（-90~90）</span>'
    + '<input type="number" id="footprintLat" step="0.0000001" min="-90" max="90" required></label>'
    + '<label class="side-field"><span>经度（-180~180）</span>'
    + '<input type="number" id="footprintLng" step="0.0000001" min="-180" max="180" required></label>'
    + '</div>'
    + '<label class="side-field"><span>排序（小在前）</span>'
    + '<input type="number" id="footprintOrder" value="0" min="-9999" max="9999"></label>'
    + '<div class="inline-form__actions">'
    + '<button class="btn-primary" type="submit">保存足迹</button>'
    + '<button class="btn-ghost" type="button" id="footprintReset">清空</button>'
    + '</div>'
    + '</form>'
    + '</section>'
    + '<div class="table-wrap"><table class="admin-table">'
    + '<thead><tr><th>地点名</th><th>时间</th><th>城市</th><th>分类</th><th>照片</th><th>操作</th></tr></thead>'
    + `<tbody>${rows || emptyRow(6, '还没有足迹记录')}</tbody>`
    + '</table></div>';
}

function booksHtml(data) {
  const list = (data && data.list) || [];
  const rows = list.map((item) => {
    const articles = Array.isArray(item.articles) ? item.articles : [];
    const links = articles.map((article) => (
      `<a class="table-link" href="${escapeHtml(article.url)}" target="_blank" rel="noopener noreferrer">`
      + `${escapeHtml(article.title)}</a>`
    )).join('');
    const douban = item.doubanUrl
      ? `<a class="table-link" href="${escapeHtml(item.doubanUrl)}" target="_blank" `
        + 'rel="noopener noreferrer">访问</a>'
      : '—';
    const isFavorite = Boolean(item.isFavorite);
    const favoriteTag = isFavorite ? '<span class="tag tag--ok">本年最爱</span>' : '—';
    const favoriteLabel = isFavorite ? '取消最爱' : '设为最爱';
    return '<tr>'
      + `<td><b>${escapeHtml(item.title)}</b></td>`
      + `<td>${escapeHtml(item.author)}</td>`
      + `<td class="num">${escapeHtml(item.finishDate)}</td>`
      + `<td>${douban}</td>`
      + `<td>${favoriteTag}</td>`
      + `<td class="note-cell">${links}</td>`
      + '<td class="ops">'
      + `<button class="op" type="button" data-fav-book="${escapeHtml(item.id)}" `
      + `data-favorite="${isFavorite ? '1' : '0'}">${favoriteLabel}</button>`
      + `<button class="op" type="button" data-edit-book="${item.id}">改</button>`
      + `<button class="op op--danger" type="button" data-del-book="${item.id}">删</button>`
      + '</td>'
      + '</tr>';
  }).join('');

  return '<div class="admin-head">'
    + '<div><div class="en-label">BOOKS</div><h1 class="admin-h1">书籍管理</h1></div>'
    + '</div>'
    + '<p class="panel__desc">书籍用于前台 SPECIAL · READING，按结束阅读时间分年展示。'
    + '关联文章通过标题搜索选择，可绑定多篇；只有已发布的文章会在前台显示链接。'
    + '每年最多设一本最爱，只能从同一年的书里选；该年只有一本时前台会自动默认它。</p>'
    + '<section class="panel">'
    + '<div class="panel__head"><h2 class="panel__title" id="bookFormTitle">新增书籍</h2></div>'
    + '<form class="inline-form" id="bookForm">'
    + '<input type="hidden" id="bookId" value="">'
    + '<input type="hidden" id="bookArticleIds" value="[]">'
    + '<div class="inline-form__row">'
    + '<label class="side-field"><span>书名</span>'
    + '<input type="text" id="bookTitle" maxlength="200" required placeholder="填写书名"></label>'
    + '<label class="side-field"><span>作者</span>'
    + '<input type="text" id="bookAuthor" maxlength="200" required placeholder="填写作者"></label>'
    + '</div>'
    + '<div class="inline-form__row">'
    + '<label class="side-field"><span>结束阅读时间</span>'
    + '<input type="date" id="bookFinishDate" required></label>'
    + '<label class="side-field"><span>豆瓣链接</span>'
    + '<input type="url" id="bookDoubanUrl" maxlength="500" placeholder="https://book.douban.com/..."></label>'
    + '</div>'
    + '<div class="side-field"><span>关联文章（可选，可多篇）</span>'
    + '<div class="book-article-search">'
    + '<input type="search" id="bookArticleQuery" maxlength="100" placeholder="输入文章标题搜索">'
    + '<button class="btn-ghost" type="button" id="bookArticleSearch">搜索文章</button>'
    + '</div>'
    + '<div class="book-article-results" id="bookArticleResults"></div>'
    + '<div class="book-article-selected" id="bookArticleSelected"></div>'
    + '</div>'
    + '<div class="inline-form__actions">'
    + '<button class="btn-primary" type="submit">保存书籍</button>'
    + '<button class="btn-ghost" type="button" id="bookReset">清空</button>'
    + '</div>'
    + '</form>'
    + '</section>'
    + '<div class="table-wrap" id="booksTableWrap"><table class="admin-table">'
    + '<thead><tr><th>书名</th><th>作者</th><th>结束阅读时间</th><th>豆瓣链接</th>'
    + '<th>最爱</th><th>相关文章</th><th>操作</th></tr></thead>'
    + `<tbody>${rows || emptyRow(7, '还没有书籍记录')}</tbody>`
    + '</table></div>';
}

const ALBUM_DEFAULT_COVER = 'https://cdn.jsdelivr.net/gh/ztgd123/picx-images-hosting@main/default/ztgd-default.6c3f00.webp';

function isHttpUrl(value) {
  return /^https?:\/\//i.test(String(value || '').trim());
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

function albumsHtml(data) {
  const list = (data && data.list) || [];
  const cards = list.map((album) => {
    const items = Array.isArray(album.items) ? album.items : [];
    const coverUrl = isHttpUrl(album.cover) ? String(album.cover).trim() : ALBUM_DEFAULT_COVER;
    const cover = albumImgHtml(coverUrl, 'album-admin-cover');
    const rows = items.map((item) => {
      const url = String(item.imageUrl || '');
      const safe = isHttpUrl(url) ? url.trim() : '';
      const preview = safe ? albumImgHtml(safe, 'album-admin-thumb') : '—';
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
        + `<button class="op op--danger" type="button" data-del-album-item="${escapeHtml(item.id)}" `
        + `data-album-id="${escapeHtml(album.id)}">删除</button>`
        + '</td>'
        + '</tr>';
    }).join('');
    const empty = '<tr><td class="table-empty" colspan="5">还没有图片，点击「新增图片」添加</td></tr>';
    const sortOrder = album.sortOrder === undefined || album.sortOrder === null ? 0 : album.sortOrder;

    return `<section class="panel album-admin-card" data-album-id="${escapeHtml(album.id)}">`
      + '<div class="panel__head album-admin-card__head">'
      + '<div class="album-admin-card__main">'
      + cover
      + '<div class="album-admin-card__info">'
      + `<h2 class="panel__title">${escapeHtml(album.title)}</h2>`
      + `<p class="album-admin-card__desc">${escapeHtml(album.description || '—')}</p>`
      + `<div class="album-admin-card__meta">${items.length} 张照片 · 排序 ${escapeHtml(sortOrder)}</div>`
      + '</div>'
      + '</div>'
      + '<div class="album-admin-card__actions">'
      + `<button class="op" type="button" data-edit-album="${escapeHtml(album.id)}" `
      + `data-title="${escapeHtml(album.title || '')}" `
      + `data-description="${escapeHtml(album.description || '')}" `
      + `data-sort="${escapeHtml(sortOrder)}">改</button>`
      + `<button class="op op--danger" type="button" data-del-album="${escapeHtml(album.id)}">删</button>`
      + `<button class="btn-primary album-admin-add-btn" type="button" `
      + `data-add-album-item="${escapeHtml(album.id)}">新增图片</button>`
      + '</div>'
      + '</div>'
      + '<div class="table-wrap album-admin-table-wrap"><table class="admin-table">'
      + '<thead><tr><th>预览</th><th>图片链接</th><th>描述</th><th>上传日期</th><th>操作</th></tr></thead>'
      + `<tbody>${rows || empty}</tbody>`
      + '</table></div>'
      + `<form class="inline-form album-admin-item-form" data-album-item-form `
      + `data-album-id="${escapeHtml(album.id)}" hidden>`
      + '<div class="inline-form__row">'
      + '<label class="side-field"><span>图片 URL</span>'
      + '<input type="text" inputmode="url" name="imageUrl" placeholder="https://..." '
      + 'maxlength="1000" required></label>'
      + '<label class="side-field"><span>描述（选填）</span>'
      + '<input type="text" name="description" maxlength="500"></label>'
      + '</div>'
      + '<p class="side-hint album-admin-item-hint">上传日期自动记录为添加时间，不可修改</p>'
      + '<div class="inline-form__actions">'
      + '<button class="btn-primary" type="submit">添加图片</button>'
      + '<button class="btn-ghost" type="button" data-cancel-album-item>取消</button>'
      + '</div>'
      + '</form>'
      + '</section>';
  }).join('');

  return '<div class="admin-head">'
    + '<div><div class="en-label">ALBUMS</div><h1 class="admin-h1">相册管理</h1></div>'
    + '</div>'
    + '<p class="panel__desc">封面自动取相册最新一张图片，没有图片时使用默认封面；'
    + '图片直接填链接添加，上传日期自动记录不可修改。</p>'
    + '<section class="panel">'
    + '<div class="panel__head"><h2 class="panel__title" id="albumFormTitle">新增相册</h2></div>'
    + '<form class="inline-form" id="albumForm">'
    + '<input type="hidden" id="albumId" value="">'
    + '<div class="inline-form__row">'
    + '<label class="side-field"><span>相册名称</span>'
    + '<input type="text" id="albumTitle" maxlength="120" required placeholder="填写相册名称"></label>'
    + '<label class="side-field"><span>描述（选填）</span>'
    + '<input type="text" id="albumDesc" maxlength="500"></label>'
    + '<label class="side-field"><span>排序（选填）</span>'
    + '<input type="number" id="albumSort" value="0"></label>'
    + '</div>'
    + '<div class="inline-form__actions">'
    + '<button class="btn-primary" type="submit">保存相册</button>'
    + '<button class="btn-ghost" type="button" id="albumReset">清空</button>'
    + '</div>'
    + '</form>'
    + '</section>'
    + (cards || '<section class="panel"><p class="muted album-admin-empty">还没有相册，在上方「新增相册」创建一个。</p></section>');
}

function gamesHtml(data) {
  const list = (data && data.list) || [];
  const rows = list.map((item) => {
    const platforms = Array.isArray(item.platforms) ? item.platforms : [];
    const badges = platforms.length
      ? platforms.map((p) => `<span class="game-platform">${escapeHtml(p)}</span>`).join('')
      : '—';
    const cover = item.coverUrl
      ? `<img class="game-admin-cover" src="${escapeHtml(item.coverUrl)}" alt="" loading="lazy">`
      : '—';
    const link = item.linkUrl
      ? `<a class="table-link" href="${escapeHtml(item.linkUrl)}" target="_blank" `
        + 'rel="noopener noreferrer">访问</a>'
      : '—';
    return '<tr>'
      + `<td><b>${escapeHtml(item.name)}</b></td>`
      + `<td>${badges}</td>`
      + `<td>${cover}</td>`
      + `<td class="note-cell"><div class="note-text">${escapeHtml(item.review || '—')}</div></td>`
      + `<td>${link}</td>`
      + '<td class="ops">'
      + `<button class="op" type="button" data-edit-game="${item.id}">改</button>`
      + `<button class="op op--danger" type="button" data-del-game="${item.id}">删</button>`
      + '</td>'
      + '</tr>';
  }).join('');
  const boxes = PLATFORMS.map((p) => (
    '<label class="game-platform-option">'
    + `<input type="checkbox" name="gamePlatforms" value="${escapeHtml(p)}">`
    + `<span>${escapeHtml(p)}</span></label>`
  )).join('');

  return '<div class="admin-head">'
    + '<div><div class="en-label">GAMES</div><h1 class="admin-h1">游戏管理</h1></div>'
    + '</div>'
    + '<p class="panel__desc">游戏记录只保存名称、平台、封面、短评和外链；'
    + '封面走现有图片上传，前台以海报瀑布流展示。</p>'
    + '<section class="panel">'
    + '<div class="panel__head"><h2 class="panel__title" id="gameFormTitle">新增游戏</h2></div>'
    + '<form class="inline-form" id="gameForm">'
    + '<input type="hidden" id="gameId" value="">'
    + '<input type="hidden" id="gameCoverUrl" value="">'
    + '<input type="hidden" id="gameCoverWidth" value="0">'
    + '<input type="hidden" id="gameCoverHeight" value="0">'
    + '<div class="inline-form__row">'
    + '<label class="side-field"><span>游戏名称</span>'
    + '<input type="text" id="gameName" maxlength="200" required '
    + 'placeholder="填写游戏名称"></label>'
    + '<label class="side-field"><span>外链</span>'
    + '<input type="url" id="gameLinkUrl" maxlength="500" placeholder="https://"></label>'
    + '</div>'
    + '<div class="side-field"><span>平台（可多选）</span>'
    + `<div class="game-platform-grid">${boxes}</div></div>`
    + '<div class="inline-form__row">'
    + '<label class="side-field"><span>封面</span><span class="game-cover-row">'
    + '<input type="file" id="gameCoverFile" class="file-hidden" '
    + 'accept=".jpg,.jpeg,.png,.webp,.gif">'
    + '<button class="btn-ghost" type="button" id="gameCoverBtn">上传封面</button>'
    + '</span></label>'
    + '<div class="game-cover-preview" id="gameCoverPreview"><span>未上传封面</span></div>'
    + '</div>'
    + '<label class="side-field"><span>短评</span>'
    + '<textarea id="gameReview" rows="3" maxlength="500" '
    + 'placeholder="一两句话，写给这张海报"></textarea></label>'
    + '<div class="inline-form__actions">'
    + '<button class="btn-primary" type="submit">保存游戏</button>'
    + '<button class="btn-ghost" type="button" id="gameReset">清空</button>'
    + '</div>'
    + '</form>'
    + '</section>'
    + '<div class="table-wrap"><table class="admin-table">'
    + '<thead><tr><th>名称</th><th>平台</th><th>封面</th><th>短评</th><th>外链</th>'
    + '<th>操作</th></tr></thead>'
    + `<tbody>${rows || emptyRow(6, '还没有游戏记录')}</tbody>`
    + '</table></div>';
}

const SETTINGS_FIELDS = [
  {
    key: 'siteName', label: '站点名（中文）', type: 'string',
    hint: '中文站点名。页脚标题和 ABOUT 页的名字会显示它，改完前台下一次请求就能看到。',
    example: 'ZTGD 的小窝'
  },
  {
    key: 'siteNameJp', label: '站点名（日文）', type: 'string',
    hint: '日文站点名。顶栏品牌名会显示它，留空时回退到内置文案。',
    example: 'ZTGD の小窝'
  },
  {
    key: 'siteNameSub', label: '副标题', type: 'string',
    hint: '副标题。顶栏品牌名下方的小字和 ABOUT 页名字下方都会显示它，留空时回退到内置文案。',
    example: '錬金術士のノート'
  },
  {
    key: 'avatarUrl', label: '头像地址', type: 'string',
    hint: '头像图片地址。左栏头像和 ABOUT 页头像都会显示它；站内路径以 / 开头，完整 http(s) 地址也可，留空时回退到「錬」字。',
    example: '/uploads/avatar.png'
  },
  {
    key: 'avatarRing', label: '头像外环', type: 'boolean',
    hint: '头像外环开关。左栏头像和 ABOUT 页头像的虚线外环按它显示或隐藏，不勾选即隐藏。',
    example: '1'
  },
  {
    key: 'verticalSlogan', label: '竖排标语', type: 'string',
    hint: '竖排标语。右侧标语栏会显示它，进入 ABOUT 页时右栏标语也跟着换；留空时回退到内置文案。',
    example: '不思議と出逢う、夢を見た。'
  },
  {
    key: 'introZh', label: '中文简介', type: 'text',
    hint: '中文简介。首页介绍和 ABOUT 页都会显示，建议一两句口语化的自我介绍。',
    example: '这里存放一些不成体系的记录：工作、读书、路上，以及偶尔的胡思乱想。'
  },
  {
    key: 'introJp', label: '日文简介', type: 'text',
    hint: '日文简介。只在 ABOUT 页显示，首页不显示；建议一两句，别写太长。',
    example: '不思議と出逢い、夢を見る。紙と墨の小さな工房へようこそ。'
  },
  {
    key: 'since', label: '起始年份', type: 'number',
    hint: '起始年份。只显示在 ABOUT 页的 SINCE 徽章上，填四位数字即可。',
    example: '2021'
  },
  {
    key: 'skills', label: '技能（JSON 数组）', type: 'json',
    hint: '技能标签。ABOUT 页 SKILLS 区会把数组里每个字符串显示成一个标签；必须是字符串数组。',
    example: '["前端开发","纸品收藏","读书","摄影","胡思乱想"]'
  },
  {
    key: 'contacts', label: '联系方式（JSON 数组）', type: 'json',
    hint: '联系方式。ABOUT 页 CONTACT 区显示；必须是含 label / url / text 的对象数组，http(s) 地址新窗口打开，邮箱用 mailto:。',
    example: '[{"label":"GITHUB","url":"https://github.com/","text":"ZTGD"},{"label":"EMAIL","url":"mailto:hello@example.com","text":"hello@example.com"}]'
  },
  {
    key: 'nowReading', label: 'NOW READING（JSON 对象）', type: 'json',
    hint: '侧栏 NOW READING 的在读书目。必须是含 title / author / cover 的对象；当前版本只显示书名和作者，cover 可留空字符串。',
    example: '{"title":"等待新的一本书","author":"——","cover":""}'
  },
  {
    key: 'specialLinks', label: '特别链接（JSON 数组）', type: 'json',
    hint: '全屏菜单 SPECIAL 栏的额外链接。数组元素用 name（或 label）配 url：站内路径以 / 开头走站内跳转，完整网址新窗口打开。',
    example: '[{"name":"前端手记","url":"/category/frontend"},{"label":"我的 GitHub","url":"https://github.com/"}]'
  },
  {
    key: 'notice', label: '公告', type: 'text',
    hint: '站点公告。显示在公告页 /notice（全屏菜单 HOME 栏「站点公告」入口指向它），支持换行；留空时公告页显示占位文案。',
    example: '本周末不更新，周一见。'
  },
  {
    key: 'rssUrl', label: 'RSS 地址', type: 'string',
    hint: 'RSS 地址。左栏 RSS 入口和全屏菜单 ABOUT 栏的 RSS 入口都会用它；站内资源路径以 / 开头，完整 http(s) 外链新窗口打开，非法值回退到 /rss.xml。',
    example: '/rss.xml'
  },
  {
    key: 'githubUrl', label: 'GitHub 地址', type: 'string',
    hint: 'GitHub 地址。左栏 GITHUB 入口会用它；站内路径以 / 开头，完整 http(s) 外链新窗口打开，非法值回退到默认地址。',
    example: 'https://github.com/'
  },
  {
    key: 'tiandituTk', label: '天地图密钥（tk）', type: 'string',
    hint: '足迹页地图密钥。到 https://console.tianditu.gov.cn/ 注册并创建应用获取 tk，粘贴到这里保存即可生效；必须在该应用的域名白名单里填入博客正式域名，否则地图加载会被拒绝。tk 是浏览器端公开密钥，靠域名白名单防盗用，代码里不保存任何可用密钥。留空时足迹页只显示未配置提示。',
    example: ''
  },
  {
    key: 'footprintCategories', label: '足迹分类（JSON 数组）', type: 'json',
    hint: '足迹管理的分类下拉项。必须是字符串数组；清空后表单改为自由输入。',
    example: '["旅行","城市漫步","展览","读书","摄影"]'
  },
  {
    key: 'footerText', label: '页脚文案', type: 'string',
    hint: '页脚版权行后缀。页脚实际显示「© 年份 ZTGD · 这里填的内容」，改完前台下一次请求就能看到。',
    example: '与不可思议相逢，做了一个梦'
  },
  {
    key: 'legacy_redirects', label: '旧链 301 映射（JSON 对象）', type: 'json',
    hint: '旧链 301 映射。键是旧路径、值是目标路径，<slug> 可匹配任意分类别名；服务端有 5 分钟缓存，改完最多等 5 分钟生效。',
    example: '{"/feed/":"/rss.xml","/category/<slug>/feed":"/rss.xml","/shuoshuo":"/notes","/posts":"/articles","/categories":"/articles"}'
  },
  {
    key: 'sinceDate', label: '运行天数起算日期', type: 'string',
    hint: '运行天数起算日期。页脚「本站点已稳定运行 X年 X个月 X天」按它算到当天；请填 YYYY-MM-DD，留空、格式非法或填未来日期时整行不显示。',
    example: '2024-05-07'
  },
  {
    key: 'copyrightLine', label: '页脚版权行', type: 'string',
    hint: '页脚版权行。显示在页脚运行天数下方，按填的文字原样展示；这一行与上方「页脚文案」是两回事，改完前台下一次请求就能看到。',
    example: '© 2009-2019 Aliyun.com 版权所有'
  },
  {
    key: 'policeBeian', label: '公安备案号', type: 'string',
    hint: '公安备案号文字。页脚第三行显示，前面带一枚盾牌图标；只填号码文字，不要带链接地址。留空则这一项不显示。',
    example: '苏公网安备32068202000631号'
  },
  {
    key: 'policeBeianUrl', label: '公安备案查询地址', type: 'string',
    hint: '页脚公安备案号点击后跳转的查询地址。默认指向公安部「全国互联网安全管理服务平台」的公共查询页，这是公安联网备案的官方入口；若你的备案在地方公安页面，请自行改成对应地址。只接受 http(s) 开头的完整网址，非法值会退化为不可点文字。',
    example: 'https://beian.mps.gov.cn/'
  },
  {
    key: 'mengIcp', label: '萌 ICP 号', type: 'string',
    hint: '萌 ICP 号文字。页脚最后一行与 ICP 备案号并排显示，留空则这一项不显示。',
    example: '萌ICP备20251118号'
  },
  {
    key: 'mengIcpUrl', label: '萌 ICP 跳转地址', type: 'string',
    hint: '页脚萌 ICP 号点击后跳转地址。此号非标准备案格式，跳转地址请自行确认；默认填工信部备案系统。只接受 http(s) 开头的完整网址，非法值会退化为不可点文字。',
    example: 'https://beian.miit.gov.cn/'
  },
  {
    key: 'icpBeian', label: 'ICP 备案号', type: 'string',
    hint: 'ICP 备案号文字。页脚最后一行显示，默认与萌 ICP 号并排；留空则这一项不显示。',
    example: '苏ICP备2024141506号-1'
  },
  {
    key: 'icpBeianUrl', label: 'ICP 备案查询地址', type: 'string',
    hint: '页脚 ICP 备案号点击后跳转地址。按规定链接工信部 ICP/IP 地址/域名信息备案管理系统；只接受 http(s) 开头的完整网址，非法值会退化为不可点文字。',
    example: 'https://beian.miit.gov.cn/'
  },
  {
    key: 'music_enabled', label: '音乐播放器开关', type: 'boolean',
    hint: '打开后左栏底部显示音乐播放器；关闭则前台不请求歌单、不显示播放器。歌单来自下面填写的固定歌单。',
    example: '1'
  },
  {
    key: 'music_playlist_id', label: '网易云歌单 ID', type: 'string',
    hint: '歌单 ID 从网易云歌单分享链接里取：形如 https://music.163.com/playlist?id=123456789 中的数字部分；只接受 1–20 位纯数字。会员歌曲请先在上方扫码登录。',
    example: '123456789'
  },
  {
    key: 'music_cache_ttl_hours', label: '歌单缓存时长（小时）', type: 'number',
    hint: '歌单元数据缓存时长，6–24 小时；越界自动钳制。默认 12 小时，到期后返回旧数据并在后台异步刷新。',
    example: '12'
  },
  {
    key: 'music_quality', label: '音质', type: 'string',
    hint: '播放音质：standard / higher / exhigh / lossless 四选一，非法值回退 standard。会员高音质需要扫码登录。',
    example: 'standard'
  },
  
  {
    key: 'smtp_host', label: 'SMTP 主机', type: 'string',
    hint: '发信服务器地址。QQ 邮箱填 smtp.qq.com。四项 SMTP 配置缺任一项，全站邮件会静默跳过，评论照常提交。',
    example: 'smtp.qq.com'
  },
  {
    key: 'smtp_port', label: 'SMTP 端口', type: 'number',
    hint: '发信端口。QQ 邮箱推荐 465（配合下方「SSL 加密」勾选）；587 则取消勾选走 STARTTLS。',
    example: '465'
  },
  {
    key: 'smtp_secure', label: 'SSL 加密（465）', type: 'boolean', defaultOn: true,
    hint: '勾选表示 SMTP over SSL（465 端口）；不勾选表示 STARTTLS（587 端口）。新站点未保存时默认勾选。',
    example: '1'
  },
  {
    key: 'smtp_user', label: 'SMTP 账号', type: 'string',
    hint: '完整邮箱地址，既是登录账号也是默认发件人。QQ 邮箱请填完整地址（含 @qq.com）。',
    example: 'hello@qq.com'
  },
  {
    key: 'smtp_pass', label: 'SMTP 授权码', type: 'string', password: true,
    hint: '邮箱的「授权码」，不是登录密码（QQ 邮箱在设置→账户→POP3/SMTP 服务里生成）。后台始终显示为 ******：不修改就保持原样，留空也不会清空已保存的授权码。',
    example: '16 位授权码'
  },
  {
    key: 'mail_from_name', label: '发件人昵称', type: 'string',
    hint: '邮件里显示的发件人名字，留空时使用固定文案「ztgd的小窝」。注意邮件站点名写死，不跟随上方「站点名（中文）」。',
    example: 'ztgd的小窝'
  },
  {
    key: 'mail_notify_to', label: '博主收件邮箱', type: 'string',
    hint: '新评论汇总的收件邮箱，留空则默认使用 SMTP 账号。只影响每日两次的评论汇总，不影响回复通知。',
    example: 'hello@qq.com'
  },
  {
    key: 'mail_comment_notify_enabled', label: '新评论汇总开关', type: 'boolean', defaultOn: true,
    hint: '开启后每天北京时间 08:00 / 20:00 各发一次待审评论汇总；关闭后不汇总，评论仍正常入库。未保存时默认开启。',
    example: '1'
  },
  {
    key: 'mail_reply_notify_enabled', label: '回复通知开关', type: 'boolean', defaultOn: true,
    hint: '开启后，访客回复他人评论且信息不一致时，立即给被回复者发信；关闭后不发送，回复照常公开。未保存时默认开启。',
    example: '1'
  },
  
  {
    key: 'ai_summary_enabled', label: 'AI 总结开关', type: 'boolean', defaultOn: true,
    hint: '只控制文章标题下方「查看AI总结」按钮是否显示；关闭后前台不显示按钮、接口也拒绝生成，已有缓存不会被删除。未保存时默认开启。',
    example: '1'
  },
  {
    key: 'ai_api_key', label: 'Agnes API Key', type: 'string', password: true,
    hint: '在 Agnes 控制台创建的 API Key，只保存在服务端，后台始终显示为 ******；不修改就保持原样，留空或掩码都不会覆盖已保存的值。',
    example: '服务端专用，不要填到前台'
  },
  {
    key: 'ai_model', label: 'Agnes 文本模型名', type: 'string',
    hint: '填写 Agnes 控制台里的文本模型名（形如 agnes-xxx）。与 API Key 同时填写才会调用上游；留空时点击按钮只显示「尚未配置」提示。',
    example: 'agnes-xxx'
  },
  {
    key: 'ai_summary_max_chars', label: 'AI 总结正文截断长度', type: 'number',
    hint: '送入模型的正文最多保留多少字符，默认 20000，可填 500–60000。为什么要截断：防止超长文章超出模型上下文或产生超额费用；不影响缓存 hash 的计算。',
    example: '20000'
  },
  // 碎碎念改为 memos 的只读镜像：这两项是服务端拉取 memos 的凭据，和 SMTP/AI Key 一样只存服务端。
  {
    key: 'memos_url', label: 'Memos 站点地址', type: 'string',
    hint: '填 Memos 站点根地址（不带 /api，例如 https://memos.example.com）；后台会自己拼 /api。同步时只拉取访客可见（PUBLIC）的碎碎念，私密、需密码、空间内的内容不会同步过来。',
    example: 'https://memos.example.com'
  },
  {
    key: 'memos_token', label: 'Memos 访问令牌', type: 'string', password: true,
    hint: '在 Memos 账号设置里创建的访问令牌，只保存在服务端。后台始终显示掩码 ******，留空或保持掩码都不会覆盖已保存的令牌；鉴权失败时同步会报「请检查令牌」。',
    example: '服务端专用，不要填到前台'
  }
];


function displayValue(row, field) {
  const raw = row ? row.value : '';
  if (field.type === 'json') {
    try {
      return JSON.stringify(typeof raw === 'string' ? JSON.parse(raw) : raw, null, 2);
    } catch (err) {
      return String(raw || '');
    }
  }
  if (field.type === 'boolean') return row && (row.value === '1' || row.value === 'true') ? '1' : '';
  return raw === null || raw === undefined ? '' : String(raw);
}






function exampleHtml(field) {
  const raw = field.example || '';
  let text = raw;
  if (field.type === 'json') {
    try {
      text = JSON.stringify(JSON.parse(raw), null, 2);
    } catch (err) {
      text = raw;
    }
  }
  
  const safe = escapeHtml(text);
  if (field.type === 'json' || field.type === 'text' || raw.length > 40) {
    return '<details class="side-field__example">'
      + '<summary>查看填写示例（可复制）</summary>'
      + `<pre class="side-field__example-code">${safe}</pre>`
      + '</details>';
  }
  return `<span class="side-field__example-inline">示例：<code>${safe}</code></span>`;
}

async function loadSettings() {
  return api.get('/api/admin/config');
}

function settingsHtml(data) {
  const map = {};
  (data.list || []).forEach((row) => { map[row.key] = row; });

  const fields = SETTINGS_FIELDS.map((field) => {
    const value = displayValue(map[field.key], field);
    const id = `cfg-${field.key}`;
    let control;
    if (field.type === 'boolean') {
      
      const checked = value === '1' || (value === '' && field.defaultOn === true);
      
      control = `<span class="side-check"><input type="checkbox" id="${id}" `
        + `${checked ? 'checked' : ''}> 开启</span>`;
    } else if (field.password) {
      
      control = `<input type="password" id="${id}" value="${escapeHtml(value)}" autocomplete="new-password">`;
    } else if (field.type === 'json' || field.type === 'text') {
      control = `<textarea id="${id}" rows="${field.type === 'json' ? 6 : 3}">`
        + `${escapeHtml(value)}</textarea>`;
    } else if (field.type === 'number') {
      control = `<input type="number" id="${id}" value="${escapeHtml(value)}">`;
    } else {
      control = `<input type="text" id="${id}" value="${escapeHtml(value)}">`;
    }
    return '<div class="side-field">'
      + `<label class="side-field__control" for="${id}">`
      + `<span>${escapeHtml(field.label)}<i class="side-key">${escapeHtml(field.key)}</i></span>`
      + control
      + '</label>'
      + `<p class="side-field__hint">${escapeHtml(field.hint)}</p>`
      + exampleHtml(field)
      + '</div>';
  }).join('');

  return '<div class="admin-head">'
    + '<div><div class="en-label">SETTINGS</div><h1 class="admin-h1">站点设置</h1></div>'
    + '<div class="admin-head__actions">'
    + '<button class="btn-primary" type="button" id="settingsSave">保存全部</button>'
    + '</div>'
    + '</div>'
    + '<p class="panel__desc">配置项保存后前台下一次请求即生效（配置读库，不做进程内缓存），'
    + '旧链映射有 5 分钟缓存。'
    + 'JSON 字段必须是合法 JSON，保存前会先校验；灰色示例仅作参考，不会随表单提交。</p>'
    + '<section class="panel music-qr-panel" id="musicQrPanel">'
    + '<div class="panel__head"><h2 class="panel__title">网易云登录</h2></div>'
    + '<div class="music-qr-body"><p class="muted">正在读取登录状态…</p></div>'
    + '</section>'
    + `<form class="settings-grid" id="settingsForm">${fields}</form>`;
}



async function loadMedia() {
  return api.get('/api/admin/media');
}

function mediaHtml(data) {
  const items = (data.list || []).map((item) => (
    '<figure class="media-item">'
    + `<img src="${escapeHtml(item.url)}" alt="${escapeHtml(item.name)}" loading="lazy">`
    + `<figcaption><span class="media-url">${escapeHtml(item.url)}</span>`
    + `<span class="media-size">${Math.round(item.bytes / 1024)} KB</span></figcaption>`
    + '</figure>'
  )).join('');

  return '<div class="admin-head">'
    + '<div><div class="en-label">MEDIA</div><h1 class="admin-h1">媒体与备份</h1></div>'
    + '<div class="admin-head__actions">'
    + '<button class="btn-primary" type="button" id="backupBtn">下载数据备份</button>'
    + '</div>'
    + '</div>'
    + '<section class="panel">'
    + '<div class="panel__head"><h2 class="panel__title">上传图片</h2>'
    + '<span class="panel__badge">jpg / png / webp / gif</span></div>'
    + '<div class="upload-actions">'
    + '<input type="file" id="mediaFile" class="file-hidden" accept=".jpg,.jpeg,.png,.webp,.gif">'
    + '<button class="btn-ghost" type="button" id="mediaBtn">选择图片并上传</button>'
    + '</div>'
    + '<p class="panel__desc">上传会做扩展名 + 文件头双重白名单校验，'
    + '文件名由服务端随机生成，不保留原始文件名。</p>'
    + '</section>'
    + '<section class="panel">'
    + '<div class="panel__head"><h2 class="panel__title">媒体库</h2>'
    + `<span class="panel__badge">${(data.list || []).length} 个文件</span></div>`
    + `<div class="media-grid">${items || '<p class="muted">上传目录还是空的。</p>'}</div>`
    + '</section>'
    + '<section class="panel">'
    + '<div class="panel__head"><h2 class="panel__title">数据备份</h2></div>'
    + '<p class="panel__desc">导出文章、分类、标签、说说、评论、友链与站点配置为 JSON。'
    + '出于安全考虑不包含 admin_user（内含密码哈希）。</p>'
    + '</section>';
}



export default async function createManage(context) {
  const path = String((context && context.path) || '/admin/posts');
  const query = (context && context.query) || {};
  const section = sectionOf(path);

  let data = null;
  let error = '';
  let musicQrBinding = null;

  try {
    if (section === 'posts') data = await loadPosts(query);
    else if (section === 'notes') data = await loadNotes(query);
    else if (section === 'comments') data = await loadComments(query);
    else if (section === 'taxonomy') data = await loadTaxonomy();
    else if (section === 'links') data = await loadLinks();
    else if (section === 'games') data = await loadGames();
    else if (section === 'books') data = await loadBooks();
    else if (section === 'footprints') data = await loadFootprints();
    else if (section === 'albums') data = await loadAlbums();
    else if (section === 'settings') data = await loadSettings();
    else data = await loadMedia();
  } catch (err) {
    error = err.message || '数据加载失败';
  }

  const titles = {
    posts: '文章管理', notes: '说说管理', comments: '评论管理', taxonomy: '分类与标签',
    links: '友链管理', games: '游戏管理', books: '书籍管理', footprints: '足迹管理',
    albums: '相册管理',
    settings: '站点设置', media: '媒体与备份'
  };

  

  async function refresh() {
    go(path + (Object.keys(query).length ? `?${Object.keys(query).map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(query[k])}`).join('&')}` : ''));
  }

  async function withConfirm(message, action) {
    if (!window.confirm(message)) return;
    try {
      await action();
      toast('操作成功');
      refresh();
    } catch (err) {
      toast(err.message || '操作失败', 'error');
    }
  }

  function bindPosts() {
    qsa('[data-del-post]').forEach((button) => {
      button.addEventListener('click', () => {
        const id = button.getAttribute('data-del-post');
        withConfirm('删除后不可恢复，确定删除这篇文章？', () => api.del(`/api/admin/articles/${id}`));
      });
    });
  }

  function bindNotes() {
    const btn = qs('#memosSyncBtn');
    if (!btn) return;
    btn.addEventListener('click', async () => {
      const result = qs('#memosSyncResult');
      const originalText = btn.textContent;
      btn.disabled = true;
      btn.textContent = '同步中…';
      if (result) {
        result.hidden = true;
        result.innerHTML = '';
      }
      try {
        const stats = await api.post('/api/admin/memos/sync');
        // skippedPrivate 是被 PUBLIC 门禁拦下的非公开 memo，醒目展示供管理员核对「没有把私密内容同步过来」。
        const n = stats || {};
        const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
        if (result) {
          result.hidden = false;
          result.innerHTML = '<div class="filters">'
            + `<span class="tag tag--muted">拉取 ${num(n.fetched)}</span>`
            + `<span class="tag tag--ok">新建 ${num(n.created)}</span>`
            + `<span class="tag tag--ok">更新 ${num(n.updated)}</span>`
            + `<span class="tag tag--warn">跳过 ${num(n.skipped)}</span>`
            + `<span class="tag tag--bad">私密未同步 ${num(n.skippedPrivate)}</span>`
            + `<span class="tag tag--warn">失败 ${num(n.failed)}</span>`
            + '</div>';
        }
        // 只刷新本地镜像列表，不调用 refresh()：整页重绘会把刚展示的统计结果清掉。
        try {
          const fresh = await loadNotes({ page: query.page || 1 });
          const tbody = qs('#notesTbody');
          if (tbody) tbody.innerHTML = noteRowsHtml(fresh);
        } catch (listErr) {
          toast(listErr.message || '列表刷新失败', 'error');
        }
        toast('同步完成');
      } catch (err) {
        // 未配置/鉴权失败等由后端抛业务错误，按现有风格 toast + 结果区提示，不静默失败。
        if (result) {
          result.hidden = false;
          result.innerHTML = `<span class="tag tag--bad">同步失败：${escapeHtml(err.message || '请稍后重试')}</span>`;
        }
        toast(err.message || '同步失败', 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = originalText;
      }
    });
  }

  function bindComments() {
    qsa('[data-moderate]').forEach((button) => {
      button.addEventListener('click', async () => {
        const id = button.getAttribute('data-moderate');
        const status = button.getAttribute('data-status');
        try {
          const result = await api.put(`/api/admin/comments/${id}`, { status });
          toast(`已标记为「${status === 'approved' ? '通过' : status === 'spam' ? '垃圾' : '待审核'}」`
            + `，该内容评论数 ${result.commentCount}`);
          refresh();
        } catch (err) {
          toast(err.message || '操作失败', 'error');
        }
      });
    });

    qsa('[data-del-comment]').forEach((button) => {
      button.addEventListener('click', () => {
        const id = button.getAttribute('data-del-comment');
        withConfirm('确定删除这条评论？', () => api.del(`/api/admin/comments/${id}`));
      });
    });
  }

  function resetTaxForm(kind) {
    const form = qs(`#taxForm-${kind}`);
    if (form) form.reset();
    const id = qs(`#taxId-${kind}`);
    if (id) id.value = '';
  }

  function bindTaxonomy() {
    ['categories', 'tags'].forEach((kind) => {
      const form = qs(`#taxForm-${kind}`);
      if (form) {
        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          const id = String((qs(`#taxId-${kind}`) || {}).value || '');
          const payload = {
            name: String((qs(`#taxName-${kind}`) || {}).value || ''),
            slug: String((qs(`#taxSlug-${kind}`) || {}).value || '')
          };
          if (kind === 'categories') {
            payload.description = String((qs('#taxDesc-categories') || {}).value || '');
            payload.sortOrder = Number((qs('#taxSort-categories') || {}).value || 0);
          }
          try {
            if (id) await api.put(`/api/admin/${kind}/${id}`, payload);
            else await api.post(`/api/admin/${kind}`, payload);
            toast('已保存');
            refresh();
          } catch (err) {
            toast(err.message || '保存失败', 'error');
          }
        });
      }

      qsa(`[data-reset-tax="${kind}"]`).forEach((button) => {
        button.addEventListener('click', () => resetTaxForm(kind));
      });

      qsa(`[data-edit-tax="${kind}"]`).forEach((button) => {
        button.addEventListener('click', () => {
          if (qs(`#taxId-${kind}`)) qs(`#taxId-${kind}`).value = button.getAttribute('data-id');
          if (qs(`#taxName-${kind}`)) qs(`#taxName-${kind}`).value = button.getAttribute('data-name');
          if (qs(`#taxSlug-${kind}`)) qs(`#taxSlug-${kind}`).value = button.getAttribute('data-slug');
          if (kind === 'categories') {
            if (qs('#taxDesc-categories')) qs('#taxDesc-categories').value = button.getAttribute('data-description');
            if (qs('#taxSort-categories')) qs('#taxSort-categories').value = button.getAttribute('data-sort');
          }
          const form = qs(`#taxForm-${kind}`);
          if (form) form.scrollIntoView({ block: 'center' });
        });
      });

      qsa(`[data-del-tax="${kind}"]`).forEach((button) => {
        button.addEventListener('click', () => {
          const id = button.getAttribute('data-id');
          const tip = kind === 'categories'
            ? '删除分类会把该分类下文章的分类置空，确定删除？'
            : '删除标签会同时解除它与文章的关联，确定删除？';
          withConfirm(tip, () => api.del(`/api/admin/${kind}/${id}`));
        });
      });
    });
  }

  function resetLinkForm() {
    const form = qs('#linkForm');
    if (form) form.reset();
    if (qs('#linkId')) qs('#linkId').value = '';
    if (qs('#linkFormTitle')) qs('#linkFormTitle').textContent = '新增友链';
  }

  function bindLinks() {
    const form = qs('#linkForm');
    if (form) {
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const payload = {
          name: String((qs('#linkName') || {}).value || ''),
          url: String((qs('#linkUrl') || {}).value || ''),
          description: String((qs('#linkDesc') || {}).value || ''),
          logoText: String((qs('#linkLogoText') || {}).value || ''),
          logoUrl: String((qs('#linkLogoUrl') || {}).value || ''),
          rssUrl: String((qs('#linkRssUrl') || {}).value || ''),
          maxPosts: String((qs('#linkMaxPosts') || {}).value || ''),
          sortOrder: Number((qs('#linkSort') || {}).value || 0),
          status: String((qs('#linkStatus') || {}).value || 'active')
        };
        const id = String((qs('#linkId') || {}).value || '');
        try {
          if (id) await api.put(`/api/admin/links/${id}`, payload);
          else await api.post('/api/admin/links', payload);
          toast('友链已保存');
          refresh();
        } catch (err) {
          toast(err.message || '保存失败', 'error');
        }
      });
    }

    const reset = qs('#linkReset');
    if (reset) reset.addEventListener('click', resetLinkForm);

    qsa('[data-edit-link]').forEach((button) => {
      button.addEventListener('click', () => {
        if (qs('#linkId')) qs('#linkId').value = button.getAttribute('data-edit-link');
        if (qs('#linkName')) qs('#linkName').value = button.getAttribute('data-name');
        if (qs('#linkUrl')) qs('#linkUrl').value = button.getAttribute('data-url');
        if (qs('#linkDesc')) qs('#linkDesc').value = button.getAttribute('data-description');
        if (qs('#linkLogoText')) qs('#linkLogoText').value = button.getAttribute('data-logo-text');
        if (qs('#linkLogoUrl')) qs('#linkLogoUrl').value = button.getAttribute('data-logo-url');
        if (qs('#linkRssUrl')) qs('#linkRssUrl').value = button.getAttribute('data-rss-url');
        if (qs('#linkMaxPosts')) qs('#linkMaxPosts').value = button.getAttribute('data-max-posts') || '5';
        if (qs('#linkSort')) qs('#linkSort').value = button.getAttribute('data-sort');
        if (qs('#linkStatus')) qs('#linkStatus').value = button.getAttribute('data-status');
        if (qs('#linkFormTitle')) qs('#linkFormTitle').textContent = '编辑友链';
        const form = qs('#linkForm');
        if (form) form.scrollIntoView({ block: 'center' });
      });
    });

    qsa('[data-review-link]').forEach((button) => {
      button.addEventListener('click', async () => {
        const id = button.getAttribute('data-review-link');
        const status = button.getAttribute('data-review-status');
        const label = status === 'active' ? '通过' : status === 'rejected' ? '拒绝' : '隐藏';
        try {
          await api.post(`/api/admin/links/${id}/status`, { status });
          toast(`已${label}该友链`);
          refresh();
        } catch (err) {
          toast(err.message || '操作失败', 'error');
        }
      });
    });

    qsa('[data-del-link]').forEach((button) => {
      button.addEventListener('click', () => {
        const id = button.getAttribute('data-del-link');
        withConfirm('确定删除这条友链？', () => api.del(`/api/admin/links/${id}`));
      });
    });
  }

  function readGameCoverSize(file) {
    return new Promise((resolve) => {
      const objectUrl = URL.createObjectURL(file);
      const image = new Image();
      image.onload = () => {
        const width = image.naturalWidth || 0;
        const height = image.naturalHeight || 0;
        URL.revokeObjectURL(objectUrl);
        resolve({ width, height });
      };
      image.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        resolve({ width: 0, height: 0 });
      };
      image.src = objectUrl;
    });
  }

  function setGameCover(url, width, height) {
    if (qs('#gameCoverUrl')) qs('#gameCoverUrl').value = url || '';
    if (qs('#gameCoverWidth')) qs('#gameCoverWidth').value = String(width || 0);
    if (qs('#gameCoverHeight')) qs('#gameCoverHeight').value = String(height || 0);
    const preview = qs('#gameCoverPreview');
    if (preview) {
      preview.innerHTML = url
        ? `<img src="${escapeHtml(url)}" alt="封面预览">`
        : '<span>未上传封面</span>';
    }
  }

  function resetGameForm() {
    const form = qs('#gameForm');
    if (form) form.reset();
    if (qs('#gameId')) qs('#gameId').value = '';
    setGameCover('', 0, 0);
    if (qs('#gameFormTitle')) qs('#gameFormTitle').textContent = '新增游戏';
  }

  function bindGames() {
    const form = qs('#gameForm');
    if (form) {
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const name = String((qs('#gameName') || {}).value || '');
        if (!name.trim()) {
          toast('名称不能为空', 'error');
          return;
        }
        const boxes = qsa('input[name="gamePlatforms"]:checked');
        const payload = {
          name,
          platforms: boxes.map((box) => box.value),
          coverUrl: String((qs('#gameCoverUrl') || {}).value || ''),
          coverWidth: Number((qs('#gameCoverWidth') || {}).value || 0),
          coverHeight: Number((qs('#gameCoverHeight') || {}).value || 0),
          review: String((qs('#gameReview') || {}).value || ''),
          linkUrl: String((qs('#gameLinkUrl') || {}).value || '')
        };
        const id = String((qs('#gameId') || {}).value || '');
        try {
          if (id) await api.put(`/api/admin/games/${id}`, payload);
          else await api.post('/api/admin/games', payload);
          toast('游戏已保存');
          refresh();
        } catch (err) {
          toast(err.message || '保存失败', 'error');
        }
      });
    }

    const coverBtn = qs('#gameCoverBtn');
    const coverInput = qs('#gameCoverFile');
    if (coverBtn && coverInput) {
      coverBtn.addEventListener('click', () => coverInput.click());
      coverInput.addEventListener('change', async () => {
        const file = coverInput.files && coverInput.files[0];
        if (!file) return;
        coverBtn.disabled = true;
        try {
          const size = await readGameCoverSize(file);
          const formData = new FormData();
          formData.append('file', file);
          formData.append('dir', 'games');
          const saved = await api.request('/api/admin/upload/image', { method: 'POST', body: formData });
          setGameCover(saved.url || '', size.width, size.height);
          toast('封面已上传');
        } catch (err) {
          toast(err.message || '上传失败', 'error');
        } finally {
          coverBtn.disabled = false;
          coverInput.value = '';
        }
      });
    }

    const reset = qs('#gameReset');
    if (reset) reset.addEventListener('click', resetGameForm);

    qsa('[data-edit-game]').forEach((button) => {
      button.addEventListener('click', () => {
        const id = button.getAttribute('data-edit-game');
        const found = ((data && data.list) || []).filter((item) => String(item.id) === String(id))[0];
        if (!found) return;
        if (qs('#gameId')) qs('#gameId').value = String(found.id);
        if (qs('#gameName')) qs('#gameName').value = found.name || '';
        const selected = Array.isArray(found.platforms) ? found.platforms : [];
        qsa('input[name="gamePlatforms"]').forEach((box) => {
          box.checked = selected.indexOf(box.value) !== -1;
        });
        setGameCover(found.coverUrl || '', found.coverWidth || 0, found.coverHeight || 0);
        if (qs('#gameReview')) qs('#gameReview').value = found.review || '';
        if (qs('#gameLinkUrl')) qs('#gameLinkUrl').value = found.linkUrl || '';
        if (qs('#gameFormTitle')) qs('#gameFormTitle').textContent = `编辑游戏 #${found.id}`;
        const target = qs('#gameForm');
        if (target) target.scrollIntoView({ block: 'center' });
      });
    });

    qsa('[data-del-game]').forEach((button) => {
      button.addEventListener('click', () => {
        const id = button.getAttribute('data-del-game');
        withConfirm('删除后无法恢复，确认删除？', () => api.del(`/api/admin/games/${id}`));
      });
    });
  }

  function setFootprintPhotos(urls) {
    const hidden = qs('#footprintPhotos');
    const preview = qs('#footprintPreview');
    const photos = Array.isArray(urls) ? urls.filter((url) => typeof url === 'string' && url) : [];
    if (hidden) hidden.value = JSON.stringify(photos);
    if (preview) {
      preview.innerHTML = photos.map((url, index) => (
        `<span class="footprint-photo-item"><img src="${escapeHtml(url)}" alt="">`
        + `<button type="button" data-remove-footprint-photo="${index}">×</button></span>`
      )).join('');
    }
  }

  function bindFootprints() {
    const form = qs('#footprintForm');
    if (form) {
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        let photos = [];
        try {
          photos = JSON.parse(String((qs('#footprintPhotos') || {}).value || '[]'));
        } catch (err) {
          photos = [];
        }
        const payload = {
          placeName: String((qs('#footprintPlace') || {}).value || ''),
          visitDate: String((qs('#footprintDate') || {}).value || ''),
          city: String((qs('#footprintCity') || {}).value || ''),
          category: String((qs('#footprintCategory') || {}).value || ''),
          photos,
          reason: String((qs('#footprintReason') || {}).value || ''),
          latitude: String((qs('#footprintLat') || {}).value || ''),
          longitude: String((qs('#footprintLng') || {}).value || ''),
          sortOrder: Number((qs('#footprintOrder') || {}).value || 0)
        };
        const id = String((qs('#footprintId') || {}).value || '');
        try {
          if (id) await api.put(`/api/admin/footprints/${id}`, payload);
          else await api.post('/api/admin/footprints', payload);
          toast('足迹已保存');
          refresh();
        } catch (err) {
          toast(err.message || '保存失败', 'error');
        }
      });
    }

    const uploadBtn = qs('#footprintUpload');
    const fileInput = qs('#footprintFile');
    if (uploadBtn && fileInput) {
      uploadBtn.addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', async () => {
        const files = Array.from(fileInput.files || []);
        if (!files.length) return;
        let current = [];
        try {
          current = JSON.parse(String((qs('#footprintPhotos') || {}).value || '[]'));
        } catch (err) {
          current = [];
        }
        if (current.length + files.length > 12) {
          toast('照片最多 12 张', 'error');
          fileInput.value = '';
          return;
        }
        uploadBtn.disabled = true;
        try {
          for (const file of files) {
            const formData = new FormData();
            formData.append('file', file);
            formData.append('dir', 'footprints');
            const saved = await api.request('/api/admin/upload/image', { method: 'POST', body: formData });
            if (saved && saved.url) current.push(saved.url);
          }
          setFootprintPhotos(current);
          toast('照片已上传');
        } catch (err) {
          toast(err.message || '上传失败', 'error');
        } finally {
          uploadBtn.disabled = false;
          fileInput.value = '';
        }
      });
    }

    qsa('[data-remove-footprint-photo]').forEach((button) => {
      button.addEventListener('click', () => {
        const index = Number(button.getAttribute('data-remove-footprint-photo'));
        let current = [];
        try {
          current = JSON.parse(String((qs('#footprintPhotos') || {}).value || '[]'));
        } catch (err) {
          current = [];
        }
        current.splice(index, 1);
        setFootprintPhotos(current);
      });
    });

    const reset = qs('#footprintReset');
    if (reset) {
      reset.addEventListener('click', () => {
        if (form) form.reset();
        if (qs('#footprintId')) qs('#footprintId').value = '';
        setFootprintPhotos([]);
        if (qs('#footprintFormTitle')) qs('#footprintFormTitle').textContent = '新增足迹';
      });
    }

    qsa('[data-edit-footprint]').forEach((button) => {
      button.addEventListener('click', () => {
        const id = button.getAttribute('data-edit-footprint');
        const found = ((data && data.list) || []).filter((item) => String(item.id) === String(id))[0];
        if (!found) return;
        if (qs('#footprintId')) qs('#footprintId').value = String(found.id);
        if (qs('#footprintPlace')) qs('#footprintPlace').value = found.placeName || '';
        if (qs('#footprintDate')) qs('#footprintDate').value = found.visitDate || '';
        if (qs('#footprintCity')) qs('#footprintCity').value = found.city || '';
        if (qs('#footprintCategory')) qs('#footprintCategory').value = found.category || '';
        if (qs('#footprintReason')) qs('#footprintReason').value = found.reason || '';
        if (qs('#footprintLat')) qs('#footprintLat').value = String(found.latitude || '');
        if (qs('#footprintLng')) qs('#footprintLng').value = String(found.longitude || '');
        if (qs('#footprintOrder')) qs('#footprintOrder').value = String(found.sortOrder || 0);
        setFootprintPhotos(Array.isArray(found.photos) ? found.photos : []);
        if (qs('#footprintFormTitle')) qs('#footprintFormTitle').textContent = `编辑足迹 #${found.id}`;
        const target = qs('#footprintForm');
        if (target) target.scrollIntoView({ block: 'center' });
      });
    });

    qsa('[data-del-footprint]').forEach((button) => {
      button.addEventListener('click', () => {
        const id = button.getAttribute('data-del-footprint');
        withConfirm('删除后无法恢复，确认删除？', () => api.del(`/api/admin/footprints/${id}`));
      });
    });
  }

  function resetAlbumForm() {
    const form = qs('#albumForm');
    if (form) form.reset();
    if (qs('#albumId')) qs('#albumId').value = '';
    if (qs('#albumSort')) qs('#albumSort').value = '0';
    if (qs('#albumFormTitle')) qs('#albumFormTitle').textContent = '新增相册';
  }

  function bindAlbums() {
    const form = qs('#albumForm');
    if (form) {
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const title = String((qs('#albumTitle') || {}).value || '').trim();
        if (!title) {
          toast('请填写相册名称', 'error');
          return;
        }
        const payload = {
          title,
          description: String((qs('#albumDesc') || {}).value || '').trim(),
          sortOrder: Number((qs('#albumSort') || {}).value || 0)
        };
        const id = String((qs('#albumId') || {}).value || '');
        const submit = form.querySelector('button[type="submit"]');
        if (submit) submit.disabled = true;
        try {
          if (id) await api.put(`/api/admin/albums/${id}`, payload);
          else await api.post('/api/admin/albums', payload);
          toast('相册已保存');
          refresh();
        } catch (err) {
          toast(err.message || '保存失败', 'error');
        } finally {
          if (submit) submit.disabled = false;
        }
      });
    }

    const reset = qs('#albumReset');
    if (reset) reset.addEventListener('click', resetAlbumForm);

    qsa('[data-edit-album]').forEach((button) => {
      button.addEventListener('click', () => {
        const id = button.getAttribute('data-edit-album') || '';
        if (qs('#albumId')) qs('#albumId').value = id;
        if (qs('#albumTitle')) qs('#albumTitle').value = button.getAttribute('data-title') || '';
        if (qs('#albumDesc')) qs('#albumDesc').value = button.getAttribute('data-description') || '';
        if (qs('#albumSort')) qs('#albumSort').value = button.getAttribute('data-sort') || '0';
        if (qs('#albumFormTitle')) qs('#albumFormTitle').textContent = `编辑相册 #${id}`;
        const target = qs('#albumForm');
        if (target && typeof target.scrollIntoView === 'function') {
          target.scrollIntoView({ block: 'center' });
        }
      });
    });

    qsa('[data-del-album]').forEach((button) => {
      button.addEventListener('click', () => {
        const id = button.getAttribute('data-del-album');
        withConfirm('删除相册会同时删除其中的全部图片，确认删除？', () => api.del(`/api/admin/albums/${id}`));
      });
    });

    function closeItemForms(except) {
      qsa('[data-album-item-form]').forEach((itemForm) => {
        if (itemForm === except) return;
        itemForm.hidden = true;
        itemForm.reset();
      });
    }

    qsa('[data-add-album-item]').forEach((button) => {
      button.addEventListener('click', () => {
        const card = button.closest ? button.closest('.album-admin-card') : null;
        const itemForm = card ? card.querySelector('[data-album-item-form]') : null;
        if (!itemForm) return;
        closeItemForms(itemForm);
        itemForm.hidden = false;
        const urlInput = itemForm.querySelector('input[name="imageUrl"]');
        if (urlInput && typeof urlInput.focus === 'function') urlInput.focus();
      });
    });

    qsa('[data-album-item-form]').forEach((itemForm) => {
      const cancel = itemForm.querySelector('[data-cancel-album-item]');
      if (cancel) {
        cancel.addEventListener('click', () => {
          itemForm.hidden = true;
          itemForm.reset();
        });
      }
      itemForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        const urlInput = itemForm.querySelector('input[name="imageUrl"]');
        const descInput = itemForm.querySelector('input[name="description"]');
        const imageUrl = String((urlInput && urlInput.value) || '').trim();
        const description = String((descInput && descInput.value) || '').trim();
        if (!/^https?:\/\//i.test(imageUrl)) {
          toast('图片链接必须是完整的 http:// 或 https:// 地址，不能使用相对路径', 'error');
          return;
        }
        const albumId = itemForm.getAttribute('data-album-id') || '';
        const submit = itemForm.querySelector('button[type="submit"]');
        if (submit) submit.disabled = true;
        try {
          await api.post(`/api/admin/albums/${albumId}/items`, { imageUrl, description });
          toast('图片已添加');
          refresh();
        } catch (err) {
          toast(err.message || '添加失败', 'error');
        } finally {
          if (submit) submit.disabled = false;
        }
      });
    });

    qsa('[data-del-album-item]').forEach((button) => {
      button.addEventListener('click', () => {
        const albumId = button.getAttribute('data-album-id') || '';
        const itemId = button.getAttribute('data-del-album-item') || '';
        withConfirm('删除后无法恢复，确认删除这张图片？', () => (
          api.del(`/api/admin/albums/${albumId}/items/${itemId}`)
        ));
      });
    });
  }

  function bindBooks() {
    const form = qs('#bookForm');
    const input = qs('#bookArticleQuery');
    const searchButton = qs('#bookArticleSearch');
    const resultsHost = qs('#bookArticleResults');
    const selectedHost = qs('#bookArticleSelected');
    let selected = [];
    let lastResults = [];
    let timer = null;

    function paintSelected() {
      if (selectedHost) {
        selectedHost.innerHTML = selected.length
          ? selected.map((article) => (
            `<span class="book-article-chip">${escapeHtml(article.title)}`
            + `<button type="button" data-remove-book-article="${article.id}" aria-label="移除">×</button></span>`
          )).join('')
          : '<span class="book-article-empty">未绑定文章</span>';
      }
      const hidden = qs('#bookArticleIds');
      if (hidden) hidden.value = JSON.stringify(selected.map((article) => Number(article.id)));
    }

    function paintResults(results) {
      lastResults = Array.isArray(results) ? results : [];
      if (!resultsHost) return;
      const available = lastResults.filter((item) => (
        !selected.some((chosen) => Number(chosen.id) === Number(item.id))
      ));
      resultsHost.innerHTML = available.length
        ? available.map((item) => (
          `<button class="book-article-option" type="button" `
          + `data-add-book-article="${item.id}">${escapeHtml(item.title)}</button>`
        )).join('')
        : '<span class="book-article-empty">没有匹配的文章</span>';
    }

    async function searchArticles() {
      const keyword = String((input && input.value) || '').trim();
      if (!keyword) {
        paintResults([]);
        return;
      }
      try {
        const data = await api.get('/api/admin/articles', { keyword, page: 1, pageSize: 20 });
        paintResults((data && data.list) || []);
      } catch (err) {
        toast(err.message || '文章搜索失败', 'error');
      }
    }

    if (input) {
      input.addEventListener('input', () => {
        if (timer) window.clearTimeout(timer);
        timer = window.setTimeout(() => { searchArticles(); }, 220);
      });
      input.addEventListener('keydown', (event) => {
        if (event && event.key === 'Enter') {
          event.preventDefault();
          if (timer) window.clearTimeout(timer);
          searchArticles();
        }
      });
    }
    if (searchButton) {
      searchButton.addEventListener('click', () => {
        if (timer) window.clearTimeout(timer);
        searchArticles();
      });
    }

    if (resultsHost) {
      resultsHost.addEventListener('click', (event) => {
        const target = event && event.target ? event.target : null;
        const button = target && typeof target.closest === 'function'
          ? target.closest('[data-add-book-article]')
          : null;
        if (!button) return;
        const id = Number(button.getAttribute('data-add-book-article'));
        const found = lastResults.filter((item) => Number(item.id) === id)[0];
        if (!found || selected.some((article) => Number(article.id) === id)) return;
        if (selected.length >= 20) {
          toast('最多绑定 20 篇文章', 'error');
          return;
        }
        selected.push({ id, title: String(found.title || '') });
        paintSelected();
        paintResults(lastResults);
        if (input) input.value = '';
      });
    }

    if (selectedHost) {
      selectedHost.addEventListener('click', (event) => {
        const target = event && event.target ? event.target : null;
        const button = target && typeof target.closest === 'function'
          ? target.closest('[data-remove-book-article]')
          : null;
        if (!button) return;
        const id = Number(button.getAttribute('data-remove-book-article'));
        selected = selected.filter((article) => Number(article.id) !== id);
        paintSelected();
        paintResults(lastResults);
      });
    }

    if (form) {
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        let articleIds = [];
        try {
          articleIds = JSON.parse(String((qs('#bookArticleIds') || {}).value || '[]'));
        } catch (err) {
          articleIds = [];
        }
        const payload = {
          title: String((qs('#bookTitle') || {}).value || ''),
          author: String((qs('#bookAuthor') || {}).value || ''),
          finishDate: String((qs('#bookFinishDate') || {}).value || ''),
          doubanUrl: String((qs('#bookDoubanUrl') || {}).value || ''),
          articleIds
        };
        const id = String((qs('#bookId') || {}).value || '');
        try {
          if (id) await api.put(`/api/admin/books/${id}`, payload);
          else await api.post('/api/admin/books', payload);
          toast('书籍已保存');
          refresh();
        } catch (err) {
          toast(err.message || '保存失败', 'error');
        }
      });
    }

    const reset = qs('#bookReset');
    if (reset) {
      reset.addEventListener('click', () => {
        if (form) form.reset();
        if (qs('#bookId')) qs('#bookId').value = '';
        selected = [];
        paintSelected();
        paintResults([]);
        if (input) input.value = '';
        if (qs('#bookFormTitle')) qs('#bookFormTitle').textContent = '新增书籍';
      });
    }

    qsa('[data-edit-book]').forEach((button) => {
      button.addEventListener('click', () => {
        const id = button.getAttribute('data-edit-book');
        const found = ((data && data.list) || []).filter((item) => String(item.id) === String(id))[0];
        if (!found) return;
        if (qs('#bookId')) qs('#bookId').value = String(found.id);
        if (qs('#bookTitle')) qs('#bookTitle').value = found.title || '';
        if (qs('#bookAuthor')) qs('#bookAuthor').value = found.author || '';
        if (qs('#bookFinishDate')) qs('#bookFinishDate').value = found.finishDate || '';
        if (qs('#bookDoubanUrl')) qs('#bookDoubanUrl').value = found.doubanUrl || '';
        selected = Array.isArray(found.articles)
          ? found.articles.map((article) => ({
            id: Number(article.id), title: String(article.title || '')
          }))
          : [];
        paintSelected();
        paintResults([]);
        if (qs('#bookFormTitle')) qs('#bookFormTitle').textContent = `编辑书籍 #${found.id}`;
        const target = qs('#bookForm');
        if (target && typeof target.scrollIntoView === 'function') {
          target.scrollIntoView({ block: 'center' });
        }
      });
    });

    qsa('[data-del-book]').forEach((button) => {
      button.addEventListener('click', () => {
        const id = button.getAttribute('data-del-book');
        withConfirm('删除后无法恢复，确认删除？', () => api.del(`/api/admin/books/${id}`));
      });
    });

    async function toggleFavorite(event) {
      const target = event && event.target ? event.target : null;
      const button = target && typeof target.closest === 'function'
        ? target.closest('[data-fav-book]')
        : (target && typeof target.getAttribute === 'function'
          && target.getAttribute('data-fav-book') ? target : null);
      if (!button || typeof button.getAttribute !== 'function') return;
      if (event && event.__favoriteHandled) return;
      if (event) event.__favoriteHandled = true;
      const id = String(button.getAttribute('data-fav-book') || '');
      if (!id) return;
      const favorite = button.getAttribute('data-favorite') !== '1';
      try {
        await api.put(`/api/admin/books/${id}/favorite`, { favorite });
        toast(favorite ? '已设为本年最爱' : '已取消本年最爱');
        refresh();
      } catch (err) {
        toast(err.message || '操作失败', 'error');
      }
    }

    const tableWrap = qs('#booksTableWrap');
    if (tableWrap) tableWrap.addEventListener('click', toggleFavorite);
    qsa('[data-fav-book]').forEach((button) => {
      button.addEventListener('click', toggleFavorite);
    });

    paintSelected();
  }

  function bindSettings() {
    const button = qs('#settingsSave');
    if (!button) return;
    button.addEventListener('click', async () => {
      const items = {};
      const invalid = [];

      SETTINGS_FIELDS.forEach((field) => {
        const node = qs(`#cfg-${field.key}`);
        if (!node) return;
        if (field.type === 'boolean') {
          items[field.key] = Boolean(node.checked);
          return;
        }
        const raw = String(node.value === undefined ? '' : node.value);
        if (field.type === 'json') {
          
          try {
            items[field.key] = raw.trim() ? JSON.parse(raw) : null;
          } catch (err) {
            invalid.push(field.label);
          }
          return;
        }
        if (field.type === 'number') {
          items[field.key] = Number(raw) || 0;
          return;
        }
        items[field.key] = raw;
      });

      if (invalid.length) {
        toast(`以下字段不是合法 JSON：${invalid.join('、')}`, 'error');
        return;
      }

      button.disabled = true;
      try {
        const result = await api.put('/api/admin/config', { items });
        toast(`已保存 ${result.saved.length} 项配置`);
      } catch (err) {
        toast(err.message || '保存失败', 'error');
      } finally {
        button.disabled = false;
      }
    });
  }

  async function downloadBackup() {
    try {
      const data = await api.get('/api/admin/backup');
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `atblog-backup-${stamp}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      toast('备份文件已开始下载');
    } catch (err) {
      toast(err.message || '备份失败', 'error');
    }
  }

  function bindMedia() {
    const button = qs('#backupBtn');
    if (button) button.addEventListener('click', downloadBackup);

    const uploadBtn = qs('#mediaBtn');
    const uploadInput = qs('#mediaFile');
    if (uploadBtn && uploadInput) {
      uploadBtn.addEventListener('click', () => uploadInput.click());
      uploadInput.addEventListener('change', async () => {
        const file = uploadInput.files && uploadInput.files[0];
        if (!file) return;
        try {
          await api.upload('/api/admin/upload/image', file);
          toast('上传成功');
          refresh();
        } catch (err) {
          toast(err.message || '上传失败', 'error');
        }
      });
    }
  }

  return {
    render() {
      if (error) {
        return `<div class="admin-head"><div><div class="en-label">ADMIN</div>`
          + `<h1 class="admin-h1">${escapeHtml(titles[section])}</h1></div></div>`
          + `<p class="admin-error">${escapeHtml(error)}</p>`;
      }
      if (section === 'posts') return postsHtml(data, query);
      if (section === 'notes') return notesHtml(data);
      if (section === 'comments') return commentsHtml(data, query);
      if (section === 'taxonomy') return taxonomyHtml(data);
      if (section === 'links') return linksHtml(data);
      if (section === 'games') return gamesHtml(data);
      if (section === 'books') return booksHtml(data);
      if (section === 'footprints') return footprintsHtml(data);
      if (section === 'albums') return albumsHtml(data);
      if (section === 'settings') return settingsHtml(data);
      return mediaHtml(data);
    },

    mount() {
      if (error) return;
      if (section === 'posts') bindPosts();
      else if (section === 'notes') bindNotes();
      else if (section === 'comments') bindComments();
      else if (section === 'taxonomy') bindTaxonomy();
      else if (section === 'links') bindLinks();
      else if (section === 'games') bindGames();
      else if (section === 'books') bindBooks();
      else if (section === 'footprints') bindFootprints();
      else if (section === 'albums') bindAlbums();
      else if (section === 'settings') {
        bindSettings();
        import('../../components/admin/musicQr.js')
          .then((mod) => {
            if (!qs('#musicQrPanel')) return;
            musicQrBinding = mod.bindMusicQr(qs('#musicQrPanel'), { toast });
          })
          .catch(() => {
            const body = qs('#musicQrPanel .music-qr-body');
            if (body) body.textContent = '扫码面板加载失败，请刷新重试';
          });
      } else bindMedia();
    },

    destroy() {
      if (musicQrBinding && typeof musicQrBinding.destroy === 'function') musicQrBinding.destroy();
      musicQrBinding = null;
    }
  };
}
