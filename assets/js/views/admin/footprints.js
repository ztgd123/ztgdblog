import api from '../../api.js';
import { escapeHtml, qs } from '../../dom.js';
import { createTable, emptyRow, fillForm, tableAction } from './table.js';

function renderRows(list) {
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
  return rows || emptyRow(6, '还没有足迹记录');
}

export default function createFootprints({ data, query, toast, refresh, withConfirm }) {
  const list = data.list || [];
  const table = createTable(list, (item) => [
    item.placeName, item.city, item.category, item.reason, item.visitDate, item.visitMonth
  ], renderRows, query);
  let disposed = false;

  function render() {
    const cats = Array.isArray(data && data.categories) ? data.categories : [];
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
      + table.toolbar()
      + '<div class="table-wrap"><table class="admin-table">'
      + '<thead><tr><th>地点名</th><th>时间</th><th>城市</th><th>分类</th><th>照片</th><th>操作</th></tr></thead>'
      + `<tbody id="tableBody">${table.rows()}</tbody>`
      + '</table></div>'
      + table.pager();
  }

  let photos = [];
  let revision = 0;

  function setFootprintPhotos(urls) {
    revision += 1;
    const hidden = qs('#footprintPhotos');
    const preview = qs('#footprintPreview');
    photos = Array.isArray(urls) ? urls.filter((url) => typeof url === 'string' && url) : [];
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
        const version = revision;
        const current = photos.slice();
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
            if (disposed || version !== revision) return;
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

    qs('#footprintPreview').addEventListener('click', (event) => {
      const button = event.target.closest('[data-remove-footprint-photo]');
      if (!button || uploadBtn?.disabled) return;
      const index = Number(button.dataset.removeFootprintPhoto);
      setFootprintPhotos(photos.filter((url, i) => i !== index));
    });

    const reset = qs('#footprintReset');
    if (reset) {
      reset.addEventListener('click', () => {
        if (form) form.reset();
        fillForm({ footprintId: '' });
        setFootprintPhotos([]);
        if (qs('#footprintFormTitle')) qs('#footprintFormTitle').textContent = '新增足迹';
      });
    }

    tableAction('edit-footprint', (button) => {
      const id = button.getAttribute('data-edit-footprint');
      const found = table.find(id);
      if (!found) return;
      fillForm({
        footprintId: String(found.id),
        footprintPlace: found.placeName || '',
        footprintDate: found.visitDate || '',
        footprintCity: found.city || '',
        footprintCategory: found.category || '',
        footprintReason: found.reason || '',
        footprintLat: String(found.latitude ?? ''),
        footprintLng: String(found.longitude ?? ''),
        footprintOrder: String(found.sortOrder || 0)
      });
      setFootprintPhotos(Array.isArray(found.photos) ? found.photos : []);
      if (qs('#footprintFormTitle')) qs('#footprintFormTitle').textContent = `编辑足迹 #${found.id}`;
      const target = qs('#footprintForm');
      if (target) target.scrollIntoView({ block: 'center' });
    });

    tableAction('del-footprint', (button) => {
      const id = button.getAttribute('data-del-footprint');
      withConfirm('删除后无法恢复，确认删除？', () => api.del(`/api/admin/footprints/${id}`));
    });
  }

  return {
    render,
    params: table.params,
    mount() {
      table.mount();
      bindFootprints();
    },
    destroy() {
      disposed = true;
      table.destroy();
    }
  };
}
