import api from '../../api.js';
import { escapeHtml, qs } from '../../dom.js';
import { createTable, emptyRow, fillForm, tableAction } from './table.js';

function renderRows(list) {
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
  return rows || emptyRow(7, '还没有书籍记录');
}

export default function createBooks({ data, query, toast, refresh, withConfirm }) {
  const list = data.list || [];
  const table = createTable(list, (item) => [
    item.title, item.author, item.finishDate, (item.articles || []).map((a) => a.title)
  ], renderRows, query);
  let cleanup = null;

  function render() {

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
      + table.toolbar()
      + '<div class="table-wrap" id="booksTableWrap"><table class="admin-table">'
      + '<thead><tr><th>书名</th><th>作者</th><th>结束阅读时间</th><th>豆瓣链接</th>'
      + '<th>最爱</th><th>相关文章</th><th>操作</th></tr></thead>'
      + `<tbody id="tableBody">${table.rows()}</tbody>`
      + '</table></div>'
      + table.pager();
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
    let search = null;

    function cancelSearch() {
      clearTimeout(timer);
      if (search) search.abort();
      search = null;
    }
    cleanup = cancelSearch;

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
      const chosenIds = new Set(selected.map((item) => Number(item.id)));
      const available = lastResults.filter((item) => !chosenIds.has(Number(item.id)));
      resultsHost.innerHTML = available.length
        ? available.map((item) => (
          `<button class="book-article-option" type="button" `
          + `data-add-book-article="${item.id}">${escapeHtml(item.title)}</button>`
        )).join('')
        : '<span class="book-article-empty">没有匹配的文章</span>';
    }

    async function searchArticles() {
      cancelSearch();
      const keyword = String((input && input.value) || '').trim();
      if (!keyword) {
        paintResults([]);
        return;
      }
      const task = new AbortController();
      search = task;
      try {
        const data = await api.get('/api/admin/articles', { keyword, page: 1, pageSize: 20 }, task.signal);
        if (task.signal.aborted) return;
        paintResults((data && data.list) || []);
      } catch (err) {
        if (task.signal.aborted) return;
        toast(err.message || '文章搜索失败', 'error');
      }
    }

    if (input) {
      const schedule = (event) => {
        cancelSearch();
        lastResults = [];
        if (resultsHost) resultsHost.textContent = '';
        if (!event.isComposing && input.value.trim()) timer = setTimeout(searchArticles, 220);
      };
      input.addEventListener('input', schedule);
      input.addEventListener('compositionend', schedule);
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !event.isComposing) {
          event.preventDefault();
          searchArticles();
        }
      });
    }
    if (searchButton) searchButton.addEventListener('click', searchArticles);

    if (resultsHost) {
      resultsHost.addEventListener('click', (event) => {
        const target = event && event.target ? event.target : null;
        const button = target && typeof target.closest === 'function'
          ? target.closest('[data-add-book-article]')
          : null;
        if (!button) return;
        const id = Number(button.getAttribute('data-add-book-article'));
        const found = lastResults.find((item) => Number(item.id) === id);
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
        const articleIds = selected.map((article) => Number(article.id));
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
        fillForm({ bookId: '' });
        selected = [];
        cancelSearch();
        paintSelected();
        paintResults([]);
        if (input) input.value = '';
        if (qs('#bookFormTitle')) qs('#bookFormTitle').textContent = '新增书籍';
      });
    }

    tableAction('edit-book', (button) => {
      const id = button.getAttribute('data-edit-book');
      const found = table.find(id);
      if (!found) return;
      if (input) input.value = '';
      fillForm({
        bookId: String(found.id),
        bookTitle: found.title || '',
        bookAuthor: found.author || '',
        bookFinishDate: found.finishDate || '',
        bookDoubanUrl: found.doubanUrl || ''
      });
      selected = Array.isArray(found.articles)
        ? found.articles.map((article) => ({
          id: Number(article.id), title: String(article.title || '')
        }))
        : [];
      cancelSearch();
      paintSelected();
      paintResults([]);
      if (qs('#bookFormTitle')) qs('#bookFormTitle').textContent = `编辑书籍 #${found.id}`;
      const target = qs('#bookForm');
      if (target && typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ block: 'center' });
      }
    });

    tableAction('del-book', (button) => {
      const id = button.getAttribute('data-del-book');
      withConfirm('删除后无法恢复，确认删除？', () => api.del(`/api/admin/books/${id}`));
    });

    tableAction('fav-book', async (button) => {
      const id = String(button.getAttribute('data-fav-book') || '');
      if (!id || button.disabled) return;
      button.disabled = true;
      const favorite = button.getAttribute('data-favorite') !== '1';
      try {
        await api.put(`/api/admin/books/${id}/favorite`, { favorite });
        toast(favorite ? '已设为本年最爱' : '已取消本年最爱');
        refresh();
      } catch (err) {
        button.disabled = false;
        toast(err.message || '操作失败', 'error');
      }
    });

    paintSelected();
  }

  return {
    render,
    params: table.params,
    mount() {
      table.mount();
      bindBooks();
    },
    destroy() {
      if (cleanup) cleanup();
      table.destroy();
    }
  };
}
