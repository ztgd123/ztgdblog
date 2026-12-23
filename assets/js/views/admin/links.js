import api from '../../api.js';
import { escapeHtml, qs } from '../../dom.js';
import { createTable, emptyRow, fillForm, tableAction } from './table.js';
import { statusTag } from './table.js';

function linkStatusTag(status) {
  if (status === 'active') return statusTag('published');
  if (status === 'pending') return statusTag('pending');
  if (status === 'rejected') return statusTag('rejected');
  return statusTag('draft');
}


function relationLabel(item) {
  return item.relation === 'following' ? '单向关注' : '相互友链';
}

function renderRows(list) {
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
      + `<td>${relationLabel(item)}</td>`
      + `<td>${linkStatusTag(item.status)}</td>`
      + '<td class="ops">'
      + review
      + `<button class="op" type="button" data-edit-link="${item.id}">改</button>`
      + `<button class="op op--danger" type="button" data-del-link="${item.id}">删</button>`
      + '</td>'
      + '</tr>';
  }).join('');
  return rows || emptyRow(6, '还没有链接');
}

export default function createLinks({ data, query, toast, refresh, withConfirm }) {
  const list = data.list || [];
  const table = createTable(list, (item) => [
    item.name, item.url, item.rssUrl, item.description, item.status, relationLabel(item)
  ], renderRows, query);

  function render() {
    const pending = list.filter((item) => item.status === 'pending').length;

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
      + '<label class="side-field"><span>关系</span><select id="linkRelation">'
      + '<option value="mutual">相互友链</option><option value="following">单向关注</option></select></label>'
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
      + table.toolbar()
      + '<div class="table-wrap"><table class="admin-table">'
      + '<thead><tr><th>名称</th><th>地址</th><th>RSS</th><th>关系</th><th>状态</th><th>操作</th></tr></thead>'
      + `<tbody id="tableBody">${table.rows()}</tbody>`
      + '</table></div>'
      + table.pager();
  }

  function resetLinkForm() {
    const form = qs('#linkForm');
    if (form) form.reset();
    fillForm({ linkId: '' });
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
          relation: qs('#linkRelation').value,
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

    tableAction('edit-link', (button) => {
      const item = table.find(button.dataset.editLink);
      if (!item) return;
      fillForm({ linkId: item.id, linkName: item.name, linkUrl: item.url, linkDesc: item.description,
        linkLogoText: item.logoText, linkLogoUrl: item.logoUrl, linkRssUrl: item.rssUrl,
        linkRelation: item.relation || 'mutual',
        linkMaxPosts: item.maxPosts ?? 5, linkSort: item.sortOrder ?? 0, linkStatus: item.status });
      if (qs('#linkFormTitle')) qs('#linkFormTitle').textContent = '编辑友链';
      const form = qs('#linkForm');
      if (form) form.scrollIntoView({ block: 'center' });
    });

    tableAction('review-link', async (button) => {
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

    tableAction('del-link', (button) => {
      const id = button.getAttribute('data-del-link');
      withConfirm('确定删除这条友链？', () => api.del(`/api/admin/links/${id}`));
    });
  }

  return {
    render,
    params: table.params,
    mount() {
      table.mount();
      bindLinks();
    },
    destroy() {
      table.destroy();
    }
  };
}
