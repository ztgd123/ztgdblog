import api from '../../api.js';
import { escapeHtml, qs } from '../../dom.js';
import { createTable, emptyRow, fillForm, tableAction } from './table.js';

function renderRows(list) {
  const rows = list.map((item) => {
    const articles = Array.isArray(item.articles) ? item.articles : [];
    const cover = item.coverUrl
      ? `<img class="translation-admin-cover" src="${escapeHtml(item.coverUrl)}" alt="" `
        + 'loading="lazy" onerror="this.style.display=\'none\'">'
      : '—';
    return '<tr>'
      + `<td>${cover}</td>`
      + `<td><b>${escapeHtml(item.title)}</b></td>`
      + `<td>${escapeHtml(item.translatedTitle)}</td>`
      + `<td>${escapeHtml(item.author)}</td>`
      + `<td class="num">${articles.length} 章</td>`
      + '<td class="ops">'
      + `<button class="op" type="button" data-edit-translation="${escapeHtml(item.id)}">改</button>`
      + `<button class="op op--danger" type="button" data-del-translation="${escapeHtml(item.id)}">删</button>`
      + '</td>'
      + '</tr>';
  }).join('');
  return rows || emptyRow(6, '还没有翻译书籍');
}

export default function createTranslations({ data, query, toast, refresh, withConfirm }) {
  const list = data.list || [];
  const table = createTable(list, (item) => [
    item.title,
    item.translatedTitle,
    item.author,
    ...(item.articles || []).map((a) => a.title)
  ], renderRows, query);
  let cleanup = null;

  function render() {
    return '<div class="admin-head">'
      + '<div><div class="en-label">TRANSLATIONS</div><h1 class="admin-h1">翻译管理</h1></div>'
      + '</div>'
      + '<p class="panel__desc">书籍用于前台 SPECIAL · 翻译；章节从已有文章中选择并排序，'
      + '前台目录只显示已发布文章。封面填 http(s) 链接或上传后的 /uploads/ 路径。</p>'
      + '<section class="panel">'
      + '<div class="panel__head"><h2 class="panel__title" id="translationFormTitle">新增书籍</h2></div>'
      + '<form class="inline-form" id="translationForm">'
      + '<input type="hidden" id="translationId" value="">'
      + '<div class="inline-form__row">'
      + '<label class="side-field"><span>书名</span>'
      + '<input type="text" id="translationTitle" maxlength="200" required placeholder="填写书名"></label>'
      + '<label class="side-field"><span>翻译后的书名</span>'
      + '<input type="text" id="translationTranslatedTitle" maxlength="200" required '
      + 'placeholder="填写翻译后的书名"></label>'
      + '</div>'
      + '<div class="inline-form__row">'
      + '<label class="side-field"><span>作者</span>'
      + '<input type="text" id="translationAuthor" maxlength="200" required placeholder="填写作者"></label>'
      + '<label class="side-field"><span>封面链接</span>'
      + '<input type="text" id="translationCoverUrl" maxlength="1000" required '
      + 'placeholder="https://... 或 /uploads/..."></label>'
      + '</div>'
      + '<div class="side-field"><span>章节文章（按顺序显示，最多 300 章；只有已发布文章会出现在前台目录）</span>'
      + '<div class="book-article-search">'
      + '<input type="search" id="translationArticleQuery" maxlength="100" placeholder="输入文章标题搜索">'
      + '<button class="btn-ghost" type="button" id="translationArticleSearch">搜索文章</button>'
      + '</div>'
      + '<div class="book-article-results" id="translationArticleResults"></div>'
      + '<div class="translation-chapter-list" id="translationArticleSelected"></div>'
      + '<p class="side-hint">用 ↑ ↓ 调整章节顺序；草稿文章不会出现在前台目录。</p>'
      + '</div>'
      + '<div class="inline-form__actions">'
      + '<button class="btn-primary" type="submit">保存书籍</button>'
      + '<button class="btn-ghost" type="button" id="translationReset">清空</button>'
      + '</div>'
      + '</form>'
      + '</section>'
      + table.toolbar()
      + '<div class="table-wrap"><table class="admin-table">'
      + '<thead><tr><th>封面</th><th>书名</th><th>翻译后的书名</th><th>作者</th>'
      + '<th>章节</th><th>操作</th></tr></thead>'
      + `<tbody id="tableBody">${table.rows()}</tbody>`
      + '</table></div>'
      + table.pager();
  }

  function bindTranslations() {
    const form = qs('#translationForm');
    const input = qs('#translationArticleQuery');
    const searchButton = qs('#translationArticleSearch');
    const resultsHost = qs('#translationArticleResults');
    const selectedHost = qs('#translationArticleSelected');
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
      if (!selectedHost) return;
      selectedHost.innerHTML = selected.length
        ? selected.map((article, index) => (
          `<div class="translation-chapter-item" data-chapter-id="${article.id}">`
          + `<span class="translation-chapter-item__no">${String(index + 1).padStart(2, '0')}</span>`
          + `<span class="translation-chapter-item__title">${escapeHtml(article.title)}`
          + `${article.status && article.status !== 'published' ? '（草稿）' : ''}</span>`
          + '<span class="translation-chapter-item__ops">'
          + '<button type="button" data-move-chapter="up" aria-label="上移">↑</button>'
          + '<button type="button" data-move-chapter="down" aria-label="下移">↓</button>'
          + '<button type="button" data-remove-chapter aria-label="移除">×</button>'
          + '</span>'
          + '</div>'
        )).join('')
        : '<span class="book-article-empty">未选择章节</span>';
    }

    function paintResults(results) {
      lastResults = Array.isArray(results) ? results : [];
      if (!resultsHost) return;
      const chosenIds = new Set(selected.map((item) => Number(item.id)));
      const available = lastResults.filter((item) => !chosenIds.has(Number(item.id)));
      resultsHost.innerHTML = available.length
        ? available.map((item) => (
          `<button class="book-article-option" type="button" `
          + `data-add-translation-article="${item.id}">${escapeHtml(item.title)}`
          + `${item.status && item.status !== 'published' ? '（草稿）' : ''}</button>`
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
          ? target.closest('[data-add-translation-article]')
          : null;
        if (!button) return;
        const id = Number(button.getAttribute('data-add-translation-article'));
        const found = lastResults.find((item) => Number(item.id) === id);
        if (!found || selected.some((article) => Number(article.id) === id)) return;
        if (selected.length >= 300) {
          toast('最多关联 300 章', 'error');
          return;
        }
        selected.push({
          id,
          title: String(found.title || ''),
          status: String(found.status || 'published')
        });
        paintSelected();
        paintResults(lastResults);
        if (input) input.value = '';
      });
    }

    if (selectedHost) {
      selectedHost.addEventListener('click', (event) => {
        const target = event && event.target ? event.target : null;
        const button = target && typeof target.closest === 'function'
          ? target.closest('[data-remove-chapter], [data-move-chapter]')
          : null;
        if (!button) return;
        const row = button.closest('.translation-chapter-item');
        if (!row) return;
        const id = Number(row.getAttribute('data-chapter-id'));
        const index = selected.findIndex((article) => Number(article.id) === id);
        if (index < 0) return;
        if (button.hasAttribute('data-remove-chapter')) {
          selected.splice(index, 1);
          paintSelected();
          paintResults(lastResults);
          return;
        }
        const direction = button.getAttribute('data-move-chapter');
        const swapWith = direction === 'up' ? index - 1 : (direction === 'down' ? index + 1 : -1);
        if (swapWith < 0 || swapWith >= selected.length) return;
        const current = selected[index];
        selected[index] = selected[swapWith];
        selected[swapWith] = current;
        paintSelected();
      });
    }

    if (form) {
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const payload = {
          title: String((qs('#translationTitle') || {}).value || ''),
          translatedTitle: String((qs('#translationTranslatedTitle') || {}).value || ''),
          author: String((qs('#translationAuthor') || {}).value || ''),
          coverUrl: String((qs('#translationCoverUrl') || {}).value || ''),
          articleIds: selected.map((article) => Number(article.id))
        };
        const id = String((qs('#translationId') || {}).value || '');
        try {
          if (id) await api.put(`/api/admin/translations/${id}`, payload);
          else await api.post('/api/admin/translations', payload);
          toast('翻译书籍已保存');
          refresh();
        } catch (err) {
          toast(err.message || '保存失败', 'error');
        }
      });
    }

    const reset = qs('#translationReset');
    if (reset) {
      reset.addEventListener('click', () => {
        if (form) form.reset();
        fillForm({ translationId: '' });
        selected = [];
        cancelSearch();
        paintSelected();
        paintResults([]);
        if (input) input.value = '';
        if (qs('#translationFormTitle')) qs('#translationFormTitle').textContent = '新增书籍';
      });
    }

    tableAction('edit-translation', (button) => {
      const id = button.getAttribute('data-edit-translation');
      const found = table.find(id);
      if (!found) return;
      if (input) input.value = '';
      fillForm({
        translationId: String(found.id),
        translationTitle: found.title || '',
        translationTranslatedTitle: found.translatedTitle || '',
        translationAuthor: found.author || '',
        translationCoverUrl: found.coverUrl || ''
      });
      selected = (found.articles || []).map((article) => ({
        id: Number(article.id),
        title: String(article.title || ''),
        status: article.status || 'published'
      }));
      cancelSearch();
      paintSelected();
      paintResults([]);
      if (qs('#translationFormTitle')) qs('#translationFormTitle').textContent = `编辑书籍 #${found.id}`;
      const target = qs('#translationForm');
      if (target && typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ block: 'center' });
      }
    });

    tableAction('del-translation', (button) => {
      const id = button.getAttribute('data-del-translation');
      withConfirm('删除后无法恢复，确认删除？', () => api.del(`/api/admin/translations/${id}`));
    });

    paintSelected();
  }

  return {
    render,
    params: table.params,
    mount() {
      table.mount();
      bindTranslations();
    },
    destroy() {
      if (cleanup) cleanup();
      table.destroy();
    }
  };
}
