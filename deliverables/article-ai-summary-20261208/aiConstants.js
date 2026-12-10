'use strict';

// 为什么把 AI 配置键和常量集中在这里：后台脱敏、服务端读取、QA 断言共用同一份口径，
// 避免「某处漏了掩码」或「缓存前缀写错」这类分散维护导致的安全问题。

const CONFIG_KEYS = Object.freeze({
  ENABLED: 'ai_summary_enabled',
  API_KEY: 'ai_api_key',
  MODEL: 'ai_model',
  MAX_CHARS: 'ai_summary_max_chars',
  CACHE_PREFIX: 'ai_summary_'
});

// 为什么使用固定掩码：后台表单回显时不能出现明文 Key，也不需要区分真值与占位符。
const MASK = '******';
const API_KEY_MASK = MASK;

const BASE_URL = 'https://api.agnes-ai.cn/v1';
const CHAT_COMPLETIONS_PATH = '/chat/completions';

// 为什么是 45 秒：文章总结通常几秒返回，太长会占住连接，太短会误伤慢模型。
const UPSTREAM_TIMEOUT_MS = 45000;

const DEFAULT_MAX_CHARS = 20000;
const MIN_MAX_CHARS = 500;
const MAX_MAX_CHARS = 60000;

// 为什么写死提示词：只基于原文生成摘要，既避免编造，也避免模型输出 Markdown 标题破坏弹窗排版。
const SYSTEM_PROMPT = '你是一个中文文章摘要助手。请只依据用户提供的原文，用中文输出结构化摘要：'
  + '先写一句话概括全文，再给出 3 到 5 个要点，每个要点单独一行。'
  + '不要编造原文没有的信息，不要输出 Markdown 标题层级，不要输出解释性前缀。';

function cacheKey(articleId) {
  return `${CONFIG_KEYS.CACHE_PREFIX}${String(articleId || '')}`;
}

function isApiKeyKey(key) {
  return String(key === null || key === undefined ? '' : key) === CONFIG_KEYS.API_KEY;
}

function isCacheKey(key) {
  return String(key === null || key === undefined ? '' : key).indexOf(CONFIG_KEYS.CACHE_PREFIX) === 0;
}

module.exports = {
  CONFIG_KEYS,
  MASK,
  API_KEY_MASK,
  BASE_URL,
  CHAT_COMPLETIONS_PATH,
  UPSTREAM_TIMEOUT_MS,
  DEFAULT_MAX_CHARS,
  MIN_MAX_CHARS,
  MAX_MAX_CHARS,
  SYSTEM_PROMPT,
  cacheKey,
  isApiKeyKey,
  isCacheKey
};
