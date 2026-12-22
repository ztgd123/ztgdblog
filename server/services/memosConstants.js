'use strict';

// 为什么把 memos 配置键和掩码集中在这里：后台脱敏、服务端同步、QA 断言共用同一份口径，
// 避免「某处漏了掩码」导致令牌明文下发前端。模式仿照 aiConstants / mailConstants。

const MEMOS_URL_KEY = 'memos_url';
const MEMOS_TOKEN_KEY = 'memos_token';

// 为什么令牌要用固定掩码单独处理：memos_token 是 Bearer 凭据，等同于密码，
// 一旦明文回显到后台表单，就会出现在浏览器 DOM、截屏、分享链接与前端日志里；
// 而 memos_url 只是站点地址、不含凭据，可以明文回显供管理员核对。
// 因此敏感判定只覆盖令牌键，绝不把 URL 一并掩码（否则管理员无法确认填的是哪个站点）。
const MEMOS_TOKEN_MASK = '******';

function isMemosSensitiveKey(key) {
  return String(key === null || key === undefined ? '' : key) === MEMOS_TOKEN_KEY;
}

module.exports = {
  MEMOS_URL_KEY,
  MEMOS_TOKEN_KEY,
  MEMOS_TOKEN_MASK,
  isMemosSensitiveKey
};
