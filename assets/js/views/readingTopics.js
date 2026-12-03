import api from '../api.js';
import MotionKit from '../motion.js';
import { escapeHtml } from '../dom.js';

function yearsOf(items) {
  const years = [];
  items.forEach((item) => {
    const matched = /^(\d{4})-\d{2}-\d{2}$/.exec(String(item.finishDate || ''));
    if (matched && years.indexOf(matched[1]) === -1) years.push(matched[1]);
  });
  years.sort((a, b) => (a < b ? 1 : (a > b ? -1 : 0)));
  return years;
}

function countsOf(items, years) {
  const counts = {};
  years.forEach((year) => {
    counts[year] = items.filter((item) => String(item.finishDate || '').indexOf(`${year}-`) === 0).length;
  });
  return counts;
}

function monthlyCounts(items, year) {
  const counts = [];
  for (let i = 0; i < 12; i += 1) counts.push(0);
  items.forEach((item) => {
    const raw = String((item && item.finishDate) || '');
    const matched = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    if (!matched || matched[1] !== year) return;
    const month = Number(matched[2]);
    const day = Number(matched[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return;
    counts[month - 1] += 1;
  });
  return counts;
}

function favoriteOf(items, year) {
  const current = items.filter((item) => String((item && item.finishDate) || '').indexOf(`${year}-`) === 0);
  for (let i = 0; i < current.length; i += 1) {
    if (Number(current[i] && current[i].isFavorite) === 1) return current[i];
  }
  return null;
}

function lineSvg(counts, year) {
  const max = counts.reduce((acc, value) => (value > acc ? value : acc), 0);
  const scale = max > 0 ? max : 1;
  const left = 36;
  const right = 586;
  const top = 30;
  const baseline = 150;
  const midY = ((baseline + top) / 2).toFixed(1);
  const points = [];
  const circles = [];
  const labels = [];
  for (let i = 0; i < 12; i += 1) {
    const x = (left + ((right - left) * i / 11)).toFixed(1);
    const y = (baseline - (counts[i] / scale) * (baseline - top)).toFixed(1);
    points.push(`${x},${y}`);
    circles.push(`<circle class="reading-chart-point" cx="${x}" cy="${y}" r="3">`
      + `<title>${escapeHtml(`${i + 1} 月：${counts[i]} 本`)}</title></circle>`);
    labels.push(`<text class="reading-chart-month" x="${x}" y="169" text-anchor="middle">`
      + `${escapeHtml(String(i + 1))}月</text>`);
  }
  const label = `${year} 年 1 至 12 月阅读完成数量折线图`;
  return '<svg class="reading-chart-svg" viewBox="0 0 600 182" role="img" '
    + `aria-label="${escapeHtml(label)}">`
    + `<line class="reading-chart-axis" x1="${left}" y1="${top}" x2="${left}" y2="${baseline}"/>`
    + `<line class="reading-chart-axis" x1="${left}" y1="${baseline}" x2="${right}" y2="${baseline}"/>`
    + `<line class="reading-chart-grid" x1="${left}" y1="${midY}" x2="${right}" y2="${midY}"/>`
    + `<text class="reading-chart-tick" x="${left - 6}" y="${top + 4}" text-anchor="end">`
    + `${escapeHtml(String(max))}</text>`
    + `<text class="reading-chart-tick" x="${left - 6}" y="${baseline + 4}" text-anchor="end">0</text>`
    + `<polyline class="reading-chart-line" points="${points.join(' ')}"/>`
    + circles.join('')
    + labels.join('')
    + '</svg>';
}

function favoriteHtml(favorite, year) {
  const label = `${year} 本年最爱`;
  const book = favorite
    ? `<p class="reading-favorite__book">${escapeHtml(favorite.title)}</p>`
      + `<p class="reading-favorite__author">${escapeHtml(favorite.author)}</p>`
    : '<p class="reading-favorite__book is-empty">未设置</p>';
  return `<aside class="reading-favorite" aria-label="${escapeHtml(label)}">`
    + '<h3 class="reading-favorite__title">本年最爱</h3>'
    + book
    + '</aside>';
}

function summaryHtml(items, year) {
  const counts = monthlyCounts(items, year);
  return '<div class="reading-summary">'
    + '<figure class="reading-chart">'
    + `<figcaption class="reading-chart__title">${escapeHtml(year)} 年阅读完成数量</figcaption>`
    + lineSvg(counts, year)
    + '</figure>'
    + favoriteHtml(favoriteOf(items, year), year)
    + '</div>';
}

function tabsHtml(years, activeYear, counts) {
  if (!years.length) return '';
  const buttons = years.map((year) => {
    const active = year === activeYear ? ' is-active' : '';
    const pressed = year === activeYear ? 'true' : 'false';
    const count = counts && typeof counts[year] === 'number' ? counts[year] : 0;
    const countText = String(count);
    const label = `${year} 年，共 ${countText} 本`;
    return `<button class="reading-year${active}" type="button" data-year="${escapeHtml(year)}" `
      + `aria-pressed="${pressed}" aria-label="${escapeHtml(label)}">${escapeHtml(year)}`
      + `<span class="reading-year-count">${escapeHtml(countText)}本</span></button>`;
  }).join('');
  return '<nav class="reading-years" id="readingYears" aria-label="按年份查看">'
    + buttons
    + '</nav>';
}

function articleLinksHtml(articles) {
  if (!Array.isArray(articles) || !articles.length) return '';
  return articles.map((article) => {
    const url = String(article && article.url ? article.url : '');
    const title = String(article && article.title ? article.title : '');
    if (!url || !title) return '';
    return `<a class="reading-article" href="${escapeHtml(url)}" `
      + 'target="_blank" rel="noopener noreferrer">'
      + `${escapeHtml(title)}</a>`;
  }).join('');
}

function doubanHtml(url) {
  const value = String(url || '');
  if (!value) return '';
  return `<a class="reading-douban" href="${escapeHtml(value)}" `
    + 'target="_blank" rel="noopener noreferrer">豆瓣条目</a>';
}

function tableHtml(items) {
  const rows = items.map((item) => (
    '<tr>'
    + `<td class="reading-cell-title">${escapeHtml(item.title)}</td>`
    + `<td>${escapeHtml(item.author)}</td>`
    + `<td class="reading-cell-date">${escapeHtml(item.finishDate)}</td>`
    + `<td>${doubanHtml(item.doubanUrl)}</td>`
    + `<td class="reading-cell-articles">${articleLinksHtml(item.articles)}</td>`
    + '</tr>'
  )).join('');
  return '<div class="reading-table-wrap"><table class="reading-table">'
    + '<thead><tr><th>书名</th><th>作者</th><th>结束阅读时间</th><th>豆瓣链接</th><th>相关文章</th></tr></thead>'
    + `<tbody>${rows}</tbody>`
    + '</table></div>';
}

function emptyHtml(message) {
  return `<p class="reading-empty">${escapeHtml(message)}</p>`;
}

export default async function createReadingTopics() {
  let items = [];
  let error = '';
  try {
    const data = await api.get('/api/books');
    items = Array.isArray(data) ? data : [];
  } catch (err) {
    error = err.message || '阅读记录加载失败';
  }

  const years = yearsOf(items);
  const counts = countsOf(items, years);
  let activeYear = years.length ? years[0] : '';
  let tabsHost = null;
  let tableHost = null;
  let onClick = null;
  let disposeObserve = null;

  function observeRows() {
    if (disposeObserve) disposeObserve();
    disposeObserve = null;
    if (!tableHost || typeof tableHost.querySelectorAll !== 'function') return;
    const rows = tableHost.querySelectorAll('.reading-table tbody tr');
    if (rows && rows.length) {
      disposeObserve = MotionKit.observeList(rows, { batch: 6, step: 55 });
    }
  }

  function draw() {
    if (!tabsHost || !tableHost) return;
    tabsHost.innerHTML = tabsHtml(years, activeYear, counts);
    const current = items.filter((item) => String(item.finishDate || '').indexOf(`${activeYear}-`) === 0);
    const prefix = years.length ? summaryHtml(items, activeYear) : '';
    tableHost.innerHTML = prefix + tableHtml(current);
    observeRows();
  }

  return {
    render() {
      const notice = error ? emptyHtml(error) : (items.length ? '' : emptyHtml('还没有阅读记录'));
      const current = items.filter((item) => String(item.finishDate || '').indexOf(`${activeYear}-`) === 0);
      const prefix = years.length ? summaryHtml(items, activeYear) : '';
      return '<section class="reading-view">'
        + '<h2 class="page-title">READING</h2>'
        + '<p class="page-sub">阅读记录 · 一年一张表</p>'
        + '<p class="reading-note">过往阅读记录尚未录入完成</p>'
        + '<a class="reading-back" href="/topics" data-link>返回专题</a>'
        + notice
        + tabsHtml(years, activeYear, counts)
        + '<div class="reading-table-host" id="readingTableHost">'
        + (items.length ? prefix + tableHtml(current) : '')
        + '</div>'
        + '</section>';
    },

    mount() {
      tabsHost = document.getElementById('readingYears');
      tableHost = document.getElementById('readingTableHost');
      if (!tabsHost || !tableHost || !years.length) return;
      onClick = (event) => {
        const target = event && event.target ? event.target : null;
        const button = target && typeof target.closest === 'function'
          ? target.closest('[data-year]')
          : null;
        if (!button || typeof button.getAttribute !== 'function') return;
        const year = String(button.getAttribute('data-year') || '');
        if (years.indexOf(year) === -1 || year === activeYear) return;
        activeYear = year;
        draw();
      };
      tabsHost.addEventListener('click', onClick);
    },

    destroy() {
      if (tabsHost && onClick) tabsHost.removeEventListener('click', onClick);
      onClick = null;
      if (disposeObserve) disposeObserve();
      disposeObserve = null;
      tabsHost = null;
      tableHost = null;
    }
  };
}
