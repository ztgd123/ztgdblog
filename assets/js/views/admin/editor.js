/* views/admin/editor.js · 写文章：Markdown 工具栏 + 编辑区 + 服务端预览 + 右侧发布设置 */
import api from '../../api.js';
import {
  escapeHtml, qs, qsa, debounce, beijingInputValue, beijingInputToUtcIso
} from '../../dom.js';

/**
 * 发布时间「按北京时间填写、按 UTC 存储」。
 *
 * 为什么不再让界面直接显示 UTC：博主在 UTC+8，让他自己把 21:00 减成 13:00 填表，
 * 迟早会填错，而且错了看不出来。输入框一律用北京时间，提交前由 beijingInputToUtcIso 显式减 8 小时并补 Z。
 *
 * 为什么存储仍是 UTC：url_key 的年月日取自 UTC（slug.dateParts 用 getUTC*），RSS 的 RFC822、
 * 列表排序也都依赖 UTC。所以 DB 口径不动，只把「给人看 / 给人填」的那一层换成北京时间。
 * 代价是晚 8 点后发布的文章，地址上的日期会比输入框里显示的早一天，这点在提示文案里写清楚。
 */

const TOOLBAR = [
  { kind: 'h2', label: 'H2', title: '二级标题（进目录）' },
  { kind: 'h3', label: 'H3', title: '三级标题（进目录）' },
  { kind: 'bold', label: 'B', title: '加粗' },
  { kind: 'italic', label: 'I', title: '斜体' },
  { kind: 'strike', label: 'S', title: '删除线' },
  { kind: 'quote', label: '❝', title: '引用' },
  { kind: 'code', label: '</>', title: '行内代码' },
  { kind: 'codeblock', label: '{ }', title: '代码块' },
  { kind: 'ul', label: '•—', title: '无序列表' },
  { kind: 'ol', label: '1.', title: '有序列表' },
  { kind: 'link', label: '🔗', title: '链接' },
  { kind: 'image', label: '🖼', title: '图片' },
  { kind: 'hr', label: '—', title: '分割线' }
];

