'use strict';

const db = require('../db');
const errors = require('../errors');
const slug = require('../slug');

function normalizeStoryName(value) {
  let name = String(value === null || value === undefined ? '' : value)
    .replace(/[\u0000-\u001F\u007F]/g, '');
  if (typeof name.normalize === 'function') name = name.normalize('NFC');
  name = name.replace(/\u3000/g, ' ').replace(/\s+/g, ' ').trim();
  if (name.length > 100) throw errors.badRequest('书名不能超过 100 字');
  return { name, normalizedName: name.replace(/[A-Z]/g, (ch) => ch.toLowerCase()) };
}

async function listBooks() {
  const [books] = await db.query('SELECT id, name FROM story_book ORDER BY id ASC LIMIT 500');
  if (!books.length) return [];

  const ids = books.map((row) => Number(row.id));
  const marks = ids.map(() => '?').join(',');
  const [articles] = await db.query(
    'SELECT id, title, url_key, published_at, story_book_id FROM article '
    + `WHERE status = 'published' AND story_book_id IN (${marks}) `
    + 'ORDER BY published_at ASC, id ASC',
    ids
  );

  const chaptersByBook = new Map();
  for (const article of articles) {
    const bookId = Number(article.story_book_id);
    if (!chaptersByBook.has(bookId)) chaptersByBook.set(bookId, []);
    chaptersByBook.get(bookId).push({
      id: Number(article.id),
      title: article.title,
      url: slug.publicUrl(article.url_key),
      publishedAt: db.toIso(article.published_at)
    });
  }

  const result = [];
  for (const book of books) {
    const chapters = chaptersByBook.get(Number(book.id)) || [];
    if (!chapters.length) continue;
    result.push({
      id: Number(book.id),
      name: book.name,
      articleCount: chapters.length,
      articles: chapters
    });
  }

  function latestTime(book) {
    const value = book.articles[book.articles.length - 1].publishedAt;
    const time = value ? Date.parse(value) : 0;
    return Number.isNaN(time) ? 0 : time;
  }
  result.sort((a, b) => {
    const gap = latestTime(b) - latestTime(a);
    return gap !== 0 ? gap : a.id - b.id;
  });
  return result;
}

module.exports = { normalizeStoryName, listBooks };
