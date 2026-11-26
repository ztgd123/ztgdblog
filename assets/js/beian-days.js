/* beian-days.js · 页脚备案区共享逻辑（UMD：浏览器挂 window.Beian，Node 走 module.exports）
 *
 * 为什么用 UMD 而不是 ESM：天数算法、链接白名单、HTML 渲染要被 scripts/check-beian.js
 * 真实验证；Node 16.9 在 CJS 包里不能直接 require 带 export 的 .js，
 * 用 UMD 可让页面与测试跑同一份实现，而不是在测试里复刻一份算法。
 * index.html 里本文件以普通 script 先于 main.js 加载，所以 window.Beian 一定就绪。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.Beian = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /**
   * 某年某月的天数。month 传 1-12；Date.UTC(y, m, 0) 正好落在 m 月最后一天。
   * 用 UTC 只是取"该月有几天"这个纯日历事实，与"今天"的时区无关。
   */
  function daysInMonth(year, month) {
    return new Date(Date.UTC(year, month, 0)).getUTCDate();
  }

  /** 从本地 Date 取年月日；博主在中国，跨时区服务器不能用 UTC 的"今天" */
  function parts(date) {
    return { y: date.getFullYear(), m: date.getMonth() + 1, d: date.getDate() };
  }

  /** 比较 {y,m,d}：a > b 返回 1，相等 0，a < b 返回 -1 */
  function compare(a, b) {
    if (a.y !== b.y) return a.y > b.y ? 1 : -1;
    if (a.m !== b.m) return a.m > b.m ? 1 : -1;
    if (a.d !== b.d) return a.d > b.d ? 1 : -1;
    return 0;
  }

  /** 解析 YYYY-MM-DD；顺带拒绝 2024-02-30 这种日历上不存在的日期 */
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

  /**
   * 加 n 个自然月并按目标月天数夹取：1/31 + 1 月 -> 2/28（闰年 2/29）。
   * 这是月末边界的关键——不做夹取会把 1/31 到 2/28 错判成"差 3 天满 1 个月"。
   */
  function addMonths(base, n) {
    const total = base.y * 12 + (base.m - 1) + n;
    const y = Math.floor(total / 12);
    const m = (total % 12) + 1;
    return { y: y, m: m, d: Math.min(base.d, daysInMonth(y, m)) };
  }

  /** 加 n 个自然年；2/29 起算的周年在非闰年夹到 2/28 */
  function addYears(base, n) {
    const y = base.y + n;
    return { y: y, m: base.m, d: Math.min(base.d, daysInMonth(y, base.m)) };
  }

  /** 两个日历日之间的整天数；用 UTC 做纯日期减法，避开本地 DST 的 23/25 小时 */
  function dayDiff(from, to) {
    const a = Date.UTC(from.y, from.m - 1, from.d);
    const b = Date.UTC(to.y, to.m - 1, to.d);
    return Math.max(0, Math.round((b - a) / 86400000));
  }

  /**
   * 计算完整年 / 月 / 天：先尽量扣整年，再在剩余锚点上扣整月，最后剩的天数直接相减。
   * @param {*} sinceValue 起算日期，YYYY-MM-DD
   * @param {Date} [today] 可注入的"今天"，缺省为本地 new Date()；仅测试用
   * @returns {{years:number, months:number, days:number}|null} 非法格式或未来日期返回 null
   */
  function diffSince(sinceValue, today) {
    const since = parseSinceDate(sinceValue);
    if (!since) return null;
    const now = (today instanceof Date && !isNaN(today.getTime())) ? today : new Date();
    const current = parts(now);
    if (compare(since, current) > 0) return null; // 未来日期：整行降级不显示，绝不产出负数

    let years = current.y - since.y;
    while (years > 0 && compare(addYears(since, years), current) > 0) years -= 1;

    let anchor = addYears(since, years);
    let months = 0;
    while (months < 12 && compare(addMonths(anchor, months + 1), current) <= 0) months += 1;

    anchor = addMonths(anchor, months);
    return { years: years, months: months, days: dayDiff(anchor, current) };
  }

  /** 输出「X年 X个月 X天」；降级返回空串，由调用方隐藏整行 */
  function formatSince(sinceValue, today) {
    const diff = diffSince(sinceValue, today);
    if (!diff) return '';
    return diff.years + '年 ' + diff.months + '个月 ' + diff.days + '天';
  }

  /**
   * 链接白名单：与 server/services/commentService.js 的 normalizeAvatarUrl 同规则，
   * 只接受 http(s)，拦住 javascript: / data: / 相对路径，杜绝属性注入后的脚本执行。
   */
  function safeBeianUrl(value) {
    if (value === null || value === undefined) return '';
    const trimmed = String(value).trim();
    return /^https?:\/\//i.test(trimmed) ? trimmed : '';
  }

  /**
   * 公安备案盾牌图标：内联 SVG 无外部请求；currentColor 继承页脚弱色；
   * aria-hidden + focusable=false 保证纯装饰，不进无障碍树、不抢焦点。
   */
  var POLICE_ICON = '<svg class="footer-beian__icon" viewBox="0 0 16 16" width="13" height="13"'
    + ' fill="none" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"'
    + ' aria-hidden="true" focusable="false">'
    + '<path d="M8 1.4 13.1 3.2v4.3c0 3-2.1 5.5-5.1 7.1C5 13 2.9 10.5 2.9 7.5V3.2L8 1.4Z"/>'
    + '<path d="m8 4.6.85 1.75 1.93.27-1.4 1.36.33 1.92L8 8.83l-1.71.9.33-1.92-1.4-1.36 1.93-.27L8 4.6Z"/>'
    + '</svg>';

  /** 单个备案号：空文字不渲染；URL 非法退化为不可点的 span */
  function beianItem(text, url, escapeHtml) {
    const label = String(text === null || text === undefined ? '' : text).trim();
    if (!label) return '';
    const safeText = escapeHtml(label);
    const href = safeBeianUrl(url);
    if (!href) return '<span class="footer-beian__text">' + safeText + '</span>';
    return '<a class="footer-beian__link" href="' + escapeHtml(href)
      + '" target="_blank" rel="noopener noreferrer">' + safeText + '</a>';
  }

  /**
   * 渲染整个备案区。escapeHtml 由调用方注入（前台传 dom.js 的实现），
   * 这样 UMD 模块不重复实现转义，测试也能直接跑真实渲染逻辑。
   * 没传转义函数时直接返回空串——宁可不显示，也不能输出未转义配置。
   * @param {Object} site 站点配置对象
   * @param {Function} escapeHtml 文本转义函数
   * @param {Date} [today] 可注入的"今天"，仅测试用
   * @returns {string} HTML 片段
   */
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
