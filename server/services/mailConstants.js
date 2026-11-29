'use strict';










const MAIL_SITE_NAME = 'ztgd的小窝';


const SMTP_PASS_MASK = '******';


const STATE_KEY_PREFIX = 'mail_state_';
const MAIL_STATE_CLAIM_PREFIX = `${STATE_KEY_PREFIX}claim_`;


const SMTP_TIMEOUT_MS = 10000;


const DIGEST_LIMIT = 500;


const SLOT_UTC_HOURS = Object.freeze([0, 12]);

const CONFIG_KEYS = Object.freeze({
  SMTP_HOST: 'smtp_host',
  SMTP_PORT: 'smtp_port',
  SMTP_SECURE: 'smtp_secure',
  SMTP_USER: 'smtp_user',
  SMTP_PASS: 'smtp_pass',
  MAIL_FROM_NAME: 'mail_from_name',
  MAIL_NOTIFY_TO: 'mail_notify_to',
  MAIL_COMMENT_NOTIFY_ENABLED: 'mail_comment_notify_enabled',
  MAIL_REPLY_NOTIFY_ENABLED: 'mail_reply_notify_enabled',
  MAIL_STATE_LAST_ID: `${STATE_KEY_PREFIX}last_id`,
  MAIL_STATE_CLAIM_PREFIX: MAIL_STATE_CLAIM_PREFIX
});


const REQUIRED_SMTP_KEYS = Object.freeze([
  CONFIG_KEYS.SMTP_HOST,
  CONFIG_KEYS.SMTP_PORT,
  CONFIG_KEYS.SMTP_USER,
  CONFIG_KEYS.SMTP_PASS
]);

function pad2(value) {
  const n = Number(value) || 0;
  return n < 10 ? `0${n}` : String(n);
}


function isStateKey(key) {
  return String(key === null || key === undefined ? '' : key).indexOf(STATE_KEY_PREFIX) === 0;
}






function isSensitiveKey(key) {
  const lower = String(key === null || key === undefined ? '' : key).toLowerCase();
  return lower.indexOf('smtp') === 0 || lower.indexOf('mail') === 0;
}


function claimKey(slotKey) {
  return `${MAIL_STATE_CLAIM_PREFIX}${String(slotKey || '')}`;
}

module.exports = {
  MAIL_SITE_NAME,
  SMTP_PASS_MASK,
  STATE_KEY_PREFIX,
  MAIL_STATE_CLAIM_PREFIX,
  SMTP_TIMEOUT_MS,
  DIGEST_LIMIT,
  SLOT_UTC_HOURS,
  CONFIG_KEYS,
  REQUIRED_SMTP_KEYS,
  pad2,
  isStateKey,
  isSensitiveKey,
  claimKey
};
