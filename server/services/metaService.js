'use strict';







const CJK_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u3040-\u30FF\uAC00-\uD7AF]/g;
const WORD_RE = /[A-Za-z0-9]+/g;
const WORDS_PER_MINUTE = 300;


function stripMarkup(input) {
  return String(input || '')
    .replace(/```[\s\S]*?```/g, ' ')          
    .replace(/`[^`]*`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')    
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')  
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
