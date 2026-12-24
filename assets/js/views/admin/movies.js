import api from '../../api.js';
import { escapeHtml as esc } from '../../dom.js';
import { movieStyles, credit, cover } from '../movies.js';

const base = '/api/admin/movies';
const fields = [['title', '片名 *', 180], ['year', '年份', 4], ['rating', 'TMDB 评分（0–10）', 4], ['genre', '类型', 200],
  ['director', '导演 / 主创', 500], ['actors', '主演', 1600], ['poster', '海报原址 · https://image.tmdb.org/t/p/…', 512]];
const metadata = ['tmdbType', 'tmdbId', 'summary', ...fields.map(pair => pair[0])];

function button(key, label) {
  return `<button type="button" data-action="${key}">${label}</button>`;
}

export default async function createMoviesAdmin() {
  movieStyles();
  let data = await api.get(base);
  let root;
  let form;
  let editing = '';
  let busy = false;
  let generation = 0;
  const find = selector => root.querySelector(selector);
  const field = key => form.elements.namedItem(key);
  const message = value => { find('[role=status]').textContent = value; };

  function draw(keep = '') {
    field('category').innerHTML = data.categories.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
    if (data.categories.some(c => c.id === keep)) field('category').value = keep;
    find('.film-categories').innerHTML = data.categories.map(c => `<div data-id="${esc(c.id)}"><span>${esc(c.name)}</span>
      ${button('rename', '改名')}${button('remove', '删除')}</div>`).join('');
    records();
  }

  function records() {
    const q = find('#filmQuery').value.trim().toLowerCase();
    const names = new Map(data.categories.map(c => [c.id, c.name]));
    find('.film-records').innerHTML = data.items.map(item => {
      const name = names.get(item.category);
      const source = item.tmdbId ? `${item.tmdbType}:${item.tmdbId}` : '待匹配';
      if (![source, name, item.article?.title, ...Object.values(item)].join(' ').toLowerCase().includes(q)) return '';
      return `<div data-id="${esc(item.id)}"><span><b>${esc(item.title)}</b> · ${esc(name)} ${esc(item.watched)} · ${esc(source)}
        ${item.articleId ? ` · ${esc(item.article?.title || '关联已失效')}` : ''}</span>${button('edit', '编辑')}${button('delete', '删除')}</div>`;
    }).join('') || '<p>暂无匹配记录</p>';
  }

  function articles(rows, id = field('articleId').value) {
    const select = field('articleId');
    const current = select.selectedOptions[0];
    select.replaceChildren(new Option('不关联文章', ''));
    if (id && !rows.some(row => row.id === id)) select.add(current);
    for (const row of rows) select.add(new Option(`${row.title} · #${row.id}`, row.id));
    select.value = id;
  }

  function fill(item) {
    for (const key of metadata) field(key).value = item[key] ?? '';
    find('#filmTitle').value = item.title || '';
    find('#filmInput').value = '';
    find('#filmType').value = item.tmdbType || '';
    find('#filmMatch').textContent = item.tmdbId ? `当前：TMDB ${item.tmdbType}:${item.tmdbId}` : '未匹配 · 可按片名搜索';
    find('#filmResults').replaceChildren();
    find('#filmPreview').innerHTML = item.poster ? cover(item) : '';
  }

  function edit(item = {}) {
    editing = item.id || '';
    form.reset();
    fill(item);
    for (const key of ['watched', 'category']) {
      if (item[key] != null) field(key).value = item[key];
    }
    articles(item.articleId ? [{ id: item.articleId, title: item.article?.title || '已失效，请取消关联' }] : [], item.articleId || '');
    find('h3').textContent = editing ? '编辑观影记录' : '新增观影记录';
  }

  async function match(action, id, version) {
    const results = find('#filmResults');
    try {
      if (action === 'titles') {
        results.replaceChildren();
        message('正在搜索 TMDB…');
        const rows = await api.post(`${base}/search`, { query: find('#filmTitle').value.trim() || field('title').value });
        if (version !== generation) return;
        results.innerHTML = rows.map(row => `<button type="button" data-action="lookup" data-id="${esc(row.tmdbType)}:${esc(row.tmdbId)}">
          ${cover(row)}<span><b>${esc(row.title)}</b>${row.original && row.original !== row.title ? `<br>${esc(row.original)}` : ''}
          <br>${row.tmdbType === 'movie' ? '电影' : '剧集'} · ${esc(row.year || '年份未知')} · #${esc(row.tmdbId)}</span></button>`).join('');
        message(rows.length ? '点选作品获取详情，保存后生效' : '未找到作品，请尝试原名或条目链接');
        return;
      }
      message('正在获取 TMDB 详情…');
      const result = await api.post(`${base}/lookup`, { input: id || find('#filmInput').value, type: find('#filmType').value });
      if (version !== generation) return;
      fill(result);
      message('已替换影视资料，请核对并补齐缺项后保存');
    } catch (err) {
      if (version === generation) message(err.message);
    }
  }

  async function run(action, id) {
    if (busy) return;
    generation++;
    if (action === 'titles' || action === 'lookup') return match(action, id, generation);
    busy = true;
    message('');
    try {
      if (action === 'edit' || action === 'new') {
        edit(data.items.find(item => item.id === id));
        form.scrollIntoView();
        return;
      }
      if (action === 'unlink') {
        fill({ title: field('title').value });
        return;
      }
      const payload = Object.fromEntries(new FormData(form));
      find('fieldset').disabled = true;
      if (action === 'search') {
        const rows = await api.get(`${base}/articles`, { q: find('#filmArticle').value });
        articles(rows);
        message(rows.length ? '请在下拉框选择文章' : '未找到公开文章');
        return;
      }
      const category = ['add', 'rename', 'remove'].includes(action);
      const deleting = ['remove', 'delete'].includes(action);
      const url = `${base}/${category ? 'categories' : 'items'}`;
      const revision = data.revision;
      if (deleting) {
        if (!window.confirm('确定删除？此操作无法恢复。')) return;
        await api.request(`${url}/${id}`, { method: 'DELETE', body: { revision } });
      } else {
        let body = payload;
        if (category) {
          const name = window.prompt('分类名称', data.categories.find(c => c.id === id)?.name || '');
          if (name === null) return;
          body = { name };
        } else id = editing;
        if (id) await api.put(`${url}/${id}`, { ...body, revision });
        else await api.post(url, { ...body, revision });
      }
      data = await api.get(base);
      draw(payload.category);
      if (!category && (!deleting || editing === id)) edit();
      message(deleting ? '已删除' : '已保存');
    } catch (err) {
      message(err.message);
    } finally {
      find('fieldset').disabled = false;
      busy = false;
    }
  }

  return {
    render: () => `<section class="film-admin"><h2>影视库 · 个人观影记录</h2><p role="status"></p>
      <details><summary>管理分类</summary><div class="film-categories"></div>${button('add', '新增分类')}</details>
      <form><fieldset><h3>新增观影记录</h3>
      <input type="hidden" name="tmdbType"><input type="hidden" name="tmdbId">
      <label>中英文片名<input id="filmTitle" type="search" maxlength="180"></label>${button('titles', '搜索 TMDB 电影与剧集')}
      <label>TMDB 条目链接或 ID<input id="filmInput" maxlength="512" placeholder="movie:550 或 tv:1399"></label>
      <label>纯数字 ID 需选类型<select id="filmType"><option value="">链接或带类型 ID</option><option value="movie">电影</option><option value="tv">剧集</option></select></label>
      ${button('lookup', '获取详情')}${button('unlink', '解除匹配并清空资料（保留片名）')}
      <div class="film-results" id="filmResults"></div><div id="filmPreview"></div><p id="filmMatch">未匹配</p>
      <label>分类<select name="category" required></select></label><label>观影日期（可选）<input type="date" name="watched"></label>
      ${fields.map(([key, title, max]) => `<label>${title}<input name="${key}" maxlength="${max}" ${key === 'title' ? 'required' : ''}></label>`).join('')}
      <label>简介<textarea name="summary" rows="4" maxlength="6000"></textarea></label>
      <label>按文章标题查找<input id="filmArticle" maxlength="100"></label>${button('search', '搜索公开文章')}
      <label>关联文章<select name="articleId"><option value="">不关联文章</option></select></label>
      <div><button type="submit">保存记录</button>${button('new', '清空并新增')}</div></fieldset></form>
      <label>检索观影记录<input id="filmQuery" type="search" placeholder="待匹配、片名、分类、主创、日期或 TMDB ID"></label>
      <div class="film-records"></div>${credit}</section>`,
    mount() {
      root = document.querySelector('.film-admin');
      form = find('form');
      draw();
      find('#filmQuery').oninput = records;
      root.addEventListener('error', event => { if (event.target.matches('img')) event.target.remove(); }, true);
      form.oninput = event => {
        generation++;
        message('');
        if (event.target.id === 'filmTitle') find('#filmResults').replaceChildren();
        if (event.target.name === 'poster') find('#filmPreview').innerHTML = cover({ poster: event.target.value.trim() });
      };
      form.onkeydown = event => {
        const action = { filmTitle: 'titles', filmInput: 'lookup', filmArticle: 'search' }[event.target.id];
        if (action && event.key === 'Enter' && !event.isComposing) {
          event.preventDefault();
          run(action);
        }
      };
      form.onsubmit = event => {
        event.preventDefault();
        run('save');
      };
      root.onclick = event => {
        const btn = event.target.closest('[data-action]');
        if (btn) run(btn.dataset.action, btn.closest('[data-id]')?.dataset.id);
      };
    },
    destroy() { generation++; }
  };
}