export default async function createEditor(context) {
  const idParam = context && context.params ? context.params.id : '';
  const articleId = Number(idParam) || 0;

  let article = null;
  let categories = [];
  let loadError = '';
  let saving = false;
  let justSaved = false;
  let draftTimer = null;

  // 本地草稿按文章分键：新建用 new，编辑用 id，避免互相覆盖
  const DRAFT_KEY = `atblog:draft:${articleId || 'new'}`;

  try {
    const [loadedArticle, categoryData] = await Promise.all([
      articleId ? api.get(`/api/admin/articles/${articleId}`) : Promise.resolve(null),
      api.get('/api/admin/categories')
    ]);
    article = loadedArticle;
    categories = (categoryData && categoryData.list) || [];
  } catch (err) {
    loadError = err.message || '文章加载失败';
  }

  /* ---------------------------- 本地草稿暂存 ---------------------------- */
  /*
   * 逐篇录入是高频操作，最怕误刷新/误关标签页丢正文。
   * 纯前端 localStorage，不动后端：每 5 秒 + 失焦 + 卸载前各存一次，
   * 进编辑页时若发现与服务器内容不一致的本地草稿，提示「恢复/丢弃」。
   * localStorage 在隐私模式或配额满时会抛异常，全部包 try/catch——
   * 暂存失败绝不能影响正常保存。
   */

  function readDraftRaw() {
    try {
      const raw = window.localStorage.getItem(DRAFT_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed.contentMd !== 'string') return null;
      return parsed;
    } catch (err) {
      return null;
    }
  }

  function clearDraft() {
    try {
      window.localStorage.removeItem(DRAFT_KEY);
    } catch (err) {
      // 忽略：清不掉也只是多一条陈旧草稿，不会影响保存
    }
    updateDraftHint('');
  }

  function updateDraftHint(text) {
    const hint = qs('#edDraftHint');
    if (hint) hint.textContent = text;
  }

  function persistDraft() {
    // 保存中 / 刚保存成功时不要暂存：否则离开页面时又把刚存的内容写成"未保存草稿"
    if (saving || justSaved) return;
    const title = String((qs('#edTitle') || {}).value || '');
    const contentMd = String((qs('#edContent') || {}).value || '');
    if (!title.trim() && !contentMd.trim()) {
      clearDraft();
      return;
    }
    try {
      window.localStorage.setItem(DRAFT_KEY, JSON.stringify({
        title,
        contentMd,
        savedAt: Date.now()
      }));
      const now = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      updateDraftHint(`本地已暂存 ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`);
    } catch (err) {
      updateDraftHint('本地暂存不可用（浏览器限制）');
    }
  }

  /** 与服务器内容一致的草稿视为「上次已保存」，直接清掉，不要打扰用户 */
  function pendingDraft() {
    const draft = readDraftRaw();
    if (!draft) return null;
    const serverTitle = String((article && article.title) || '');
    const serverContent = String((article && article.contentMd) || '');
    if (draft.contentMd === serverContent && String(draft.title || '') === serverTitle) {
      clearDraft();
      return null;
    }
    if (!String(draft.contentMd || '').trim() && !String(draft.title || '').trim()) return null;
    return draft;
  }

  function hideDraftNotice() {
    const notice = qs('#edDraftNotice');
    if (notice) notice.hidden = true;
  }

  function restoreDraft(draft) {
    const titleInput = qs('#edTitle');
    const area = qs('#edContent');
    if (titleInput) titleInput.value = String(draft.title || '');
    if (area) area.value = String(draft.contentMd || '');
    hideDraftNotice();
    runPreview();
    document.dispatchEvent(new CustomEvent('admin:toast', { detail: { message: '已恢复本地草稿' } }));
  }

  /* ---------------------------- Markdown 工具栏 ---------------------------- */

  function insertBlock(prefix, placeholder, suffix) {
    const area = qs('#edContent');
    if (!area) return;
    const start = area.selectionStart;
    const end = area.selectionEnd;
    const selected = area.value.slice(start, end);
    const body = selected || placeholder || '';
    const text = `${prefix}${body}${suffix || ''}`;
    area.value = area.value.slice(0, start) + text + area.value.slice(end);
    area.focus();
    area.selectionStart = start + prefix.length;
    area.selectionEnd = start + prefix.length + body.length;
    schedulePreview();
  }

  function applyTool(kind) {
    const area = qs('#edContent');
    if (!area) return;
    const lineStart = area.value.lastIndexOf('\n', area.selectionStart - 1) + 1;

    switch (kind) {
      case 'h2': return insertBlock('## ', '小标题');
      case 'h3': return insertBlock('### ', '小节标题');
      case 'bold': return insertBlock('**', '加粗文字', '**');
      case 'italic': return insertBlock('*', '斜体文字', '*');
      case 'strike': return insertBlock('~~', '删除线', '~~');
      case 'code': return insertBlock('`', 'code', '`');
      case 'codeblock': return insertBlock('```\n', '// code', '\n```');
      case 'link': return insertBlock('[', '链接文字', '](https://)');
      case 'image': return insertBlock('![', '图片描述', '](/uploads/images/)');
      case 'hr': return insertBlock('\n---\n', '');
      case 'quote':
      case 'ul':
      case 'ol': {
        const marker = kind === 'quote' ? '> ' : (kind === 'ul' ? '- ' : '1. ');
        // 行级标记必须落在行首，否则会变成行内文本
        const selected = area.value.slice(area.selectionStart, area.selectionEnd);
        const body = selected || (kind === 'quote' ? '引用内容' : '列表项');
        const text = `${marker}${body}`;
        area.value = area.value.slice(0, lineStart) + text + area.value.slice(area.selectionEnd);
        area.focus();
        area.selectionStart = lineStart + marker.length;
        area.selectionEnd = lineStart + marker.length + body.length;
        schedulePreview();
        return;
      }
      default:
    }
  }

  /* ---------------------------- 预览（服务端渲染） ---------------------------- */

  async function runPreview() {
    const area = qs('#edContent');
    const box = qs('#edPreview');
    const metaBox = qs('#edMeta');
    if (!area || !box) return;

    try {
      const data = await api.post('/api/admin/preview', { contentMd: area.value });
      // 服务端已过 sanitize-html 白名单，这里的 HTML 是可信的
      box.innerHTML = data.contentHtml || '<p class="muted">左侧输入 Markdown，这里即时预览。</p>';
      if (metaBox) {
        metaBox.textContent = `${data.wordCount} 字 · 约 ${data.readingMinutes} 分钟 · `
          + `目录 ${(data.toc || []).length} 条`;
      }
    } catch (err) {
      box.innerHTML = `<p class="admin-error">${escapeHtml(err.message || '预览失败')}</p>`;
    }
  }

  const schedulePreview = debounce(runPreview, 400);

  /* ---------------------------- 封面上传 ---------------------------- */

  async function uploadCover(file) {
    if (!file) return;
    try {
      const saved = await api.upload('/api/admin/upload/image', file);
      const input = qs('#edCover');
      if (input) input.value = saved.url;
      renderCoverPreview();
      document.dispatchEvent(new CustomEvent('admin:toast', { detail: { message: '封面上传成功' } }));
    } catch (err) {
      document.dispatchEvent(new CustomEvent('admin:toast', {
        detail: { message: err.message || '上传失败', type: 'error' }
      }));
    }
  }

  function renderCoverPreview() {
    const box = qs('#edCoverPreview');
    const input = qs('#edCover');
    if (!box || !input) return;
    const url = input.value.trim();
    box.innerHTML = url
      ? `<img src="${escapeHtml(url)}" alt="封面预览">`
      : '<span class="muted">未设置封面</span>';
  }

  /* ---------------------------- 保存 ---------------------------- */

  async function save(status) {
    if (saving) return;
    const title = String((qs('#edTitle') || {}).value || '').trim();
    if (!title) {
      document.dispatchEvent(new CustomEvent('admin:toast', {
        detail: { message: '请先填写文章标题', type: 'error' }
      }));
      const titleInput = qs('#edTitle');
      if (titleInput) titleInput.focus();
      return;
    }

    const rawDate = String((qs('#edDate') || {}).value || '').trim();
    // 留空交给服务端取当前时间；非空却转不出 UTC，说明时间组件没加载或格式异常，
    // 此时绝不能原样提交（会把北京时间当 UTC），直接拦下让博主刷新
    if (rawDate && !beijingInputToUtcIso(rawDate)) {
      document.dispatchEvent(new CustomEvent('admin:toast', {
        detail: { message: '发布时间无法解析，请刷新页面后重试', type: 'error' }
      }));
      return;
    }

    const payload = {
      title,
      slug: String((qs('#edSlug') || {}).value || '').trim(),
      contentMd: String((qs('#edContent') || {}).value || ''),
      status,
      // 输入框里是北京时间，必须转成带 Z 的 UTC ISO：服务端 parseUtcDateTime 对无时区后缀的串
      // 按 UTC 解释，原样发过去等于把北京时间当 UTC 存，整体错 8 小时
      publishedAt: beijingInputToUtcIso(rawDate),
      categoryId: String((qs('#edCategory') || {}).value || '') || null,
      tags: String((qs('#edTags') || {}).value || ''),
      summary: String((qs('#edSummary') || {}).value || ''),
      coverUrl: String((qs('#edCover') || {}).value || ''),
      allowComment: Boolean((qs('#edAllow') || {}).checked)
    };

    saving = true;
    const buttons = qsa('[data-save]');
    buttons.forEach((button) => { button.disabled = true; });

    try {
      const result = articleId
        ? await api.put(`/api/admin/articles/${articleId}`, payload)
        : await api.post('/api/admin/articles', payload);

      document.dispatchEvent(new CustomEvent('admin:toast', {
        detail: {
          message: `已${status === 'published' ? '发布' : '存为草稿'} · ${result.wordCount} 字 / 约 ${result.readingMinutes} 分钟`
        }
      }));
      // 落库成功即清本地草稿，避免下次进来又提示「恢复未保存内容」
      justSaved = true;
      clearDraft();
      document.dispatchEvent(new CustomEvent('admin:navigate', { detail: { path: '/admin/posts' } }));
    } catch (err) {
      document.dispatchEvent(new CustomEvent('admin:toast', {
        detail: { message: err.message || '保存失败', type: 'error' }
      }));
      saving = false;
      buttons.forEach((button) => { button.disabled = false; });
    }
  }

  /* ---------------------------- 渲染 ---------------------------- */

  function sidePanelHtml() {
    const current = article || {};
    const options = ['<option value="">未分类</option>'].concat(
      categories.map((item) => (
        `<option value="${item.id}"${Number(current.categoryId) === Number(item.id) ? ' selected' : ''}>`
        + `${escapeHtml(item.name)}</option>`
      ))
    ).join('');

    return '<aside class="editor-side">'
      + '<div class="side-block">'
      + '<h3 class="side-title">发布设置</h3>'
      + '<label class="side-field"><span>状态</span>'
      + `<select id="edStatus"><option value="draft"${current.status !== 'published' ? ' selected' : ''}>草稿</option>`
      + `<option value="published"${current.status === 'published' ? ' selected' : ''}>已发布</option></select></label>`
      + '<label class="side-field"><span>发布时间（北京时间）</span>'
      + `<input type="datetime-local" id="edDate" value="${beijingInputValue(current.publishedAt)}"></label>`
      + '<p class="side-hint">按北京时间填写。文章 URL 的年月日仍按 UTC 计算，'
      + '晚 8 点后发布可能比这里显示的日期早一天。</p>'
      + '<label class="side-field"><span>slug（留空取标题）</span>'
      + `<input type="text" id="edSlug" maxlength="200" value="${escapeHtml(current.slug || '')}" `
      + 'placeholder="自动生成，可含中文"></label>'
      + '</div>'
      + '<div class="side-block">'
      + '<h3 class="side-title">分类</h3>'
      + `<select id="edCategory">${options}</select>`
      + '</div>'
      + '<div class="side-block">'
      + '<h3 class="side-title">标签</h3>'
      + `<input type="text" id="edTags" value="${escapeHtml((current.tags || []).join(', '))}" `
      + 'placeholder="用逗号分隔，最多 12 个">'
      + '</div>'
      + '<div class="side-block">'
      + '<h3 class="side-title">封面</h3>'
      + `<input type="text" id="edCover" value="${escapeHtml(current.coverUrl || '')}" `
      + 'placeholder="/uploads/images/xxx.jpg">'
      + '<div class="cover-actions">'
      + '<input type="file" id="edCoverFile" class="file-hidden" accept=".jpg,.jpeg,.png,.webp,.gif">'
      + '<button class="btn-ghost" type="button" id="edCoverBtn">上传封面</button>'
      + '</div>'
      + '<div class="cover-preview" id="edCoverPreview"></div>'
      + '</div>'
      + '<div class="side-block">'
      + '<h3 class="side-title">摘要</h3>'
      + `<textarea id="edSummary" rows="4" maxlength="500" placeholder="留空自动取正文前 120 字">`
      + `${escapeHtml(current.summary || '')}</textarea>`
      + '</div>'
      + '<div class="side-block">'
      + '<label class="side-check"><input type="checkbox" id="edAllow" '
      + `${current.allowComment === false ? '' : 'checked'}> 允许评论</label>`
      + '</div>'
      + '</aside>';
  }

  return {
    render() {
      if (loadError) {
        return '<div class="admin-head"><h1 class="admin-h1">写文章</h1></div>'
          + `<p class="admin-error">${escapeHtml(loadError)}</p>`;
      }

      const current = article || {};
      const tools = TOOLBAR.map((tool) => (
        `<button type="button" class="ed-tool" data-tool="${tool.kind}" title="${tool.title}">`
        + `${escapeHtml(tool.label)}</button>`
      )).join('');

      return '<div class="admin-head">'
        + '<div><div class="en-label">WRITE</div>'
        + `<h1 class="admin-h1">${articleId ? '编辑文章' : '写文章'}</h1></div>`
        + '<div class="admin-head__actions">'
        + '<button class="btn-ghost" type="button" data-save="draft">保存草稿</button>'
        + '<button class="btn-primary" type="button" data-save="published">发布</button>'
        + '</div>'
        + '</div>'
        + '<div class="editor-grid">'
        + '<div class="editor-main">'
        + '<div class="ed-draft" id="edDraftNotice" hidden>'
        + '<span class="ed-draft__text">发现上次未保存的本地草稿</span>'
        + '<button class="btn-ghost" type="button" id="edDraftRestore">恢复</button>'
        + '<button class="btn-ghost" type="button" id="edDraftDiscard">丢弃</button>'
        + '</div>'
        + `<input class="ed-title" id="edTitle" maxlength="200" placeholder="文章标题" `
        + `value="${escapeHtml(current.title || '')}">`
        + `<div class="ed-toolbar" id="edToolbar">${tools}</div>`
        + `<textarea class="ed-input" id="edContent" spellcheck="false" `
        + `placeholder="用 Markdown 书写。## 二级标题与 ### 三级标题会自动进入右侧目录。">`
        + `${escapeHtml(current.contentMd || '')}</textarea>`
        + '<div class="ed-metabar"><span id="edMeta">0 字 · 约 1 分钟</span>'
        + '<span class="ed-metabar__hint"><span id="edDraftHint"></span>'
        + '预览由服务端渲染，与最终落库 HTML 一致</span></div>'
        + '<div class="ed-preview prose" id="edPreview"></div>'
        + '</div>'
        + sidePanelHtml()
        + '</div>';
    },

    mount() {
      const toolbar = qs('#edToolbar');
      if (toolbar) {
        toolbar.addEventListener('click', (event) => {
          const button = event.target.closest('[data-tool]');
          if (button) applyTool(button.getAttribute('data-tool'));
        });
      }

      const area = qs('#edContent');
      if (area) area.addEventListener('input', schedulePreview);

      qsa('[data-save]').forEach((button) => {
        button.addEventListener('click', () => save(button.getAttribute('data-save')));
      });

      const coverBtn = qs('#edCoverBtn');
      const coverFile = qs('#edCoverFile');
      if (coverBtn && coverFile) {
        coverBtn.addEventListener('click', () => coverFile.click());
        coverFile.addEventListener('change', () => {
          const file = coverFile.files && coverFile.files[0];
          if (file) uploadCover(file);
        });
      }
      const coverInput = qs('#edCover');
      if (coverInput) coverInput.addEventListener('change', renderCoverPreview);
      renderCoverPreview();

      // Ctrl/Cmd + S 存草稿：写作时手会自己去按，不做反而别扭
      document.addEventListener('keydown', onKeydown);

      // 本地草稿：进入时先看有没有待恢复的，再开 5 秒定时暂存
      const draft = pendingDraft();
      if (draft) {
        const notice = qs('#edDraftNotice');
        if (notice) notice.hidden = false;
        const restoreBtn = qs('#edDraftRestore');
        if (restoreBtn) restoreBtn.addEventListener('click', () => restoreDraft(draft));
        const discardBtn = qs('#edDraftDiscard');
        if (discardBtn) {
          discardBtn.addEventListener('click', () => {
            clearDraft();
            hideDraftNotice();
          });
        }
      }

      const titleInput = qs('#edTitle');
      if (area) area.addEventListener('blur', persistDraft);
      if (titleInput) titleInput.addEventListener('blur', persistDraft);
      window.addEventListener('beforeunload', persistDraft);
      draftTimer = window.setInterval(persistDraft, 5000);

      runPreview();
    },

    destroy() {
      // 离开编辑页（点菜单/前进后退）时也存一次，把"最后 5 秒"也兜住
      persistDraft();
      document.removeEventListener('keydown', onKeydown);
      window.removeEventListener('beforeunload', persistDraft);
      if (draftTimer) {
        window.clearInterval(draftTimer);
        draftTimer = null;
      }
    }
  };

  function onKeydown(event) {
    if ((event.metaKey || event.ctrlKey) && String(event.key).toLowerCase() === 's') {
      event.preventDefault();
      const status = String((qs('#edStatus') || {}).value || 'draft');
      save(status);
    }
  }
}
