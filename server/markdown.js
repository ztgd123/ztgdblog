'use strict';

const markedModule = require('marked');
const sanitizeHtml = require('sanitize-html');

/**
 * Markdown 渲染工具。
 * 在 marked 的 heading 钩子里一次性产出 {contentHtml, tocJson}，避免先渲染再二次解析正文。
 * 所有出站 HTML（正文、评论、导入内容）必须经过 sanitize，白名单之外一律丢弃。
 */

// marked 4.x 用 CJS 入口 require('marked') 时把实例挂在 .marked 上，同时导出 Renderer 构造器
const marked = markedModule.marked || markedModule;
const RendererCtor = markedModule.Renderer || (marked.marked && marked.marked.Renderer);

marked.setOptions({
  gfm: true,
  // 后台编辑器是纯 textarea，用户按回车只产生单个 \n。marked 默认（breaks:false）会把单换行折叠成空格，
  // 前台正文因此丢换行、文字挤成一团；开启后单换行渲染为 <br>，代码块内换行不受影响。
  breaks: true,
  pedantic: false,
  // 关键：关掉 marked 自带的 id 生成，否则会和我们的 data-toc-id 重复/冲突
  headerIds: false,
  mangle: false,
  sanitize: false
});

/** 去掉 HTML 标签并反转义常见实体，得到 TOC 显示用的纯文本 */
function stripTags(html) {
  return String(html || '')
    // breaks:true 下单换行渲染成 <br />，直接删标签会丢掉断点，跨行英文粘成 HelloWorld。
    // 先把 br 换成空格，末尾的 \s+ 合并会吃掉多余空格，不会引入连续空格。
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/** 生成 TOC id：保留中英文与数字，空格转连字符；中文原样保留便于阅读 */
function slugifyHeading(text) {
  return String(text || '')
    .replace(/\s+/g, '-')
    // \p{L}\p{N} 覆盖汉字/假名/拉丁字母，不需要为每种语言单独写正则
    .replace(/[^\p{L}\p{N}\-_]/gu, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
}

function escapeAttr(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** sanitize-html 白名单：禁 script/iframe/style/form，禁 on* 事件，URL 仅 http/https/mailto */
const SANITIZE_OPTIONS = {
  allowedTags: [
    'p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'strong', 'b', 'em', 'i', 'u', 's', 'del', 'strike', 'sup', 'sub',
    'blockquote', 'pre', 'code', 'ul', 'ol', 'li', 'dl', 'dt', 'dd',
    'a', 'img', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
    'div', 'span', 'details', 'summary', 'figure', 'figcaption'
  ],
  allowedAttributes: {
    a: ['href', 'title', 'target', 'rel'],
    img: ['src', 'alt', 'title', 'loading', 'width', 'height'],
    // id / data-toc-id 是 TOC 锚点契约，必须放行
    '*': ['id', 'class', 'data-toc-id', 'data-motion', 'data-motion-group']
  },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesAppliedToAttributes: ['href', 'src', 'cite'],
  // 禁止协议相对 URL（//evil.com），防止绕过 scheme 白名单
  allowProtocolRelative: false,
  disallowedTagsMode: 'discard',
  transformTags: {
    a: (tagName, attribs) => {
      const next = Object.assign({}, attribs);
      // 外链统一 noopener：既防 window.opener 攻击，也避免爬虫权重外流
      if (/^https?:\/\//i.test(String(next.href || ''))) {
        next.target = '_blank';
        next.rel = 'noopener noreferrer nofollow';
      }
      return { tagName, attribs: next };
    }
  }
};

function sanitize(html) {
  return sanitizeHtml(String(html || ''), SANITIZE_OPTIONS);
}

/** 标题锚点 id 分配：重名自动追加 -2/-3，保证页内锚点唯一 */
function createIdAllocator() {
  const used = Object.create(null);
  return function allocate(base, fallbackPrefix) {
    const root = base || `${fallbackPrefix}-1`;
    let id = root;
    let n = 2;
    while (used[id]) {
      id = `${root}-${n}`;
      n += 1;
    }
    used[id] = true;
    return id;
  };
}

/**
 * Markdown -> HTML + TOC。
 * @returns {{contentHtml:string, tocJson:Array<{id:string,text:string,level:number}>, html:string, toc:Array}}
 */
function render(md) {
  const toc = [];
  const allocate = createIdAllocator();
  const renderer = new RendererCtor();

  renderer.heading = function heading(text, level, raw) {
    const numericLevel = Number(level);
    // TOC 契约只收 h2/h3；正文里偶尔出现的 h1 只输出普通标题，不进目录
    if (numericLevel !== 2 && numericLevel !== 3) {
      return `<h${level}>${text}</h${level}>\n`;
    }
    const plain = stripTags(raw || text);
    const id = allocate(slugifyHeading(plain), 'section');
    toc.push({ id, text: plain, level: numericLevel });
    // data-toc-id 与 id 同值，前端 TocController 用属性选择器定位，避免误伤正文里的普通 id
    return `<h${level} id="${escapeAttr(id)}" data-toc-id="${escapeAttr(id)}">${text}</h${level}>\n`;
  };

  const rawHtml = marked.parse(String(md || ''), { renderer });
  const contentHtml = sanitize(rawHtml);
  return { contentHtml, tocJson: toc, html: contentHtml, toc };
}

module.exports = { render, sanitize, stripTags, slugifyHeading, SANITIZE_OPTIONS };
