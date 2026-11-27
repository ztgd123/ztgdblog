/* beian-days.js · 备案天数与页脚渲染（UMD） */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.Beian = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function daysInMonth(year, month) {
    return new Date(Date.UTC(year, month, 0)).getUTCDate();
  }

  function parts(date) {
    return { y: date.getFullYear(), m: date.getMonth() + 1, d: date.getDate() };
  }

  function compare(a, b) {
    if (a.y !== b.y) return a.y > b.y ? 1 : -1;
    if (a.m !== b.m) return a.m > b.m ? 1 : -1;
    if (a.d !== b.d) return a.d > b.d ? 1 : -1;
    return 0;
  }

  function parseSinceDate(value) {
    if (value === null || value === undefined) return null;
    const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(value).trim());
    if (!match) return null;
    const y = Number(match[1]);
    const m = Number(match[2]);
    const d = Number(match[3]);
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    if (d > daysInMonth(y, m)) return null;
    return { y: y, m: m, d: d };
  }

  function addMonths(base, n) {
    const total = base.y * 12 + (base.m - 1) + n;
    const y = Math.floor(total / 12);
    const m = (total % 12) + 1;
    return { y: y, m: m, d: Math.min(base.d, daysInMonth(y, m)) };
  }

  function addYears(base, n) {
    const y = base.y + n;
    return { y: y, m: base.m, d: Math.min(base.d, daysInMonth(y, base.m)) };
  }

  function dayDiff(from, to) {
    const a = Date.UTC(from.y, from.m - 1, from.d);
    const b = Date.UTC(to.y, to.m - 1, to.d);
    return Math.max(0, Math.round((b - a) / 86400000));
  }

  function diffSince(sinceValue, today) {
    const since = parseSinceDate(sinceValue);
    if (!since) return null;
    const now = (today instanceof Date && !isNaN(today.getTime())) ? today : new Date();
    const current = parts(now);
    if (compare(since, current) > 0) return null;

    let years = current.y - since.y;
    while (years > 0 && compare(addYears(since, years), current) > 0) years -= 1;

    let anchor = addYears(since, years);
    let months = 0;
    while (months < 12 && compare(addMonths(anchor, months + 1), current) <= 0) months += 1;

    anchor = addMonths(anchor, months);
    return { years: years, months: months, days: dayDiff(anchor, current) };
  }

  function formatSince(sinceValue, today) {
    const diff = diffSince(sinceValue, today);
    if (!diff) return '';
    return diff.years + '年 ' + diff.months + '个月 ' + diff.days + '天';
  }

  function safeBeianUrl(value) {
    if (value === null || value === undefined) return '';
    const trimmed = String(value).trim();
    return /^https?:\/\//i.test(trimmed) ? trimmed : '';
  }

  var POLICE_ICON = '<svg class="footer-beian__icon" viewBox="0 0 16 16" width="13" height="13"'
    + ' fill="none" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"'
    + ' aria-hidden="true" focusable="false">'
    + '<path d="M8 1.4 13.1 3.2v4.3c0 3-2.1 5.5-5.1 7.1C5 13 2.9 10.5 2.9 7.5V3.2L8 1.4Z"/>'
    + '<path d="m8 4.6.85 1.75 1.93.27-1.4 1.36.33 1.92L8 8.83l-1.71.9.33-1.92-1.4-1.36 1.93-.27L8 4.6Z"/>'
    + '</svg>';

  function beianItem(text, url, escapeHtml) {
    const label = String(text === null || text === undefined ? '' : text).trim();
    if (!label) return '';
    const safeText = escapeHtml(label);
    const href = safeBeianUrl(url);
    if (!href) return '<span class="footer-beian__text">' + safeText + '</span>';
    return '<a class="footer-beian__link" href="' + escapeHtml(href)
      + '" target="_blank" rel="noopener noreferrer">' + safeText + '</a>';
  }

  function renderBeian(site, escapeHtml, today) {
    if (typeof escapeHtml !== 'function') return '';
    const cfg = site || {};
    const lines = [];

    const uptime = formatSince(cfg.sinceDate, today);
    if (uptime) {
      lines.push('<p class="footer-beian__uptime">本站点已稳定运行 ' + escapeHtml(uptime) + '</p>');
    }

    const copyrightRaw = cfg.copyrightLine === null || cfg.copyrightLine === undefined ? '' : cfg.copyrightLine;
    const copyright = String(copyrightRaw).trim();
    if (copyright) {
      lines.push('<p class="footer-beian__copyright">' + escapeHtml(copyright) + '</p>');
    }

    const police = beianItem(cfg.policeBeian, cfg.policeBeianUrl, escapeHtml);
    if (police) {
      lines.push('<div class="footer-beian__row"><span class="footer-beian__police">'
        + POLICE_ICON + police + '</span></div>');
    }

    const icpRow = [
      beianItem(cfg.mengIcp, cfg.mengIcpUrl, escapeHtml),
      beianItem(cfg.icpBeian, cfg.icpBeianUrl, escapeHtml)
    ].filter(Boolean).join('');
    if (icpRow) lines.push('<div class="footer-beian__row footer-beian__row--icp">' + icpRow + '</div>');

    return lines.join('');
  }

  return {
    parseSinceDate: parseSinceDate,
    diffSince: diffSince,
    formatSince: formatSince,
    safeBeianUrl: safeBeianUrl,
    renderBeian: renderBeian,
    POLICE_ICON: POLICE_ICON
  };
}));
