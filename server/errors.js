'use strict';

const logger = require('./logger');





const ERROR_CODES = Object.freeze({
  OK: 0,
  BAD_REQUEST: 40001,
  UNAUTHORIZED: 40100,
  FORBIDDEN: 40300,
  NOT_FOUND: 40400,
  CONFLICT: 40901,
  RATE_LIMITED: 42901,
  PAYLOAD_TOO_LARGE: 41301,
  // 音乐业务错误码（46001–46005）
  MUSIC_NOT_CONFIGURED: 46001,
  MUSIC_NOT_LOGGED_IN: 46002,
  MUSIC_LOGIN_EXPIRED: 46003,
  MUSIC_UPSTREAM_FAILED: 46004,
  MUSIC_QR_EXPIRED: 46005,
  // AI 总结业务错误码（46006–46007）：与音乐错误码分段，便于前端按码给出中文提示。
  AI_NOT_CONFIGURED: 46006,
  AI_UPSTREAM_FAILED: 46007,
  INTERNAL: 50000
});

const CODE_HTTP = Object.freeze({
  0: 200,
  40001: 400,
  40100: 401,
  40300: 403,
  40400: 404,
  40901: 409,
  41301: 413,
  42901: 429,
  46001: 400,
  46002: 409,
  46003: 409,
  46004: 502,
  46005: 400,
  46006: 400,
  46007: 502,
  50000: 500
});

const DEFAULT_MESSAGES = Object.freeze({
  40001: '参数错误',
  40100: '请先登录',
  40300: '没有权限',
  40400: '资源不存在',
  40901: '内容已存在',
  41301: '文件过大或类型不符',
  42901: '操作太频繁，请稍后再试',
  46001: '音乐功能尚未配置完整',
  46002: '网易云登录尚未完成，请在后台扫码',
  46003: '网易云登录已失效，请重新扫码',
  46004: '音乐服务暂时不可用',
  46005: '二维码已过期，请重新获取',
  46006: 'AI 总结尚未配置，请在后台填写 API Key 和模型',
  46007: 'AI 总结服务暂时不可用',
  50000: '服务器开小差了'
});

class AppError extends Error {
  





  constructor(code, message, httpStatus, details) {
    super(message || DEFAULT_MESSAGES[code] || '请求失败');
    this.name = 'AppError';
    this.code = code;
    this.httpStatus = httpStatus || CODE_HTTP[code] || 500;
    this.details = details === undefined ? null : details;
    
    if (Error.captureStackTrace) Error.captureStackTrace(this, AppError);
  }
}

function badRequest(msg) { return new AppError(ERROR_CODES.BAD_REQUEST, msg); }
function unauthorized(msg) { return new AppError(ERROR_CODES.UNAUTHORIZED, msg); }
function forbidden(msg) { return new AppError(ERROR_CODES.FORBIDDEN, msg); }
function notFound(msg) { return new AppError(ERROR_CODES.NOT_FOUND, msg); }
function conflict(msg) { return new AppError(ERROR_CODES.CONFLICT, msg); }
function rateLimited(msg) { return new AppError(ERROR_CODES.RATE_LIMITED, msg); }
function payloadTooLarge(msg) { return new AppError(ERROR_CODES.PAYLOAD_TOO_LARGE, msg); }
function internal(msg) { return new AppError(ERROR_CODES.INTERNAL, msg); }

// 音乐业务错误构造函数：消息固定，绝不拼接上游 URL、Cookie 或堆栈。
function musicNotConfigured(msg) { return new AppError(ERROR_CODES.MUSIC_NOT_CONFIGURED, msg); }
function musicNotLoggedIn(msg) { return new AppError(ERROR_CODES.MUSIC_NOT_LOGGED_IN, msg); }
function musicLoginExpired(msg) { return new AppError(ERROR_CODES.MUSIC_LOGIN_EXPIRED, msg); }
function musicUpstreamFailed(msg) { return new AppError(ERROR_CODES.MUSIC_UPSTREAM_FAILED, msg); }
function musicQrExpired(msg) { return new AppError(ERROR_CODES.MUSIC_QR_EXPIRED, msg); }

// AI 总结错误构造函数：消息固定，具体上游细节只写服务端日志，不随响应下发。
function aiNotConfigured(msg) { return new AppError(ERROR_CODES.AI_NOT_CONFIGURED, msg); }
function aiUpstreamFailed(msg) { return new AppError(ERROR_CODES.AI_UPSTREAM_FAILED, msg); }


function apiNotFound(req, res, next) {
  next(notFound(`接口不存在: ${req.method} ${req.path}`));
}





function errorMiddleware(err, req, res, next) { 
  let appErr;

  if (err instanceof AppError) {
    appErr = err;
  } else if (err && err.name === 'MulterError') {
    
    appErr = payloadTooLarge(err.code === 'LIMIT_FILE_SIZE' ? '文件超过大小限制' : `上传失败: ${err.message}`);
  } else if (err && (err.type === 'entity.parse.failed' || err instanceof SyntaxError)) {
    appErr = badRequest('请求体不是合法 JSON');
  } else if (err && err.code === 'ER_DUP_ENTRY') {
    
    appErr = conflict('内容已存在');
  } else if (err && err.code === 'ER_NO_SUCH_TABLE') {
    appErr = internal('数据库表不存在，请先执行 sql/schema.sql');
  } else {
    appErr = internal();
  }

  
  if (appErr.httpStatus >= 500) {
    logger.error(`${req.method} ${req.originalUrl} -> ${appErr.code}`, err);
  } else {
    logger.warn(`${req.method} ${req.originalUrl} -> ${appErr.code} ${appErr.message}`);
  }

  if (res.headersSent) return next(err);

  const body = {
    code: appErr.code,
    data: null,
    message: appErr.message,
    
    msg: appErr.message
  };
  if (appErr.details !== null && !configIsProd()) body.details = appErr.details;
  return res.status(appErr.httpStatus).json(body);
}

function configIsProd() {
  return String(process.env.NODE_ENV || '') === 'production';
}

module.exports = {
  ERROR_CODES,
  CODE_HTTP,
  DEFAULT_MESSAGES,
  AppError,
  badRequest,
  unauthorized,
  forbidden,
  notFound,
  conflict,
  rateLimited,
  payloadTooLarge,
  internal,
  musicNotConfigured,
  musicNotLoggedIn,
  musicLoginExpired,
  musicUpstreamFailed,
  musicQrExpired,
  aiNotConfigured,
  aiUpstreamFailed,
  apiNotFound,
  errorMiddleware
};
