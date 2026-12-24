'use strict';

const markedModule = require('marked');
const sanitizeHtml = require('sanitize-html');








const marked = markedModule.marked || markedModule;
const RendererCtor = markedModule.Renderer || (marked.marked && marked.marked.Renderer);

marked.setOptions({
  gfm: true,
  
  
  breaks: true,
  pedantic: false,
  
  headerIds: false,
  mangle: false,
  sanitize: false
});


function stripTags(html) {
  return String(html || '')
    
    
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


function slugifyHeading(text) {
  return String(text || '')
    .replace(/\s+/g, '-')
    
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
    
    '*': ['id', 'class', 'data-toc-id', 'data-motion', 'data-motion-group']
  },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesAppliedToAttributes: ['href', 'src', 'cite'],
  
  allowProtocolRelative: false,
  disallowedTagsMode: 'discard',
  transformTags: {
    a: (tagName, attribs) => {
      const next = Object.assign({}, attribs);
      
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

// 相册描述这类短文本不需要标题锚点和 TOC，单独走一份配置：
// 在原有白名单上额外允许 a[data-link]，让站内相对链接能交给前端 router 拦截做 SPA 跳转。
const SNIPPET_SANITIZE_OPTIONS = Object.assign({}, SANITIZE_OPTIONS, {
  allowedAttributes: Object.assign({}, SANITIZE_OPTIONS.allowedAttributes, {
    a: SANITIZE_OPTIONS.allowedAttributes.a.concat(['data-link'])
  }),
  transformTags: Object.assign({}, SANITIZE_OPTIONS.transformTags, {
    a: (tagName, attribs) => {
      const next = Object.assign({}, attribs);
      const href = String(next.href || '');
      if (/^https?:\/\//i.test(href)) {
        next.target = '_blank';
        next.rel = 'noopener noreferrer nofollow';
      } else if (href.startsWith('/')) {
        // router.js 只拦截 a[data-link]，站内链接需要这个标记才会走前端路由而不是整页刷新。
        next['data-link'] = '1';
      }
      return { tagName, attribs: next };
    }
  })
});

// 复用模块级 marked 配置（breaks: true），换行会变成 <br>；输出经 sanitize-html 过滤后再注入页面。
function renderSnippet(md) {
  const rawHtml = marked.parse(String(md || ''));
  return sanitizeHtml(rawHtml, SNIPPET_SANITIZE_OPTIONS);
}


function createIdAllocator() {
  const used = Object.create(null);
  return function allocate(base, fallbackPrefix) {
    const root = base || `${fallbackPrefix}-1`;
    let id = root;
    let n = used[root] || 2;
    while (used[id]) {
      id = `${root}-${n}`;
      n += 1;
    }
    used[id] = 2;
    used[root] = n;
    return id;
  };
}





function render(md) {
  const toc = [];
  const allocate = createIdAllocator();
  const renderer = new RendererCtor();

  renderer.heading = function heading(text, level, raw) {
    const numericLevel = Number(level);
    
    if (numericLevel !== 2 && numericLevel !== 3) {
      return `<h${level}>${text}</h${level}>\n`;
    }
    const plain = stripTags(raw || text);
    const id = allocate(slugifyHeading(plain), 'section');
    toc.push({ id, text: plain, level: numericLevel });
    
    const escaped = escapeAttr(id);
    return `<h${level} id="${escaped}" data-toc-id="${escaped}">${text}</h${level}>\n`;
  };

  const rawHtml = marked.parse(String(md || ''), { renderer });
  const contentHtml = sanitize(rawHtml);
  return { contentHtml, tocJson: toc, html: contentHtml, toc };
}

module.exports = { render, renderSnippet, sanitize, stripTags, slugifyHeading, SANITIZE_OPTIONS };
