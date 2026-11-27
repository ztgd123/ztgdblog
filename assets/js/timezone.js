/* timezone.js · 北京时间换算（UMD） */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.BeijingTime = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var BEIJING_OFFSET_MS = 8 * 3600 * 1000;

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function parseMs(value) {
    if (value === null || value === undefined || value === '') return NaN;

    if (typeof value === 'number') return isNaN(value) ? NaN : value;
    if (value instanceof Date) {
      var time = value.getTime();
      return isNaN(time) ? NaN : time;
    }
    var raw = String(value).trim();
    if (!raw) return NaN;

    var normalized = raw.replace(' ', 'T');

    if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) normalized += 'T00:00:00';
    if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized)) normalized += 'Z';
    var ms = Date.parse(normalized);
    return isNaN(ms) ? NaN : ms;
  }

  function beijingParts(value) {
    var ms = parseMs(value);
    if (isNaN(ms)) return null;
    var d = new Date(ms + BEIJING_OFFSET_MS);
    return {
      year: d.getUTCFullYear(),
      month: d.getUTCMonth() + 1,
      day: d.getUTCDate(),
      hour: d.getUTCHours(),
      minute: d.getUTCMinutes(),
      second: d.getUTCSeconds()
    };
  }

  function formatDate(value) {
    var p = beijingParts(value);
    if (!p) return '';
    return p.year + '-' + pad2(p.month) + '-' + pad2(p.day);
  }

  function formatMonthDay(value) {
    var p = beijingParts(value);
    if (!p) return '';
    return pad2(p.month) + '.' + pad2(p.day);
  }

  function formatDotDate(value) {
    var p = beijingParts(value);
    if (!p) return '';
    return p.year + '.' + pad2(p.month) + '.' + pad2(p.day);
  }

  function beijingInputValue(value) {
    var p = beijingParts(value);
    if (!p) p = beijingParts(Date.now());
    if (!p) return '';
    return p.year + '-' + pad2(p.month) + '-' + pad2(p.day)
      + 'T' + pad2(p.hour) + ':' + pad2(p.minute);
  }

  function beijingInputToUtcIso(value) {
    if (value === null || value === undefined) return '';
    var raw = String(value).trim();
    if (!raw) return '';
    var m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(raw);
    if (!m) return '';
    var year = Number(m[1]);
    var month = Number(m[2]);
    var day = Number(m[3]);
    var hour = Number(m[4]);
    var minute = Number(m[5]);
    var second = Number(m[6] || 0);
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return '';

    var ms = Date.UTC(year, month - 1, day, hour, minute, second);

    var back = new Date(ms);
    if (back.getUTCFullYear() !== year || back.getUTCMonth() + 1 !== month || back.getUTCDate() !== day) {
      return '';
    }
    var utc = new Date(ms - BEIJING_OFFSET_MS);
    return utc.toISOString().replace(/\.\d{3}Z$/, 'Z');
  }

  function beijingYear() {
    var p = beijingParts(Date.now());
    return p ? p.year : new Date().getUTCFullYear();
  }

  return {
    BEIJING_OFFSET_MS: BEIJING_OFFSET_MS,
    parseMs: parseMs,
    beijingParts: beijingParts,
    formatDate: formatDate,
    formatMonthDay: formatMonthDay,
    formatDotDate: formatDotDate,
    beijingInputValue: beijingInputValue,
    beijingInputToUtcIso: beijingInputToUtcIso,
    beijingYear: beijingYear
  };
}));
