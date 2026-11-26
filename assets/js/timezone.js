/* timezone.js · 北京时间（UTC+8）换算的唯一实现（UMD：浏览器挂 window.BeijingTime，Node 走 module.exports）
 *
 * 为什么用固定 +8 小时做算术，而不是 Intl / tzdata：
 * 中国自 1992 年起不再实行夏令时，UTC+8 是恒定偏移，算术是精确的；
 * 而 Intl 依赖运行时 ICU 与系统 tzdata，浏览器和服务器版本不一致时会给出不同结果，
 * 偏偏这次要修的正是「服务器时区不可控」。固定偏移让两端结果必然一致，也便于测试钉死边界。
 *
 * 为什么严禁 getFullYear / getHours / getDate 这类本地时区方法：
 * 它们读的是「运行环境本地时区」。服务器可能是 UTC，浏览器在北京，同一份代码就会得出
 * 两个答案——那正是要修的问题本身。唯一安全路径是：parseMs 拿到毫秒 → 加 8 小时 → 只用 getUTC* 读。
 *
 * 为什么做成 UMD：前后台页面用 <script> 加载，scripts/check-timezone.js 用 require() 直接测，
 * 全仓库只此一份实现，不会出现「测试里复刻的算法和线上跑的不一样」。
 * index.html 里本文件先于 main.js 加载，所以 window.BeijingTime 一定就绪；
 * 即便如此，所有调用方仍要做缺失降级，不能让一个可选脚本挂掉整页。
 */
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

  /**
   * 解析成毫秒时间戳，无法解析返回 NaN。
   *
   * 无时区后缀的串按 UTC 解释：DB 里存的就是 UTC，API 也按这个约定输出
   * （'YYYY-MM-DDTHH:mm:ssZ'）。若把无后缀串交给 Date 按本地时区解析，
   * 在非 UTC 的机器上会整体偏 8 小时，所以这里统一补 'Z'。
   */
  function parseMs(value) {
    if (value === null || value === undefined || value === '') return NaN;
    // 数字按毫秒时间戳处理：内部 getUTC 分支与调用方传 Date.now() 时都走这里，
    // 若当成字符串会解析失败，导致"当前北京时间"变成空值
    if (typeof value === 'number') return isNaN(value) ? NaN : value;
    if (value instanceof Date) {
      var time = value.getTime();
      return isNaN(time) ? NaN : time;
    }
    var raw = String(value).trim();
    if (!raw) return NaN;
    // 'YYYY-MM-DD HH:mm:ss' 是 MySQL 的 DATETIME 字面格式，空格分隔各引擎解析口径不一，先统一成 T
    var normalized = raw.replace(' ', 'T');
    // 纯日期补零点：'2026-11-19' 在部分旧浏览器里会被当成 UTC，部分当成 UTC 前一天
    if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) normalized += 'T00:00:00';
    if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized)) normalized += 'Z';
    var ms = Date.parse(normalized);
    return isNaN(ms) ? NaN : ms;
  }

  /**
   * 拆出北京时间的年月日时分秒，非法输入返回 null。
   * 先加 8 小时再读 UTC 字段，等价于「把 UTC 时钟拨快 8 小时」——
   * 这样日期进位（含跨年、月末、闰日）全部由 Date 自己算，不用手写进位逻辑。
   */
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

  /** 'YYYY-MM-DD'；非法输入返回空串，由调用方决定隐藏还是占位 */
  function formatDate(value) {
    var p = beijingParts(value);
    if (!p) return '';
    return p.year + '-' + pad2(p.month) + '-' + pad2(p.day);
  }

  /** 'MM.DD'：左栏 UPDATE / 后台列表这类只关心月日的场景 */
  function formatMonthDay(value) {
    var p = beijingParts(value);
    if (!p) return '';
    return pad2(p.month) + '.' + pad2(p.day);
  }

  /** 'YYYY.MM.DD'：文章卡片与评论时间用的点分隔写法 */
  function formatDotDate(value) {
    var p = beijingParts(value);
    if (!p) return '';
    return p.year + '.' + pad2(p.month) + '.' + pad2(p.day);
  }

  /**
   * UTC ISO -> datetime-local 的 value（'YYYY-MM-DDTHH:mm'），供编辑器回填。
   * 空值取「当前北京时间」：新建文章时输入框不该是空的，也不该显示 UTC 的今天。
   * datetime-local 只认到分钟，秒直接丢掉，避免出现输入框不接受的值。
   */
  function beijingInputValue(value) {
    var p = beijingParts(value);
    if (!p) p = beijingParts(Date.now());
    if (!p) return '';
    return p.year + '-' + pad2(p.month) + '-' + pad2(p.day)
      + 'T' + pad2(p.hour) + ':' + pad2(p.minute);
  }

  /**
   * datetime-local 的值（按北京时间解释）-> 带 Z 的 UTC ISO，供提交给后端。
   *
   * 这是本次改造最容易踩的坑：服务端 parseUtcDateTime 对「无时区后缀」的串按 UTC 解释，
   * 若把 'YYYY-MM-DDTHH:mm' 原样发过去，等于把北京时间当 UTC 落库，整体错 8 小时。
   * 所以必须在这里显式减 8 小时并补 'Z'。
   *
   * 空值 / 非法值返回 ''，由调用方决定「用服务器当前时间」还是「拦下报错」。
   */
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
    // Date.UTC 对 2 月 30 日这类日历上不存在的日期会自动进位，回读校验才不会静默存成 3 月 2 日
    var back = new Date(ms);
    if (back.getUTCFullYear() !== year || back.getUTCMonth() + 1 !== month || back.getUTCDate() !== day) {
      return '';
    }
    var utc = new Date(ms - BEIJING_OFFSET_MS);
    return utc.toISOString().replace(/\.\d{3}Z$/, 'Z');
  }

  /** 当前北京年份（数字）：页脚版权年跨年夜按 UTC 会早一年翻页 */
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
