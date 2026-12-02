
import api from '../api.js';
import * as store from '../store.js';
import { escapeHtml } from '../dom.js';

const SDK_URL = 'https://api.tianditu.gov.cn/api?v=4.0&tk=';
const LOAD_TIMEOUT = 8000;
const DEFAULT_CENTER = [118.7969, 32.0603];
const DEFAULT_ZOOM = 4;
const MAX_AUTO_ZOOM = 14;
const VIEWPORT_PADDING = [40, 40, 40, 40];
const GRID_BASE_DEGREE = 8;
const GRID_MIN_ZOOM = 0;
const GRID_MAX_ZOOM = 20;
const CLUSTER_ZOOM_STEP = 2;
const MAX_POPUP_PHOTOS = 9;

const PIN_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="25" height="41" viewBox="0 0 25 41">'
  + '<path d="M12.5 40S23 24.5 23 14.5A10.5 10.5 0 1 0 2 14.5C2 24.5 12.5 40 12.5 40Z" fill="#b76b7c" stroke="#ffffff" stroke-width="2"/>'
  + '<circle cx="12.5" cy="14.5" r="4" fill="#ffffff"/></svg>';

const NO_KEY_TEXT = '地图尚未配置，请在后台「站点设置」中填写天地图密钥（tk）并配置域名白名单';
const SDK_FAIL_TEXT = '地图脚本加载失败，请稍后重试';
const LOAD_FAIL_TEXT = '足迹数据加载失败，请稍后重试';
const EMPTY_TEXT = '暂无足迹记录';

let sitePromise = null;
let sdkPromise = null;
let sdkTimer = null;

function siteConfig() {
  const current = store.getState();
  if (current && current.site && typeof current.site.tiandituTk === 'string') {
    return Promise.resolve(current.site);
  }
  if (!sitePromise) {
    sitePromise = api.get('/api/site/config')
      .then((data) => {
        const site = (data && data.site) || {};
        store.setState({ site });
        return site;
      })
      .catch(() => ({}))
      .then((site) => {
        sitePromise = null;
        return site;
      });
  }
  return sitePromise;
}

function sdkReady() {
  const T = typeof window !== 'undefined' ? window.T : null;
  return Boolean(T && T.Map && T.Marker && T.InfoWindow && T.LngLat);
}

function loadSdkOnce(tiandituTk) {
  if (sdkReady()) return Promise.resolve(window.T);
  if (!sdkPromise) {
    sdkPromise = new Promise((resolve, reject) => {
      let settled = false;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        if (sdkTimer) {
          clearTimeout(sdkTimer);
          sdkTimer = null;
        }
        if (ok && sdkReady()) resolve(window.T);
        else reject(new Error('天地图 SDK 未就绪'));
      };
      sdkTimer = setTimeout(() => finish(false), LOAD_TIMEOUT);
      const script = document.createElement('script');
      script.src = SDK_URL + encodeURIComponent(tiandituTk);
      script.async = true;
      script.onload = () => finish(true);
      script.onerror = () => finish(false);
      document.head.appendChild(script);
    }).then((T) => {
      sdkPromise = null;
      return T;
    }, (err) => {
      sdkPromise = null;
      throw err;
    });
  }
  return sdkPromise;
}

