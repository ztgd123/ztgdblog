'use strict';

/**
 * 统一响应构造。所有 Route/Service 都通过这里返回，禁止直接 res.json({...})。
 * 契约：成功 {code:0,data,message:'ok'}；失败由 errors.errorMiddleware 负责。
 */
function ok(data) {
  return {
    code: 0,
    data: data === undefined ? null : data,
    message: 'ok'
  };
}

function fail(code, message, data) {
  return {
    code,
    data: data === undefined ? null : data,
    message: message || '请求失败',
    // 与 message 同值的兼容字段，见 errors.js 的说明
    msg: message || '请求失败'
  };
}

/** 分页固定结构 {list,total,page,pageSize,pages}；pages 至少为 1，避免空列表时前端算出 0 页 */
function paginate(list, total, page, pageSize) {
  const size = Math.max(1, Number(pageSize) || 1);
  return ok({
    list: Array.isArray(list) ? list : [],
    total: Number(total) || 0,
    page: Number(page) || 1,
    pageSize: size,
    pages: Math.max(1, Math.ceil((Number(total) || 0) / size))
  });
}

function sendOk(res, data, httpStatus) {
  return res.status(httpStatus || 200).json(ok(data));
}

function sendFail(res, code, message, httpStatus, data) {
  return res.status(httpStatus || 500).json(fail(code, message, data));
}

module.exports = { ok, fail, paginate, sendOk, sendFail };
