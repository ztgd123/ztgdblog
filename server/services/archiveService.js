'use strict';

const db = require('../db');
const slug = require('../slug');
const timezone = require('../../assets/js/timezone');


async function build() {
  const [rows] = await db.query(
    'SELECT title, url_key, published_at FROM article '
    + "WHERE status = 'published' AND is_encrypted = 0 "
    + 'ORDER BY published_at DESC, id DESC'
  );

  const years = new Map();
  for (const row of rows) {
    const parts = timezone.beijingParts(db.toIso(row.published_at));
    if (!parts) continue;
    const year = String(parts.year);
    const month = parts.month < 10 ? `0${parts.month}` : String(parts.month);
    const day = parts.day;

    if (!years.has(year)) years.set(year, { year: Number(year), count: 0, months: new Map() });
    const bucket = years.get(year);
    bucket.count += 1;
    if (!bucket.months.has(month)) bucket.months.set(month, []);
    bucket.months.get(month).push({
      day: day,
      title: row.title,
      url: slug.publicUrl(row.url_key)
    });
  }

  return Array.from(years.values()).map((bucket) => ({
    year: bucket.year,
    count: bucket.count,
    months: Array.from(bucket.months.entries())
      .sort((a, b) => Number(b[0]) - Number(a[0]))
      .map(([month, items]) => ({ month: Number(month), items }))
  }));
}


async function years() {
  const [rows] = await db.query(
    'SELECT YEAR(DATE_ADD(published_at, INTERVAL 8 HOUR)) AS year, COUNT(*) AS count FROM article '
    + "WHERE status = 'published' AND is_encrypted = 0 "
    + 'GROUP BY YEAR(DATE_ADD(published_at, INTERVAL 8 HOUR)) ORDER BY year DESC'
  );
  return rows.map((row) => ({ year: Number(row.year), count: Number(row.count) }));
}

module.exports = { build, years };
