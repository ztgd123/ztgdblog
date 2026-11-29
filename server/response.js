'use strict';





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
    
    msg: message || '请求失败'
  };
}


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
