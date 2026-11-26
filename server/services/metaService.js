'use strict';

/**
 * 字数 / 阅读时长统一口径（ARCHITECTURE A5）。
 * 中文按字、英文按词，服务端一处计算并落库；前端与导入流程都不重复实现，避免双端漂移。
 */

// CJK 统一表意文字 + 扩展 A + 兼容表意文字 + 日文假名 + 韩文音节
const CJK_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u3040-\u30FF\uAC00-\uD7AF]/g;
const WORD_RE = /[A-Za-z0-9]+/g;
const WORDS_PER_MINUTE = 300;

/** 去掉 Markdown 语法噪声，只留会被人读出来的文字 */
function stripMarkup(input) {
  return String(input || '')
    .replace(/```[\s\S]*?```/g, ' ')          // 代码块：整块剔除，不算写作字数
    .replace(/`[^`]*`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')    // 图片
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')  // 链接保留锚文本
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s{0,3}[>\-*+]\s+/gm, '')
    .replace(/[*_~#|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function countWords(contentMd) {
  const text = stripMarkup(contentMd);
  const cjk = text.match(CJK_RE);
  const latin = text.match(WORD_RE);
  return (cjk ? cjk.length : 0) + (latin ? latin.length : 0);
}

function readingMinutes(wordCount) {
  return Math.max(1, Math.ceil((Number(wordCount) || 0) / WORDS_PER_MINUTE));
}

function compute(contentMd) {
  const wordCount = countWords(contentMd);
  return { wordCount, readingMinutes: readingMinutes(wordCount) };
}

module.exports = { countWords, readingMinutes, compute, stripMarkup, WORDS_PER_MINUTE };
