/* store.js · 首屏聚合数据的极简发布订阅，组件只读不直接改状态 */

const state = {
  site: {},
  categories: [],
  tags: [],
  recent: [],
  route: { path: '/', layout: 'site' }
};

const listeners = new Set();

export function getState() {
  return state;
}

export function setState(patch) {
  Object.assign(state, patch || {});
  listeners.forEach((fn) => {
    try {
      fn(state);
    } catch (err) {
      // 单个订阅者出错不能拖垮其余组件
      console.error('[store] subscriber error', err);
    }
  });
}

export function subscribe(fn) {
  if (typeof fn !== 'function') return () => {};
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export default { getState, setState, subscribe };