function validPoint(item) {
  if (!item) return null;
  const lat = Number(item.latitude);
  const lng = Number(item.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return [lng, lat];
}

function validItems(items) {
  const result = [];
  (items || []).forEach((item) => {
    const point = validPoint(item);
    if (point) result.push({ item, lng: point[0], lat: point[1] });
  });
  return result;
}

function gridSpan(zoom) {
  const level = Math.max(GRID_MIN_ZOOM, Math.min(GRID_MAX_ZOOM, Number(zoom) || DEFAULT_ZOOM));
  return GRID_BASE_DEGREE / Math.pow(2, level);
}

function clusterIcon(T, count) {
  if (typeof T.Icon !== 'function' || typeof T.Point !== 'function') return null;
  const size = count >= 100 ? 44 : 36;
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + size + '" height="' + size
    + '" viewBox="0 0 44 44">'
    + '<circle cx="22" cy="22" r="19" fill="#b76b7c" stroke="#ffffff" stroke-width="3"/>'
    + '<text x="22" y="28" text-anchor="middle" font-size="16" fill="#ffffff">' + count + '</text></svg>';
  const icon = new T.Icon({
    iconUrl: 'data:image/svg+xml,' + encodeURIComponent(svg),
    iconSize: new T.Point(size, size),
    iconAnchor: new T.Point(size / 2, size / 2)
  });
  icon.count = count;
  return icon;
}

function pointIcon(T) {
  if (typeof T.Icon !== 'function' || typeof T.Point !== 'function') return null;
  return new T.Icon({
    iconUrl: 'data:image/svg+xml,' + encodeURIComponent(PIN_SVG),
    iconSize: new T.Point(25, 41),
    iconAnchor: new T.Point(12, 41)
  });
}

const UPLOAD_PATH_RE = /^\/uploads\/[A-Za-z0-9_\-./%]+$/;

function isPhotoUrl(value) {
  const raw = String(value || '');
  if (raw.indexOf('/uploads/') === 0) {
    return raw.indexOf('..') === -1 && UPLOAD_PATH_RE.test(raw);
  }
  return /^https?:\/\//i.test(raw);
}

function popupHtml(item) {
  const title = `<h3 class="footprints-popup__title">${escapeHtml(item.placeName)}</h3>`;
  const meta = '<div class="footprints-popup__meta">'
    + `<span class="footprints-popup__date">${escapeHtml(item.visitMonth)}</span>`
    + (item.city ? `<span class="footprints-popup__city">${escapeHtml(item.city)}</span>` : '')
    + '</div>';
  const category = item.category
    ? `<div class="footprints-popup__meta"><span class="footprints-popup__tag">${escapeHtml(item.category)}</span></div>`
    : '';
  const photos = Array.isArray(item.photos) ? item.photos.filter(isPhotoUrl).slice(0, MAX_POPUP_PHOTOS) : [];
  const photosHtml = photos.length
    ? `<div class="footprints-popup__photos">${photos.map((url) => (
      `<img src="${escapeHtml(url)}" alt="" loading="lazy">`
    )).join('')}</div>`
    : '';
  const reason = item.reason
    ? `<p class="footprints-popup__reason">${escapeHtml(item.reason)}</p>`
    : '';
  return '<div class="footprints-popup">'
    + title + meta + category + photosHtml + reason
    + '</div>';
}

function placeholder(text) {
  return `<p class="footprints-placeholder">${escapeHtml(text)}</p>`;
}

export default function createFootprints() {
  let list = [];
  let tk = '';
  let loadError = false;
  let map = null;
  let infoWindow = null;
  let markers = [];
  let destroyed = false;
  let mounted = false;
  let currentT = null;
  let onZoomEnd = null;
  let generation = 0;
  let renderedZoom = -1;
  let suppressZoomRender = false;

  function setPlaceholder(text) {
    const host = document.querySelector('.footprints-map');
    if (host) host.innerHTML = placeholder(text);
  }

  function clearMarkers() {
    markers.forEach((entry) => {
      try {
        entry.marker.removeEventListener('click', entry.onClick);
        if (map && currentT) map.removeOverLay(entry.marker);
      } catch (err) {
        void 0;
      }
    });
    markers = [];
  }

  function viewportOf(T, points) {
    if (!points.length) {
      return { center: new T.LngLat(DEFAULT_CENTER[0], DEFAULT_CENTER[1]), zoom: DEFAULT_ZOOM };
    }
    if (map && typeof map.getViewport === 'function') {
      const target = map.getViewport(points);
      if (target && target.center) {
        const zoom = Number(target.zoom);
        if (Number.isFinite(zoom)) {
          return { center: target.center, zoom: Math.min(MAX_AUTO_ZOOM, zoom) };
        }
      }
    }
    let minLng = points[0].lng;
    let maxLng = points[0].lng;
    let minLat = points[0].lat;
    let maxLat = points[0].lat;
    points.forEach((point) => {
      if (point.lng < minLng) minLng = point.lng;
      if (point.lng > maxLng) maxLng = point.lng;
      if (point.lat < minLat) minLat = point.lat;
      if (point.lat > maxLat) maxLat = point.lat;
    });
    return {
      center: new T.LngLat((minLng + maxLng) / 2, (minLat + maxLat) / 2),
      zoom: DEFAULT_ZOOM
    };
  }

  function applyViewport(T, target, points, forceZoom) {
    renderedZoom = target.zoom;
    suppressZoomRender = true;
    try {
      if (!forceZoom && target.zoom < MAX_AUTO_ZOOM && points.length && typeof map.setViewport === 'function') {
        map.setViewport(points, { padding: VIEWPORT_PADDING });
      } else {
        map.centerAndZoom(target.center, target.zoom);
      }
    } finally {
      suppressZoomRender = false;
    }
    renderMarkers(T);
  }

  function addSingleMarker(T, entry) {
    const icon = pointIcon(T);
    const position = new T.LngLat(entry.lng, entry.lat);
    const marker = icon ? new T.Marker(position, { icon }) : new T.Marker(position);
    const onClick = () => {
      if (destroyed || !infoWindow) return;
      infoWindow.setContent(popupHtml(entry.item));
      marker.openInfoWindow(infoWindow);
    };
    marker.addEventListener('click', onClick);
    map.addOverLay(marker);
    markers.push({ marker, onClick });
  }

  function zoomToGroup(T, group) {
    const points = group.map((entry) => new T.LngLat(entry.lng, entry.lat));
    const currentZoom = map && typeof map.getZoom === 'function' ? Number(map.getZoom()) : DEFAULT_ZOOM;
    const safeZoom = Number.isFinite(currentZoom) ? currentZoom : DEFAULT_ZOOM;
    const target = viewportOf(T, points);
    const zoom = Math.min(MAX_AUTO_ZOOM, Math.max(target.zoom, safeZoom + CLUSTER_ZOOM_STEP));
    applyViewport(T, { center: target.center, zoom }, points, true);
  }

  function addClusterMarker(T, group) {
    let lngSum = 0;
    let latSum = 0;
    group.forEach((entry) => {
      lngSum += entry.lng;
      latSum += entry.lat;
    });
    const center = new T.LngLat(lngSum / group.length, latSum / group.length);
    const icon = clusterIcon(T, group.length);
    const marker = icon ? new T.Marker(center, { icon }) : new T.Marker(center);
    const onClick = () => {
      if (destroyed) return;
      zoomToGroup(T, group);
    };
    marker.addEventListener('click', onClick);
    map.addOverLay(marker);
    markers.push({ marker, onClick });
  }

  function renderMarkers(T) {
    clearMarkers();
    const entries = validItems(list);
    const zoom = map && typeof map.getZoom === 'function' ? Number(map.getZoom()) : DEFAULT_ZOOM;
    const span = gridSpan(zoom);
    renderedZoom = Number.isFinite(zoom) ? zoom : DEFAULT_ZOOM;
    const buckets = {};
    const keys = [];
    entries.forEach((entry) => {
      const key = Math.floor(entry.lng / span) + ':' + Math.floor(entry.lat / span);
      if (!buckets[key]) {
        buckets[key] = [];
        keys.push(key);
      }
      buckets[key].push(entry);
    });
    keys.forEach((key) => {
      const group = buckets[key];
      if (group.length === 1) addSingleMarker(T, group[0]);
      else addClusterMarker(T, group);
    });
  }

  function fitViewport(T) {
    const points = validItems(list).map((entry) => new T.LngLat(entry.lng, entry.lat));
    applyViewport(T, viewportOf(T, points), points);
  }

  async function initMap(token) {
    try {
      const T = await loadSdkOnce(tk);
      if (destroyed || token !== generation) return;
      const host = document.querySelector('.footprints-map');
      if (!host) return;
      host.innerHTML = '';
      currentT = T;
      map = new T.Map(host);
      infoWindow = new T.InfoWindow('', { offset: [0, -28] });
      fitViewport(T);
      if (typeof map.addEventListener === 'function') {
        onZoomEnd = () => {
          if (destroyed || suppressZoomRender || !map || typeof map.getZoom !== 'function') return;
          const zoom = Number(map.getZoom());
          if (!Number.isFinite(zoom) || Math.abs(zoom - renderedZoom) < 1) return;
          renderMarkers(T);
        };
        map.addEventListener('zoomend', onZoomEnd);
      }
      if (!list.length) {
        const tip = document.createElement('div');
        tip.className = 'footprints-empty';
        tip.textContent = EMPTY_TEXT;
        host.appendChild(tip);
      }
    } catch (err) {
      if (!destroyed) setPlaceholder(SDK_FAIL_TEXT);
    }
  }

  return {
    async render() {
      try {
        const site = await siteConfig();
        tk = site && typeof site.tiandituTk === 'string' ? site.tiandituTk : '';
      } catch (err) {
        tk = '';
      }
      try {
        const data = await api.get('/api/footprints/list');
        list = data && Array.isArray(data.list) ? data.list : [];
      } catch (err) {
        list = [];
        loadError = true;
      }
      const tip = loadError ? placeholder(LOAD_FAIL_TEXT) : '';
      return '<section class="footprints-view">'
        + '<h2 class="page-title">FOOTPRINTS</h2>'
        + '<p class="page-sub">足迹</p>'
        + tip
        + '<div class="footprints-map"></div>'
        + '</section>';
    },

    mount() {
      if (mounted) return;
      mounted = true;
      const token = ++generation;
      destroyed = false;
      if (!tk) {
        setPlaceholder(NO_KEY_TEXT);
        return;
      }
      initMap(token);
    },

    destroy() {
      generation += 1;
      destroyed = true;
      if (typeof window !== 'undefined' && window.T && map && infoWindow) {
        try {
          map.closeInfoWindow();
        } catch (err) {
          void 0;
        }
      }
      if (map && typeof map.removeEventListener === 'function' && onZoomEnd) {
        try {
          map.removeEventListener('zoomend', onZoomEnd);
        } catch (err) {
          void 0;
        }
      }
      onZoomEnd = null;
      clearMarkers();
      map = null;
      currentT = null;
      infoWindow = null;
      list = [];
      loadError = false;
    }
  };
}
