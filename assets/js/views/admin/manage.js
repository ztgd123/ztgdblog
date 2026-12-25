
import api from '../../api.js';
import { albumsHtml, bindAlbums } from './albums.js';
import { pageWindow } from '../../pagination.js';
import { emptyRow, statusTag } from './table.js';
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
  if (path.indexOf('/admin/translations') === 0) return 'translations';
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

  const items = pageWindow(data.page, data.pages).map((p) => p === null
    ? '<span class="pg-gap">…</span>'
    : `<a class="pg${p === data.page ? ' is-active' : ''}" href="${prefix}${p}" data-link>${p}</a>`);
  return `<nav class="pager" aria-label="分页">${items.join('')}</nav>`;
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

function notesHtml(data, query) {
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
    + `<div id="notesPager">${pageNav('/admin/notes', query, data)}</div>`;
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
    + '<p class="panel__desc">评论审核开关在「站点设置」：关闭时新评论直接展示；'
    + '打开时前台顶层评论进入待审核，审核通过后才会出现在文章页并计入评论数。</p>'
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



async function loadAlbums() {
  return api.get('/api/admin/albums');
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
    key: 'comment_moderation_enabled', label: '评论审核开关', type: 'boolean',
    hint: '打开后，前台新提交的顶层评论需要后台审核通过才会显示；关闭后新评论直接展示。关闭并保存时，现有待审核评论会自动全部通过。未保存时默认关闭。',
    example: '1'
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

// SPECIAL 栏改为可视化逐项编辑：旧数据里可能用 label 而不是 name，这里统一归一化，
// 避免历史配置在表单里显示为空而被误保存丢失。
function parseSpecialLinks(row) {
  const raw = row ? row.value : '';
  let list = raw;
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw);
    } catch (err) {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  return list.map((item) => ({
    name: String((item && (item.name || item.label)) || '').trim(),
    url: String((item && item.url) || '').trim()
  })).filter((item) => item.name || item.url);
}

function specialRowHtml(item) {
  const data = item || {};
  return '<div class="special-link-row" data-special-row>'
    + `<input type="text" data-special-name maxlength="40" placeholder="名称（如：影音）" value="${escapeHtml(data.name || '')}" aria-label="SPECIAL 名称">`
    + `<input type="text" data-special-url maxlength="500" placeholder="路径或链接（如：/topics/movie）" value="${escapeHtml(data.url || '')}" aria-label="SPECIAL 路径">`
    + '<span class="special-link-ops">'
    + '<button class="op" type="button" data-move-special="up" aria-label="上移">↑</button>'
    + '<button class="op" type="button" data-move-special="down" aria-label="下移">↓</button>'
    + '<button class="op op--danger" type="button" data-remove-special>删除</button>'
    + '</span>'
    + '</div>';
}

function specialFieldHtml(items) {
  const rows = (items || []).map((item) => specialRowHtml(item)).join('');
  return '<div class="side-field special-field">'
    + '<span>SPECIAL 菜单链接<i class="side-key">specialLinks</i></span>'
    + '<p class="side-field__hint">全屏菜单 SPECIAL 栏的入口，按下面从上到下的顺序显示。站内路径以 / 开头走站内跳转，完整 http(s) 网址新窗口打开。修改后点右上角「保存全部」生效。</p>'
    + `<div class="special-link-list" id="specialLinksList">${rows}</div>`
    + '<div><button class="btn-ghost" type="button" id="specialAddRow">+ 添加一项</button></div>'
    + '</div>';
}

async function loadSettings() {
  return api.get('/api/admin/config');
}

function settingsHtml(data) {
  const map = {};
  (data.list || []).forEach((row) => { map[row.key] = row; });
  // SPECIAL 单独做成可视化列表，放在表单最前面方便一眼看到入口顺序。
  const specials = parseSpecialLinks(map.specialLinks);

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
    + '<section class="panel" id="tmdbPanel">'
    + '<div class="panel__head"><h2 class="panel__title">影视库 · TMDB</h2><span id="tmdbStatus" role="status">读取中…</span></div>'
    + '<label class="side-field__control" for="tmdbToken"><span>TMDB API Read Access Token</span>'
    + '<input type="password" id="tmdbToken" autocomplete="new-password" maxlength="4096" spellcheck="false" placeholder="留空保留原令牌"></label>'
    + '<p class="side-field__hint">仅填令牌，不加 Bearer。此项单独保存，不随「保存全部」提交。</p>'
    + '<div class="admin-head__actions"><button type="button" class="btn-primary" id="tmdbSave" disabled>保存或替换令牌</button>'
    + '<button type="button" id="tmdbTest" disabled>测试连接（已保存令牌）</button>'
    + '<button type="button" id="tmdbClear" disabled>清除令牌</button></div></section>'
    + '<section class="panel music-qr-panel" id="musicQrPanel">'
    + '<div class="panel__head"><h2 class="panel__title">网易云登录</h2></div>'
    + '<div class="music-qr-body"><p class="muted">正在读取登录状态…</p></div>'
    + '</section>'
    + `<form class="settings-grid" id="settingsForm">${specialFieldHtml(specials)}${fields}</form>`;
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



const collections = {
  links: () => import('./links.js'),
  books: () => import('./books.js'),
  translations: () => import('./translations.js'),
  games: () => import('./games.js'),
  footprints: () => import('./footprints.js')
};

export default async function createManage(context) {
  const path = String((context && context.path) || '/admin/posts');
  const query = (context && context.query) || {};
  const section = sectionOf(path);

  let data = null;
  let error = '';
  let collection = null;
  let disposed = false;
  let musicQrBinding = null;

  try {
    if (section === 'posts') data = await loadPosts(query);
    else if (section === 'notes') data = await loadNotes(query);
    else if (section === 'comments') data = await loadComments(query);
    else if (section === 'taxonomy') data = await loadTaxonomy();
    else if (collections[section]) {
      const [mod, result] = await Promise.all([collections[section](), api.get(`/api/admin/${section}`)]);
      collection = mod.default({ data: result, query, toast, refresh, withConfirm });
    }
    else if (section === 'albums') data = await loadAlbums();
    else if (section === 'settings') data = await loadSettings();
    else data = await loadMedia();
  } catch (err) {
    error = err.message || '数据加载失败';
  }

  const titles = {
    posts: '文章管理', notes: '说说管理', comments: '评论管理', taxonomy: '分类与标签',
    links: '友链管理', games: '游戏管理', books: '书籍管理', translations: '翻译管理',
    footprints: '足迹管理',
    albums: '相册管理',
    settings: '站点设置', media: '媒体与备份'
  };

  

  function refresh() {
    if (disposed) return;
    const params = new URLSearchParams(collection ? collection.params() : query).toString();
    go(params ? `${path}?${params}` : path);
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
          if (disposed) return;
          const fresh = await loadNotes(query);
          if (disposed) return;
          const pager = qs('#notesPager');
          if (pager) pager.innerHTML = pageNav('/admin/notes', query, fresh);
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

  function bindTmdb() {
    const input = qs('#tmdbToken');
    const save = qs('#tmdbSave');
    const clear = qs('#tmdbClear');
    const status = qs('#tmdbStatus');
    const url = '/api/admin/movies/token';
    const test = qs('#tmdbTest');
    test.addEventListener('click', async () => {
      test.disabled = save.disabled = clear.disabled = input.disabled = true;
      status.textContent = '正在测试已保存的令牌…';
      try {
        await api.post(`${url}/test`, {});
        status.textContent = '服务器连接成功，已保存令牌有效';
      } catch (err) {
        status.textContent = err.message || 'TMDB 连接测试失败';
      } finally {
        test.disabled = save.disabled = clear.disabled = input.disabled = false;
      }
    });
    async function update(body) {
      test.disabled = save.disabled = clear.disabled = input.disabled = true;
      try {
        const result = body ? await api.put(url, body) : await api.get(url);
        status.textContent = result.configured ? '已配置' : '未配置';
        test.disabled = clear.disabled = !result.configured;
        if (body) toast(body.clear ? '已清除 TMDB 令牌' : '已保存 TMDB 令牌');
      } catch (err) {
        status.textContent = '状态未知，请刷新重试';
        toast(err.message || 'TMDB 设置操作失败', 'error');
      } finally {
        save.disabled = input.disabled = false;
      }
    }
    save.addEventListener('click', () => {
      const token = input.value.trim();
      input.value = '';
      if (!token || token === '******') return toast('已保留原设置');
      return update({ token });
    });
    clear.addEventListener('click', () => {
      if (!window.confirm('清除后将无法搜索或获取 TMDB 详情，确定清除？')) return;
      input.value = '';
      return update({ clear: true });
    });
    return update();
  }

  function bindSettings() {
    const button = qs('#settingsSave');
    if (!button) return;
    bindTmdb();

    // SPECIAL 行的增删改排都只在本地 DOM 完成，等「保存全部」再一次性校验提交，
    // 避免每改一行就发一次请求导致顺序/失败状态难以处理。
    const specialList = qs('#specialLinksList');
    const addRow = qs('#specialAddRow');
    if (addRow && specialList) {
      addRow.addEventListener('click', () => {
        specialList.insertAdjacentHTML('beforeend', specialRowHtml({}));
        const rows = qsa('[data-special-row]', specialList);
        const last = rows[rows.length - 1];
        const input = last ? qs('[data-special-name]', last) : null;
        if (input) input.focus();
      });
    }
    if (specialList) {
      specialList.addEventListener('click', (event) => {
        const target = event.target;
        if (!target || !target.closest) return;
        const row = target.closest('[data-special-row]');
        if (!row || !specialList.contains(row)) return;
        if (target.closest('[data-remove-special]')) {
          row.remove();
          return;
        }
        const move = target.closest('[data-move-special]');
        if (!move) return;
        if (move.getAttribute('data-move-special') === 'up') {
          const prev = row.previousElementSibling;
          if (prev) specialList.insertBefore(row, prev);
        } else if (move.getAttribute('data-move-special') === 'down') {
          const next = row.nextElementSibling;
          if (next) specialList.insertBefore(next, row);
        }
      });
    }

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

      const specialLinks = [];
      const specialErrors = [];
      if (specialList) {
        qsa('[data-special-row]', specialList).forEach((row) => {
          const name = String((qs('[data-special-name]', row) || {}).value || '').trim();
          const url = String((qs('[data-special-url]', row) || {}).value || '').trim();
          // 允许保留空行，避免误点「添加一项」后必须填完才能保存其他设置。
          if (!name && !url) return;
          if (!name || !url) {
            specialErrors.push('SPECIAL 菜单的名称和路径都要填写');
            return;
          }
          if (!url.startsWith('/') && !url.startsWith('http://') && !url.startsWith('https://')) {
            specialErrors.push('SPECIAL 路径必须以 / 开头，或填写完整 http(s) 链接');
            return;
          }
          specialLinks.push({ name, url });
        });
      }

      if (invalid.length || specialErrors.length) {
        const messages = [];
        if (invalid.length) messages.push(`以下字段不是合法 JSON：${invalid.join('、')}`);
        if (specialErrors.length) {
          messages.push(Array.from(new Set(specialErrors)).join('；'));
        }
        toast(messages.join('；'), 'error');
        return;
      }

      items.specialLinks = specialLinks;

      button.disabled = true;
      try {
        const result = await api.put('/api/admin/config', { items });
        let message = `已保存 ${result.saved.length} 项配置`;
        if (result.autoApproved > 0) {
          message += `，已自动通过 ${result.autoApproved} 条待审核评论`;
        }
        toast(message);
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
      if (section === 'notes') return notesHtml(data, query);
      if (section === 'comments') return commentsHtml(data, query);
      if (section === 'taxonomy') return taxonomyHtml(data);
      if (collection) return collection.render();
      if (section === 'albums') return albumsHtml();
      if (section === 'settings') return settingsHtml(data);
      return mediaHtml(data);
    },

    mount() {
      if (error) return;
      if (section === 'posts') bindPosts();
      else if (section === 'notes') bindNotes();
      else if (section === 'comments') bindComments();
      else if (section === 'taxonomy') bindTaxonomy();
      else if (collection) collection.mount();
      else if (section === 'albums') bindAlbums(data, toast, loadAlbums);
      else if (section === 'settings') {
        bindSettings();
        import('../../components/admin/musicQr.js')
          .then((mod) => {
            if (disposed || !qs('#musicQrPanel')) return;
            musicQrBinding = mod.bindMusicQr(qs('#musicQrPanel'), { toast });
          })
          .catch(() => {
            if (disposed) return;
            const body = qs('#musicQrPanel .music-qr-body');
            if (body) body.textContent = '扫码面板加载失败，请刷新重试';
          });
      } else bindMedia();
    },

    destroy() {
      disposed = true;
      if (collection) collection.destroy();
      if (musicQrBinding && typeof musicQrBinding.destroy === 'function') musicQrBinding.destroy();
      musicQrBinding = null;
    }
  };
}
