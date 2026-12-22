import api from '../../api.js';
import { escapeHtml, qs, qsa } from '../../dom.js';
import { createTable, emptyRow, fillForm, tableAction } from './table.js';
import { PLATFORMS } from '../../gamePlatforms.js';

function renderRows(list) {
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
  return rows || emptyRow(6, '还没有游戏记录');
}

export default function createGames({ data, query, toast, refresh, withConfirm }) {
  const list = data.list || [];
  const table = createTable(list, (item) => [
    item.name, item.platforms, item.review, item.linkUrl
  ], renderRows, query);
  let disposed = false;

  function render() {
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
      + table.toolbar()
      + '<div class="table-wrap"><table class="admin-table">'
      + '<thead><tr><th>名称</th><th>平台</th><th>封面</th><th>短评</th><th>外链</th>'
      + '<th>操作</th></tr></thead>'
      + `<tbody id="tableBody">${table.rows()}</tbody>`
      + '</table></div>'
      + table.pager();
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

  let revision = 0;

  function setGameCover(url, width, height) {
    revision += 1;
    fillForm({
      gameCoverUrl: url || '',
      gameCoverWidth: String(width || 0),
      gameCoverHeight: String(height || 0)
    });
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
    fillForm({ gameId: '' });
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
        const version = revision;
        coverBtn.disabled = true;
        try {
          const size = await readGameCoverSize(file);
          if (disposed || version !== revision) return;
          const formData = new FormData();
          formData.append('file', file);
          formData.append('dir', 'games');
          const saved = await api.request('/api/admin/upload/image', { method: 'POST', body: formData });
          if (disposed || version !== revision) return;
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

    tableAction('edit-game', (button) => {
      const id = button.getAttribute('data-edit-game');
      const found = table.find(id);
      if (!found) return;
      fillForm({
        gameId: String(found.id),
        gameName: found.name || ''
      });
      const selected = Array.isArray(found.platforms) ? found.platforms : [];
      qsa('input[name="gamePlatforms"]').forEach((box) => {
        box.checked = selected.indexOf(box.value) !== -1;
      });
      setGameCover(found.coverUrl || '', found.coverWidth || 0, found.coverHeight || 0);
      fillForm({
        gameReview: found.review || '',
        gameLinkUrl: found.linkUrl || ''
      });
      if (qs('#gameFormTitle')) qs('#gameFormTitle').textContent = `编辑游戏 #${found.id}`;
      const target = qs('#gameForm');
      if (target) target.scrollIntoView({ block: 'center' });
    });

    tableAction('del-game', (button) => {
      const id = button.getAttribute('data-del-game');
      withConfirm('删除后无法恢复，确认删除？', () => api.del(`/api/admin/games/${id}`));
    });
  }

  return {
    render,
    params: table.params,
    mount() {
      table.mount();
      bindGames();
    },
    destroy() {
      disposed = true;
      table.destroy();
    }
  };
}
