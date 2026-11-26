'use strict';

/**
 * 极简分级日志，零依赖。
 * 用 process.stdout/stderr 直接写，避免 console 在各版本 Node 上的差异；
 * 错误走 stderr 便于 PM2 / 宝塔把错误单独收集到 pm2-error.log。
 */

const LEVELS = Object.freeze({
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 99
});

function resolveLevel() {
  const raw = String(process.env.LOG_LEVEL || 'info').toLowerCase();
  return Object.prototype.hasOwnProperty.call(LEVELS, raw) ? LEVELS[raw] : LEVELS.info;
}

let currentLevel = resolveLevel();

function timestamp() {
  // toISOString 输出 UTC，与 DB 存 UTC 的约定一致，排查跨时区问题不会错位
  return new Date().toISOString();
}

function stringify(arg) {
  if (arg instanceof Error) {
    return `${arg.name}: ${arg.message}${arg.stack ? '\n' + arg.stack : ''}`;
  }
  if (typeof arg === 'string') return arg;
  try {
    return JSON.stringify(arg);
  } catch (err) {
    return String(arg);
  }
}

function emit(levelName, levelValue, args) {
  if (levelValue < currentLevel) return;
  const parts = args.map(stringify).join(' ');
  const line = `[${timestamp()}] ${levelName.toUpperCase().padEnd(5)} ${parts}\n`;
  if (levelValue >= LEVELS.error) {
    process.stderr.write(line);
  } else {
    process.stdout.write(line);
  }
}

function debug(...args) { emit('debug', LEVELS.debug, args); }
function info(...args) { emit('info', LEVELS.info, args); }
function warn(...args) { emit('warn', LEVELS.warn, args); }
function error(...args) { emit('error', LEVELS.error, args); }

function setLevel(name) {
  const key = String(name || '').toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(LEVELS, key)) return false;
  currentLevel = LEVELS[key];
  return true;
}

module.exports = { debug, info, warn, error, setLevel, LEVELS };
