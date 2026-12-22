
export class ApiError extends Error {
  constructor(code, message, status) {
    super(message || '请求失败');
    this.name = 'ApiError';
    this.code = code;
    this.status = status || 0;
  }
}

export async function request(path, options) {
  const opts = Object.assign({ credentials: 'same-origin' }, options || {});
  const headers = Object.assign({}, opts.headers || {});
  if (opts.body && typeof opts.body !== 'string' && !(opts.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(opts.body);
  }
  opts.headers = headers;

  let response;
  try {
    response = await fetch(path, opts);
  } catch (err) {
    throw new ApiError(50000, '网络异常，请稍后再试', 0);
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch (err) {
    throw new ApiError(50000, '服务器返回了无法解析的内容', response.status);
  }

  if (!payload || typeof payload.code !== 'number') {
    throw new ApiError(50000, '响应格式不正确', response.status);
  }
  if (payload.code !== 0) {
    throw new ApiError(payload.code, payload.message || payload.msg, response.status);
  }
  return payload.data;
}

let siteRequest = null;

export function get(path, params, signal) {
  if (path === '/api/site/config' && !params && !signal) {
    if (!siteRequest) {
      siteRequest = request(path, { method: 'GET' }).finally(() => { siteRequest = null; });
    }
    return siteRequest;
  }
  const query = params
    ? `?${Object.keys(params)
      .filter((key) => params[key] !== undefined && params[key] !== null && params[key] !== '')
      .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(params[key])}`)
      .join('&')}`
    : '';
  return request(`${path}${query}`, { method: 'GET', signal });
}

export function post(path, body) {
  return request(path, { method: 'POST', body });
}


export function put(path, body) {
  return request(path, { method: 'PUT', body });
}

export function del(path) {
  return request(path, { method: 'DELETE' });
}





export function upload(path, file, field) {
  const form = new FormData();
  form.append(field || 'file', file);
  return request(path, { method: 'POST', body: form });
}

export default { request, get, post, put, del, upload, ApiError };
