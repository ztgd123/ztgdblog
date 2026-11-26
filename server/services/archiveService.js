'use strict';

const db = require('../db');
const slug = require('../slug');
const timezone = require('../../assets/js/timezone');

/**
 * 归档聚合：一次查回全部已发布文章的日期与标题，在内存里按年/月分组。
 * 个人站文章量小（几百到几千），一次查询比多次 GROUP BY + 回表更简单，也避免 N+1。
 *
 * 年月日必须取北京时间：东八区 1 月 1 日 00:30 发布的文章，UTC 还是去年 12 月 31 日，
 * 直接截 ISO 会把它归到上一年，读者在归档里会找不到当月的文章。
 */
async function build() {
  const [rows] = await db.query(
    'SELECT title, url_key, published_at FROM article '
    + "WHERE status = 'published' ORDER BY published_at DESC, id DESC"
  );

  const years = new Map();
  for (const row of rows) {
    const parts = timezone.beijingParts(db.toIso(row.published_at));
    if (!parts) continue;
    const year = String(parts.year);
    // 月份补零：归档按字符串倒序排，'11' 与 '2' 混排会乱序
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

/**
 * 右栏年份跳转只取年份与篇数。
 * 这里把 published_at 先 +8 小时再取 YEAR，与 build() 的口径严格一致：
 * 两处若一处用 UTC 一处用北京时间，跨年文章会出现在一个年份的链接下、却列在另一个年份里。
 */
async function years() {
  const [rows] = await db.query(
    'SELECT YEAR(DATE_ADD(published_at, INTERVAL 8 HOUR)) AS year, COUNT(*) AS count FROM article '
    + "WHERE status = 'published' "
    + 'GROUP BY YEAR(DATE_ADD(published_at, INTERVAL 8 HOUR)) ORDER BY year DESC'
  );
  return rows.map((row) => ({ year: Number(row.year), count: Number(row.count) }));
}

module.exports = { build, years };
