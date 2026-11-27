/* store.js · 首屏数据发布订阅 */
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
