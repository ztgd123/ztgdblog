'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const SLASH = String.fromCharCode(47);

let passed = 0;
let failed = 0;

function section(title) {
  console.log(`\n=== ${title} ===`);
}

function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  [FAIL] ${name} :: ${err && err.message ? err.message : err}`);
  }
}

async function checkAsync(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  [FAIL] ${name} :: ${err && err.message ? err.message : err}`);
  }
}

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function eq(actual, expected, label) {
  assert.strictEqual(actual, expected, label);
}

function ok(value, label) {
  assert.ok(value, label);
}

function noComments(text) {
  const stripped = String(text).replace(/:\/\/[^\s"'<>)]*/g, '');
  const re = new RegExp('(^|[^\\w:' + SLASH + '\\\\])' + SLASH + SLASH
    + '|(^|[^\\w:*])' + SLASH + '\\*', 'g');
  return !re.test(stripped);
}

function loadService() {
  const dbCalls = [];
  const db = {
    query(sql, params) {
      dbCalls.push({ sql, params });
      return Promise.resolve([[], {}]);
    }
  };
  const errors = {
    badRequest(msg) { return new Error('BAD_REQUEST:' + msg); },
    notFound(msg) { return new Error('NOT_FOUND:' + msg); }
  };
  const sandbox = {
    require(name) {
      if (name === '../db') return db;
      if (name === '../errors') return errors;
      return {};
    },
    module: { exports: {} },
    URL,
    Number,
    String,
    Array,
    JSON,
    Date,
    Math,
    process: { env: {} },
    Boolean,
    Object,
    isNaN
  };
  sandbox.exports = sandbox.module.exports;
  vm.runInNewContext(read('server/services/footprintService.js'), sandbox, { filename: 'footprintService.js' });
  return { svc: sandbox.module.exports, dbCalls };
}

const FILES = [
  'sql/migrations/2026-12-02-footprints.sql',
  'server/services/footprintService.js',
  'server/routes/footprints.js',
  'assets/js/views/footprints.js'
];

section('A. 文件与迁移结构');

check('A1 四个新增文件都存在', () => {
  FILES.forEach((f) => ok(fs.existsSync(path.join(ROOT, f)), f + ' 不存在'));
});

check('A2 迁移 CREATE TABLE IF NOT EXISTS footprint 且字段齐全', () => {
  const sql = read('sql/migrations/2026-12-02-footprints.sql');
  ok(/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+footprint/i.test(sql));
  ['place_name', 'visit_date', 'city', 'category', 'photos', 'reason',
    'latitude', 'longitude', 'sort_order', 'created_at', 'updated_at'].forEach((col) => {
    ok(sql.includes(col), '缺列 ' + col);
  });
  ok(/UNIQUE|PRIMARY KEY|KEY\s+idx_sort_date/i.test(sql));
});

check('A3 迁移用 INSERT IGNORE 写入两项配置且 tk 为空', () => {
  const sql = read('sql/migrations/2026-12-02-footprints.sql');
  ok(/INSERT\s+IGNORE\s+INTO\s+config/i.test(sql));
  ok(sql.includes("'tiandituTk'") && sql.includes("''"), 'tiandituTk 未留空');
  ok(sql.includes("'footprintCategories'"));
});

check('A4 schema.sql 与迁移同表结构', () => {
  const schema = read('sql/schema.sql');
  ok(/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+footprint/i.test(schema));
  ['place_name', 'latitude', 'longitude', 'idx_sort_date'].forEach((col) => ok(schema.includes(col)));
});

check('A5 seed.sql 补了两项配置且 tk 空占位', () => {
  const seed = read('sql/seed.sql');
  ok(seed.includes("('tiandituTk'") && seed.includes("('footprintCategories'"));
});

check('A6 旧域名修正 SQL 只替换旧域名的站内上传路径', () => {
  const sql = read('sql/migrations/2026-12-02-footprint-photo-domain.sql');
  const flat = sql.replace(/\s+/g, ' ');
  ok(/UPDATE footprint SET photos = REGEXP_REPLACE\(/i.test(flat));
  ok(sql.includes('https?://linshi[.]ztgdblog[.]icu/uploads/'));
  ok(sql.includes("'/uploads/'"));
  ok(/WHERE photos LIKE/i.test(sql));
  ok(!/\bREPLACE\s*\(\s*photos\s*,/i.test(sql), '不能用全局 REPLACE 误伤外部 URL');
  ok(sql.indexOf('REGEXP_REPLACE') < sql.indexOf('SELECT id, photos'), '复核查询应在 UPDATE 之后');
});

check('A7 旧域名替换语义模拟：幂等且不误伤外部图床', () => {
  const pattern = /https?:\/\/linshi[.]ztgdblog[.]icu\/uploads\//gi;
  const fix = (text) => String(text).replace(pattern, '/uploads/');
  const sample = JSON.stringify([
    'https://linshi.ztgdblog.icu/uploads/footprints/a.jpg',
    'https://cdn.example.com/pic.jpg',
    'http://linshi.ztgdblog.icu/uploads/b.png'
  ]);
  const once = fix(sample);
  ok(once.includes('"/uploads/footprints/a.jpg"'));
  ok(once.includes('"/uploads/b.png"'));
  ok(once.includes('https://cdn.example.com/pic.jpg'));
  eq(fix(once), once, '重复执行不应再次改动');
});

section('B. 坐标 / 日期 / 照片校验（真实 service）');

check('B1 validLat 边界与非法值', () => {
  const { svc } = loadService();
  ok(svc.validLat(0) && svc.validLat(90) && svc.validLat(-90));
  ok(!svc.validLat(90.1) && !svc.validLat(-90.1));
  ok(!svc.validLat('abc') && !svc.validLat('') && !svc.validLat(NaN));
});

check('B2 validLng 边界与非法值', () => {
  const { svc } = loadService();
  ok(svc.validLng(0) && svc.validLng(180) && svc.validLng(-180));
  ok(!svc.validLng(180.1) && !svc.validLng(-180.1));
  ok(!svc.validLng('x') && !svc.validLng(null));
});

check('B3 validDate 拒绝不存在日期与格式错误', () => {
  const { svc } = loadService();
  ok(svc.validDate('2026-02-28'));
  ok(!svc.validDate('2026-02-30'));
  ok(!svc.validDate('2026/02/28'));
  ok(!svc.validDate('2026-13-01'));
  ok(!svc.validDate('abcd-ef-gh'));
  ok(!svc.validDate(''));
});

check('B4 normalizePhotoUrl 保留站内相对路径与 http(s) 绝对地址', () => {
  const { svc } = loadService();
  eq(svc.normalizePhotoUrl('/uploads/footprints/a.jpg'), '/uploads/footprints/a.jpg');
  ok(!svc.normalizePhotoUrl('/uploads/footprints/a.jpg').startsWith('http'));
  eq(svc.normalizePhotoUrl('https://a.example/x.jpg'), 'https://a.example/x.jpg');
  eq(svc.normalizePhotoUrl('http://a.example/x.jpg'), 'http://a.example/x.jpg');
  eq(svc.normalizePhotoUrl('javascript:alert(1)'), '');
  eq(svc.normalizePhotoUrl('data:image/png;base64,xx'), '');
  eq(svc.normalizePhotoUrl('/private/x.jpg'), '');
  eq(svc.normalizePhotoUrl('//cdn.example/x.jpg'), '');
  eq(svc.normalizePhotoUrl('/uploads/../private/x.jpg'), '');
  eq(svc.normalizePhotoUrl('ftp://a.example/x'), '');
  eq(svc.normalizePhotoUrl(''), '');
});

check('B5 parsePhotos 兼容数组 / JSON 字符串 / 坏值', () => {
  const { svc } = loadService();
  eq(svc.parsePhotos(['a'])[0], 'a');
  eq(svc.parsePhotos('["a","b"]').length, 2);
  eq(svc.parsePhotos('bad').length, 0);
  eq(svc.parsePhotos(null).length, 0);
});

check('B6 normalize 拒绝非法坐标与空地点名', () => {
  const { svc } = loadService();
  const base = { placeName: '西安城墙', visitDate: '2026-04-12', latitude: 34.26, longitude: 108.94 };
  assert.throws(() => svc.normalize(Object.assign({}, base, { placeName: '' })), /地点名/);
  assert.throws(() => svc.normalize(Object.assign({}, base, { latitude: 91 })), /纬度/);
  assert.throws(() => svc.normalize(Object.assign({}, base, { longitude: -181 })), /经度/);
  assert.throws(() => svc.normalize(Object.assign({}, base, { visitDate: '2026-02-30' })), /时间/);
  assert.throws(() => svc.normalize(Object.assign({}, base, { latitude: '34.12345678' })), /纬度/);
});

check('B7 normalize 拒绝危险照片并限制数量', () => {
  const { svc } = loadService();
  const base = { placeName: 'A', visitDate: '2026-01-01', latitude: 1, longitude: 1 };
  assert.throws(() => svc.normalize(Object.assign({}, base, { photos: ['javascript:alert(1)'] })), /照片/);
  const many = [];
  for (let i = 0; i < 13; i += 1) many.push('https://a.example/' + i + '.jpg');
  assert.throws(() => svc.normalize(Object.assign({}, base, { photos: many })), /12/);
});

check('B8 toDto 生成 visitMonth 且过滤坏照片', () => {
  const { svc } = loadService();
  const dto = svc.toDto({
    id: 3, place_name: 'x', visit_date: '2026-04-12', city: '西安', category: '旅行',
    photos: JSON.stringify(['javascript:evil()', 'https://ok.example/a.jpg']),
    reason: 'r', latitude: 34.2, longitude: 108.9, sort_order: 2
  }, 'public');
  eq(dto.visitMonth, '2026.04');
  eq(dto.photos.length, 1);
  eq(dto.photos[0], 'https://ok.example/a.jpg');
  eq(dto.sortOrder, 2);
});

check('B9 listPublic SQL 过滤坐标且 LIMIT 500', () => {
  const { svc } = loadService();
  ok(svc.LIST_SQL.includes('latitude BETWEEN -90 AND 90'));
  ok(svc.LIST_SQL.includes('longitude BETWEEN -180 AND 180'));
  ok(svc.LIST_SQL.includes('LIMIT 500'));
  ok(svc.LIST_SQL.includes('ORDER BY sort_order ASC, visit_date DESC'));
});

check('B10 normalize 入库照片保持相对路径且不依赖 SITE_URL', () => {
  const { svc } = loadService();
  const item = svc.normalize({
    placeName: 'A', visitDate: '2026-01-01', latitude: 1, longitude: 1,
    photos: ['/uploads/footprints/a.jpg', 'https://ok.example/b.jpg']
  });
  eq(item.photos, JSON.stringify(['/uploads/footprints/a.jpg', 'https://ok.example/b.jpg']));
  ok(!read('server/services/footprintService.js').includes('SITE_URL'));
});

check('B11 toDto 输出站内照片相对路径且保留外部绝对 URL', () => {
  const { svc } = loadService();
  const dto = svc.toDto({
    id: 1, place_name: 'x', visit_date: '2026-04-12',
    photos: JSON.stringify([
      '/uploads/footprints/a.jpg', 'https://ok.example/a.jpg', 'javascript:evil()'
    ]),
    latitude: 1, longitude: 1
  }, 'public');
  eq(dto.photos.length, 2);
  eq(dto.photos[0], '/uploads/footprints/a.jpg');
  eq(dto.photos[1], 'https://ok.example/a.jpg');
});

section('C. 后端接线与安全');

check('C1 公开路由只注册 GET /list 且不鉴权', () => {
  const route = read('server/routes/footprints.js');
  ok(/router\.get\('\/list'/.test(route));
  ok(!route.includes('requireAuth'));
  ok(route.includes("require('../services/footprintService')"));
});

check('C2 index.js 挂载公开路由与 service require', () => {
  const idx = read('server/routes/index.js');
  ok(idx.includes("require('./footprints')"));
  ok(idx.includes("router.use('/footprints', footprints)"));
});

check('C3 site.js DEFAULTS 含 tiandituTk 走白名单', () => {
  const site = read('server/routes/site.js');
  ok(site.includes("tiandituTk: ''"));
  ok(/PUBLIC_SITE_KEYS\s*=\s*Object\.freeze\(new Set\(Object\.keys\(DEFAULTS\)\)\)/.test(site));
  ok(!/isSensitiveKey\([^)]*tiandituTk/.test(site));
});

check('C4 admin.js 五条 CRUD 路由 + 备份表', () => {
  const admin = read('server/routes/admin.js');
  ["/footprints'", "/footprints/:id'"].forEach((p) => ok(admin.includes(p)));
  ok((admin.match(/router\.(get|post|put|delete)\('\/footprints/g) || []).length >= 5);
  ok(admin.includes("require('../services/footprintService')"));
  ok(/BACKUP_TABLES\s*=.*'footprint'/.test(admin));
});

check('C5 legacy 直访白名单含 /footprints', () => {
  const legacy = read('server/middleware/legacy.js');
  ok(/STATIC_PREFIXES\s*=\s*\[[\s\S]*?'\/footprints'/.test(legacy));
});

check('C6 仓库无真实 tk 密钥字面量', () => {
  const files = ['sql/seed.sql', 'sql/migrations/2026-12-02-footprints.sql',
    'server/routes/site.js', 'assets/js/views/footprints.js'];
  files.forEach((f) => {
    const body = read(f);
    ok(!/tk=[A-Za-z0-9]{8,}/.test(body), f + ' 含疑似真实 tk');
  });
});

section('D. 前台地图视图');

check('D1 天地图 CDN 与 tk 占位拼接', () => {
  const view = read('assets/js/views/footprints.js');
  ok(view.includes('https://api.tianditu.gov.cn/api?v=4.0&tk='));
  ok(!/tk=[A-Za-z0-9]{8,}/.test(view));
});

check('D2 key 未配置时不加载 SDK 且占位文案精确', () => {
  const view = read('assets/js/views/footprints.js');
  ok(view.includes('地图尚未配置，请在后台「站点设置」中填写天地图密钥（tk）并配置域名白名单'));
  ok(/if\s*\(!tk\)[\s\S]{0,200}setPlaceholder\(NO_KEY_TEXT\)/.test(view));
});

check('D3 SDK 8 秒超时与加载失败降级', () => {
  const view = read('assets/js/views/footprints.js');
  ok(view.includes('LOAD_TIMEOUT = 8000'));
  ok(view.includes('地图脚本加载失败，请稍后重试'));
  ok(/script\.onerror/.test(view) && /setTimeout\(\(\) => finish\(false\)/.test(view));
});

check('D4 T.Map / Marker / InfoWindow / LngLat 校验齐全', () => {
  const view = read('assets/js/views/footprints.js');
  ok(view.includes('T.Map') && view.includes('T.Marker') && view.includes('T.InfoWindow') && view.includes('T.LngLat'));
});

check('D5 经度在前打点且默认中心江苏省 zoom 4', () => {
  const view = read('assets/js/views/footprints.js');
  ok(view.includes('new T.LngLat(entry.lng, entry.lat)'));
  ok(view.includes('return [lng, lat]'));
  ok(view.includes('DEFAULT_CENTER = [118.7969, 32.0603]'));
  ok(view.includes('DEFAULT_ZOOM = 4'));
});

check('D6 弹窗内容顺序与字段转义', () => {
  const view = read('assets/js/views/footprints.js');
  const idxTitle = view.indexOf('footprints-popup__title');
  const idxTime = view.indexOf('footprints-popup__date');
  const idxTag = view.indexOf('footprints-popup__tag');
  const idxPhoto = view.indexOf('footprints-popup__photos');
  const idxReason = view.indexOf('footprints-popup__reason');
  ok(idxTitle < idxTime && idxTime < idxTag && idxTag < idxPhoto && idxPhoto < idxReason);
  ok(/escapeHtml\(item\.placeName\)/.test(view));
  ok(/escapeHtml\(item\.reason\)/.test(view));
  ok(/escapeHtml\(item\.city\)/.test(view));
});

check('D7 照片 URL 白名单与最多 9 张', () => {
  const view = read('assets/js/views/footprints.js');
  ok(view.includes('MAX_POPUP_PHOTOS = 9'));
  ok(/\^https\?:\\\/\\\/i/.test(view) || view.includes('^https?:\\/\\/'));
  ok(/filter\(isPhotoUrl\)/.test(view));
  const isPhotoBody = view.slice(view.indexOf('function isPhotoUrl'), view.indexOf('function popupHtml'));
  ok(isPhotoBody.includes("'/uploads/'"));
  ok(!isPhotoBody.includes('SITE_URL'));
});

check('D8 destroy 清理 marker、监听并阻断过期实例', () => {
  const view = read('assets/js/views/footprints.js');
  ['clearTimeout', 'generation += 1', 'closeInfoWindow', 'removeEventListener', 'removeOverLay'].forEach((kw) => {
    ok(view.includes(kw), '缺清理 ' + kw);
  });
});

check('D9 无统计数字 / 无文章链接 / 无分类筛选', () => {
  const view = read('assets/js/views/footprints.js');
  ok(!/统计|stat-grid|articleUrl|linkUrl|筛选|filter-bar/.test(view));
});

check('D10 站点配置 Promise 去重', () => {
  const view = read('assets/js/views/footprints.js');
  ok(view.includes('sitePromise'));
  ok(view.includes("api.get('/api/site/config')"));
});

section('G. 自动缩放静态断言');

check('G1 setViewport 接收合法点位数组与 padding', () => {
  const view = read('assets/js/views/footprints.js');
  ok(/map\.setViewport\(points,\s*\{ padding: VIEWPORT_PADDING \}\)/.test(view));
  ok(view.includes('const VIEWPORT_PADDING = [40, 40, 40, 40]'));
  ok(view.includes('new T.LngLat(entry.lng, entry.lat)'));
});

check('G2 MAX_AUTO_ZOOM 阈值与 getZoom 收敛', () => {
  const view = read('assets/js/views/footprints.js');
  ok(view.includes('const MAX_AUTO_ZOOM = 14'));
  ok(view.includes('Math.min(MAX_AUTO_ZOOM, zoom)'));
  ok(view.includes('safeZoom + CLUSTER_ZOOM_STEP'));
});

check('G3 无合法点位回退默认中心与缩放', () => {
  const view = read('assets/js/views/footprints.js');
  ok(view.includes('new T.LngLat(DEFAULT_CENTER[0], DEFAULT_CENTER[1]), zoom: DEFAULT_ZOOM'));
  ok(/if \(!points\.length\)[\s\S]{0,160}DEFAULT_CENTER\[0\]/.test(view));
});

check('G4 validPoint 纯函数被两处复用且保留经纬度顺序', () => {
  const view = read('assets/js/views/footprints.js');
  ok(/function validPoint\(item\)/.test(view));
  eq((view.match(/validPoint\(/g) || []).length, 2);
  ok(view.includes('return [lng, lat]'));
  ok(/if \(!Number\.isFinite\(lat\) \|\| !Number\.isFinite\(lng\)\) return null;/.test(view));
  const validBody = view.slice(view.indexOf('function validItems'), view.indexOf('function gridSpan'));
  const fitBody = view.slice(view.indexOf('function fitViewport'), view.indexOf('async function initMap'));
  ok(validBody.includes('validPoint(item)'));
  ok(fitBody.includes('validItems(list)'));
  ok(view.slice(view.indexOf('function renderMarkers'), view.indexOf('function fitViewport')).includes('validItems(list)'));
});

check('G5 自动缩放不改变 key 降级与销毁清理', () => {
  const view = read('assets/js/views/footprints.js');
  ok(/if \(!tk\)[\s\S]{0,200}setPlaceholder\(NO_KEY_TEXT\)/.test(view));
  ['clearTimeout', 'generation += 1', 'closeInfoWindow', 'removeEventListener', 'removeOverLay'].forEach((kw) => {
    ok(view.includes(kw), '缺清理 ' + kw);
  });
});

section('I. 网格聚合静态断言');

check('I1 网格分桶随 zoom 变化且无第三方依赖', () => {
  const view = read('assets/js/views/footprints.js');
  ok(view.includes('const GRID_BASE_DEGREE = 8'));
  ok(view.includes('function gridSpan(zoom)'));
  ok(view.includes('GRID_BASE_DEGREE / Math.pow(2, level)'));
  ok(/Math\.floor\(entry\.lng \/ span\) \+ ':' \+ Math\.floor\(entry\.lat \/ span\)/.test(view));
  ok(!/MarkerCluster/.test(view));
});

check('I2 聚合标记显示数量且使用内联 SVG 图标', () => {
  const view = read('assets/js/views/footprints.js');
  ok(view.includes('function clusterIcon(T, count)'));
  ok(view.includes("'data:image/svg+xml,' + encodeURIComponent(svg)"));
  ok(view.includes('icon.count = count'));
  ok(/new T\.Marker\(center, \{ icon \}\)/.test(view));
  ok(/if \(group\.length === 1\) addSingleMarker\(T, group\[0\]\)/.test(view));
});

check('I3 点击聚合放大视野并受 MAX_AUTO_ZOOM 约束', () => {
  const view = read('assets/js/views/footprints.js');
  ok(view.includes('function zoomToGroup(T, group)'));
  ok(view.includes('applyViewport(T, { center: target.center, zoom }, points, true)'));
  ok(view.includes('Math.min(MAX_AUTO_ZOOM, Math.max(target.zoom, safeZoom + CLUSTER_ZOOM_STEP))'));
  ok(view.includes('safeZoom + CLUSTER_ZOOM_STEP'));
  ok(!view.includes('nextZoom > MAX_AUTO_ZOOM'));
});

check('I4 zoomend 按阈值重分桶且主动渲染一次', () => {
  const view = read('assets/js/views/footprints.js');
  ok(view.includes('function fitViewport(T)'));
  ok(view.includes("map.addEventListener('zoomend', onZoomEnd)"));
  ok(/onZoomEnd = \(\) => \{[\s\S]{0,320}renderMarkers\(T\)/.test(view));
});

check('I5 destroy 解绑 zoom 监听并清理聚合标记', () => {
  const view = read('assets/js/views/footprints.js');
  ok(view.includes("map.removeEventListener('zoomend', onZoomEnd)"));
  ok(view.includes('function clearMarkers()'));
  ok(view.includes('onZoomEnd = null'));
  ok(view.slice(view.indexOf('destroy()')).includes('clearMarkers()'));
});

section('J. 调用次数优化静态断言');

check('J1 SDK 注入提升为模块级单例 promise', () => {
  const view = read('assets/js/views/footprints.js');
  ok(view.includes('let sdkPromise = null'));
  ok(view.includes('let sdkTimer = null'));
  ok(view.includes('function loadSdkOnce(tiandituTk)'));
  ok(view.includes('if (sdkReady()) return Promise.resolve(window.T)'));
  ok(!/function loadSdk\(/.test(view));
});

check('J2 单点图标为内联 SVG 且不请求天地图默认图标', () => {
  const view = read('assets/js/views/footprints.js');
  ok(view.includes('function pointIcon(T)'));
  ok(view.includes("iconUrl: 'data:image/svg+xml,' + encodeURIComponent(PIN_SVG)"));
  ok(view.includes('const PIN_SVG ='));
  ok(!view.includes('marker-icon.png'));
  ok(!view.includes('marker-shadow.png'));
  ok(view.includes('icon ? new T.Marker(position, { icon }) : new T.Marker(position)'));
});

check('J3 zoomend 不再直连全量重绘并带阈值抑制', () => {
  const view = read('assets/js/views/footprints.js');
  ok(view.includes('let suppressZoomRender = false'));
  ok(view.includes('if (destroyed || suppressZoomRender || !map || typeof map.getZoom !== \'function\') return;'));
  ok(view.includes('Math.abs(zoom - renderedZoom) < 1'));
  ok(view.includes('renderedZoom = target.zoom'));
});

check('J4 视野一次算好并 clamp 14 且不再连发两次', () => {
  const view = read('assets/js/views/footprints.js');
  ok(view.includes('function viewportOf(T, points)'));
  ok(view.includes('function applyViewport(T, target, points, forceZoom)'));
  ok(view.includes('Math.min(MAX_AUTO_ZOOM, zoom)'));
  ok(view.includes('applyViewport(T, { center: target.center, zoom }, points, true)'));
  ok(!view.includes('map.setViewport(points, { padding: VIEWPORT_PADDING });\n    const nextZoom'));
});

check('J5 generation 计数阻断 destroy 后过期 mount', () => {
  const view = read('assets/js/views/footprints.js');
  ok(view.includes('let generation = 0'));
  ok(view.includes('let mounted = false'));
  ok(view.includes('if (mounted) return;'));
  ok(view.includes('const token = ++generation;'));
  ok(view.includes('if (destroyed || token !== generation) return;'));
});

check('J6 未引入模块级共享 map 实例', () => {
  const view = read('assets/js/views/footprints.js');
  eq((view.match(/new T\.Map\(/g) || []).length, 1);
  ok(!/let\s+sharedMap|let\s+globalMap/.test(view));
});

section('E. 路由、菜单与后台');

check('E1 main.js 注册 /footprints', () => {
  const main = read('assets/js/main.js');
  ok(main.includes("createFootprints from './views/footprints.js'"));
  ok(main.includes("router.register('/footprints', createFootprints, 'site')"));
});

check('E2 菜单精确一项「足迹」且唯一入口', () => {
  const menu = read('assets/js/components/menu.js');
  eq((menu.match(/label: '足迹'/g) || []).length, 1);
  ok(menu.includes("{ label: '足迹', url: '/footprints' }"));
  const other = ['assets/js/components/leftnav.js', 'assets/js/components/footer.js',
    'assets/js/views/home.js', 'assets/js/views/links.js', 'assets/js/views/friends.js'];
  other.forEach((f) => ok(!read(f).includes('/footprints'), f + ' 出现了额外入口'));
});

check('E3 后台菜单与路由注册与设置字段', () => {
  const admin = read('assets/js/admin.js');
  ok(admin.includes("href: '/admin/footprints'"));
  ok(admin.includes("adminRouter.register('/admin/footprints', guarded(createManage, 'footprints'), 'admin')"),
    '后台路由未注册，点击菜单会回退到仪表盘');
  const manage = read('assets/js/views/admin/manage.js');
  ok(manage.includes("key: 'tiandituTk'"));
  ok(manage.includes("key: 'footprintCategories'"));
  ok(manage.includes('https://console.tianditu.gov.cn/'));
  ok(manage.includes('域名白名单'));
});

check('E4 后台足迹分区 CRUD 与上传绑定', () => {
  const manage = read('assets/js/views/admin/manage.js');
  ["section === 'footprints'", 'footprintsHtml(data)', 'bindFootprints()',
    '/api/admin/footprints', "formData.append('dir', 'footprints')"].forEach((kw) => {
    ok(manage.includes(kw), '缺 ' + kw);
  });
});

section('F. 代码风格与依赖');

check('F1 新增与修改的 JS 零注释', () => {
  const files = [
    'assets/js/views/footprints.js', 'assets/js/main.js', 'assets/js/admin.js',
    'assets/js/components/menu.js', 'assets/js/views/admin/manage.js',
    'server/services/footprintService.js', 'server/routes/footprints.js',
    'server/routes/index.js', 'server/routes/site.js', 'server/routes/admin.js',
    'server/middleware/legacy.js'
  ];
  const dirty = files.filter((f) => !noComments(read(f)));
  assert.deepStrictEqual(dirty, [], '这些文件含注释: ' + dirty.join(', '));
});

check('F2 迁移 SQL 零注释', () => {
  ok(noComments(read('sql/migrations/2026-12-02-footprints.sql')));
});

check('F3 Node16 禁用 API 扫描', () => {
  const files = ['assets/js/views/footprints.js', 'server/services/footprintService.js', 'server/routes/footprints.js'];
  files.forEach((f) => {
    const body = read(f);
    ok(!/\?\./.test(body), f + ' 含可选链');
    ok(!/\?\?/.test(body), f + ' 含空值合并');
    ok(!/\.at\(/.test(body), f + ' 含 .at()');
    ok(!/\bfetch\s*\(/.test(body), f + ' 含 fetch');
  });
});

check('F4 package.json 未新增依赖', () => {
  const pkg = JSON.parse(read('package.json'));
  ok(!pkg.dependencies || !pkg.dependencies['tianditu']);
  ok(!pkg.dependencies || !pkg.dependencies['@turf/turf']);
  ok(!Object.keys(pkg.dependencies || {}).some((k) => /leaflet|amap|gaode/i.test(k)));
});

check('F5 服务端 CJS / 前端 ESM 语法', () => {
  const { spawnSync } = require('child_process');
  const cjs = ['server/services/footprintService.js', 'server/routes/footprints.js',
    'server/routes/index.js', 'server/routes/admin.js', 'server/routes/site.js', 'server/middleware/legacy.js'];
  cjs.forEach((f) => {
    const r = spawnSync(process.execPath, ['--check', path.join(ROOT, f)], { encoding: 'utf8' });
    eq(r.status, 0, f + ' CJS 语法错误');
  });
});

function escapeForTest(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function makeNode(tag) {
  const node = {
    tagName: String(tag || '').toUpperCase(),
    children: [],
    parentNode: null,
    attrs: {},
    listeners: {},
    style: {},
    className: '',
    textValue: '',
    htmlValue: '',
    appendChild(child) {
      this.children.push(child);
      child.parentNode = this;
      return child;
    },
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) this.children.splice(idx, 1);
      child.parentNode = null;
      return child;
    },
    addEventListener(type, fn) {
      if (!this.listeners[type]) this.listeners[type] = [];
      this.listeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      const list = this.listeners[type] || [];
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    setAttribute(key, value) { this.attrs[key] = String(value); },
    getAttribute(key) { return this.attrs[key] === undefined ? null : this.attrs[key]; },
    get textContent() { return this.textValue; },
    set textContent(value) {
      this.textValue = String(value === null || value === undefined ? '' : value);
      this.children = [];
    },
    get innerHTML() { return this.htmlValue; },
    set innerHTML(value) {
      this.htmlValue = String(value === null || value === undefined ? '' : value);
      this.children = [];
    }
  };
  return node;
}

function makeFakeT(initialZoom, viewportZoom) {
  const calls = {
    lnglats: [], markers: [], overlays: [], removed: [], viewport: [],
    viewportOptions: null, centers: [], zoom: Number(initialZoom) || 4,
    popups: [], closed: 0, icons: [], maps: [], viewportTargets: []
  };

  function LngLat(lng, lat) {
    this.lng = Number(lng);
    this.lat = Number(lat);
    calls.lnglats.push([this.lng, this.lat]);
  }

  function Icon(options) {
    this.iconUrl = options.iconUrl;
    this.iconSize = options.iconSize;
    this.iconAnchor = options.iconAnchor;
    calls.icons.push(this);
  }

  function Point(x, y) {
    this.x = Number(x);
    this.y = Number(y);
  }

  function Marker(pos, options) {
    this.pos = pos;
    this.options = options || {};
    this.listeners = {};
    this.opened = [];
    this.addEventListener = (type, fn) => {
      if (!this.listeners[type]) this.listeners[type] = [];
      this.listeners[type].push(fn);
    };
    this.removeEventListener = (type, fn) => {
      const list = this.listeners[type] || [];
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    };
    this.openInfoWindow = (win) => {
      this.opened.push(win);
      calls.popups.push(win.html);
    };
    calls.markers.push(this);
  }

  function InfoWindow(html) {
    this.html = html;
    this.setContent = (value) => { this.html = String(value === null || value === undefined ? '' : value); };
  }

  function Map(host) {
    this.host = host;
    this.listeners = {};
    this.addEventListener = (type, fn) => {
      if (!this.listeners[type]) this.listeners[type] = [];
      this.listeners[type].push(fn);
    };
    this.removeEventListener = (type, fn) => {
      const list = this.listeners[type] || [];
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    };
    calls.maps.push(this);
    const fireZoomEnd = () => {
      (this.listeners.zoomend || []).forEach((fn) => fn());
    };
    this.centerAndZoom = (pos, zoom) => {
      calls.centers.push([pos.lng, pos.lat, Number(zoom)]);
      const before = calls.zoom;
      calls.zoom = Number(zoom);
      if (calls.zoom !== before) fireZoomEnd();
    };
    this.addOverLay = (marker) => { calls.overlays.push(marker); };
    this.removeOverLay = (marker) => { calls.removed.push(marker); };
    this.closeInfoWindow = () => { calls.closed += 1; };
    this.setViewport = (points, options) => {
      calls.viewport = points.map((point) => [point.lng, point.lat]);
      calls.viewportOptions = options;
      const before = calls.zoom;
      if (typeof viewportZoom === 'number') calls.zoom = viewportZoom;
      if (calls.zoom !== before) fireZoomEnd();
    };
    this.getViewport = (points) => {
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
      const spread = (maxLng - minLng) + (maxLat - minLat);
      const zoom = points.length === 1 ? 18 : (spread > 1 ? 5 : 6);
      const center = new LngLat((minLng + maxLng) / 2, (minLat + maxLat) / 2);
      calls.viewportTargets.push({ center, zoom });
      return { center, zoom };
    };
    this.getZoom = () => calls.zoom;
  }

  return { T: { Map, Marker, InfoWindow, LngLat, Icon, Point }, calls };
}

function createViewHarness(options) {
  const cfg = options || {};
  const head = makeNode('head');
  const mapHost = makeNode('div');
  const timerFns = [];
  const windowStub = { T: cfg.T || null };
  const apiStub = {
    get(requestPath) {
      if (String(requestPath).indexOf('/api/site/config') >= 0) {
        return Promise.resolve({ site: { tiandituTk: cfg.tk || '' } });
      }
      return Promise.resolve({ list: cfg.list || [] });
    }
  };
  const storeStub = {
    getState() { return { site: {} }; },
    setState() {}
  };
  const documentStub = {
    head,
    documentElement: head,
    body: head,
    createElement(tag) { return makeNode(tag); },
    getElementById() { return null; },
    querySelector(selector) { return selector === '.footprints-map' ? mapHost : null; }
  };
  const sandbox = {
    module: { exports: {} },
    api: apiStub,
    store: storeStub,
    escapeHtml: escapeForTest,
    document: documentStub,
    window: windowStub,
    setTimeout: cfg.captureTimer
      ? (fn) => { timerFns.push(fn); return timerFns.length; }
      : setTimeout,
    clearTimeout: cfg.captureTimer ? () => {} : clearTimeout,
    encodeURIComponent,
    Promise,
    Number,
    String,
    Array,
    Object,
    Boolean,
    Error,
    Math,
    Date,
    JSON,
    RegExp
  };
  sandbox.exports = sandbox.module.exports;
  const source = read('assets/js/views/footprints.js')
    .replace(/^import[^\n]*\n/gm, '')
    .replace('export default function createFootprints', 'function createFootprints')
    + '\nmodule.exports = { createFootprints };';
  vm.runInNewContext(source, sandbox, { filename: 'footprints-view.js' });
  return {
    view: sandbox.module.exports.createFootprints(),
    factory: sandbox.module.exports.createFootprints,
    head,
    mapHost,
    windowStub,
    timerFns
  };
}

function clusterMarkers(sdk) {
  return sdk.calls.markers.filter((marker) => (
    sdk.calls.removed.indexOf(marker) < 0 && marker.options && marker.options.icon
      && typeof marker.options.icon.count === 'number'
  ));
}

function flush() {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

async function asyncChecks() {
  section('H. mock 天地图端到端');

  await checkAsync('H1 三点自动 setViewport 且坐标顺序正确', async () => {
    const sdk = makeFakeT(4, 5);
    const harness = createViewHarness({
      tk: 'test-key',
      T: sdk.T,
      list: [
        { placeName: '西安', latitude: 34.26, longitude: 108.94 },
        { placeName: '上海', latitude: 31.23, longitude: 121.47 },
        { placeName: '北京', latitude: 39.9, longitude: 116.4 },
        { placeName: '坏点', latitude: 'x', longitude: 999 }
      ]
    });
    await harness.view.render();
    harness.view.mount();
    await flush();
    eq(sdk.calls.viewport.length, 3);
    eq(sdk.calls.viewport.map((pair) => pair.join(',')).join('|'),
      '108.94,34.26|121.47,31.23|116.4,39.9');
    eq(sdk.calls.viewportOptions.padding.join(','), '40,40,40,40');
    eq(sdk.calls.centers.length, 0);
    eq(sdk.calls.markers.length, 3);
    eq(sdk.calls.icons.length, 3);
    ok(sdk.calls.icons.every((icon) => icon.iconUrl.indexOf('data:image/svg+xml,') === 0));
    harness.view.destroy();
  });

  await checkAsync('H2 空列表回退默认视角并提示暂无足迹', async () => {
    const sdk = makeFakeT(4, 5);
    const harness = createViewHarness({ tk: 'test-key', T: sdk.T, list: [] });
    await harness.view.render();
    harness.view.mount();
    await flush();
    eq(sdk.calls.viewport.length, 0);
    eq(sdk.calls.centers.length, 1);
    eq(sdk.calls.centers[0].join(','), '118.7969,32.0603,4');
    ok(harness.mapHost.children.some((node) => node.textContent === '暂无足迹记录'));
    harness.view.destroy();
  });

  await checkAsync('H3 全部坐标非法时回退默认视角', async () => {
    const sdk = makeFakeT(4, 5);
    const harness = createViewHarness({
      tk: 'test-key',
      T: sdk.T,
      list: [
        { placeName: '坏点1', latitude: 91, longitude: 0 },
        { placeName: '坏点2', latitude: 0, longitude: -181 }
      ]
    });
    await harness.view.render();
    harness.view.mount();
    await flush();
    eq(sdk.calls.viewport.length, 0);
    eq(sdk.calls.markers.length, 0);
    eq(sdk.calls.centers[0].join(','), '118.7969,32.0603,4');
    harness.view.destroy();
  });

  await checkAsync('H4 单点过度放大被收敛到 MAX_AUTO_ZOOM', async () => {
    const sdk = makeFakeT(4, 18);
    const harness = createViewHarness({
      tk: 'test-key',
      T: sdk.T,
      list: [{ placeName: '单点', latitude: 34.26, longitude: 108.94 }]
    });
    await harness.view.render();
    harness.view.mount();
    await flush();
    eq(sdk.calls.viewport.length, 0);
    eq(sdk.calls.centers.length, 1);
    eq(sdk.calls.centers[0].join(','), '108.94,34.26,14');
    eq(sdk.calls.icons.length, 1);
    ok(sdk.calls.icons[0].iconUrl.indexOf('data:image/svg+xml,') === 0);
    harness.view.destroy();
  });

  await checkAsync('H5 弹窗转义与内容顺序不回归', async () => {
    const sdk = makeFakeT(4, 5);
    const harness = createViewHarness({
      tk: 'test-key',
      T: sdk.T,
      list: [{
        placeName: '<img src=x onerror=evil()>',
        visitMonth: '2026.04',
        city: '<b>西安</b>',
        category: '旅行',
        photos: ['javascript:evil()', 'https://ok.example/a.jpg'],
        reason: '<script>evil()</script>',
        latitude: 34.26,
        longitude: 108.94
      }]
    });
    await harness.view.render();
    harness.view.mount();
    await flush();
    sdk.calls.markers[0].listeners.click[0]();
    const html = sdk.calls.popups[0] || '';
    ok(html.includes('&lt;img src=x onerror=evil()&gt;'));
    ok(!/<img\s+src=x/.test(html));
    ok(!html.includes('<script>'));
    ok(html.includes('&lt;b&gt;西安&lt;/b&gt;'));
    ok(!html.includes('javascript:'));
    ok(html.includes('https://ok.example/a.jpg'));
    const order = ['footprints-popup__title', 'footprints-popup__date', 'footprints-popup__tag',
      'footprints-popup__photos', 'footprints-popup__reason'].map((key) => html.indexOf(key));
    ok(order.every((idx, i) => idx >= 0 && (i === 0 || idx > order[i - 1])));
    harness.view.destroy();
  });

  await checkAsync('H6 destroy 清理标记、监听与弹窗', async () => {
    const sdk = makeFakeT(4, 5);
    const harness = createViewHarness({
      tk: 'test-key',
      T: sdk.T,
      list: [
        { placeName: 'A', latitude: 34.26, longitude: 108.94 },
        { placeName: 'B', latitude: 31.23, longitude: 121.47 }
      ]
    });
    await harness.view.render();
    harness.view.mount();
    await flush();
    sdk.calls.markers[0].listeners.click[0]();
    harness.view.destroy();
    eq(sdk.calls.removed.length, 2);
    eq(sdk.calls.closed, 1);
    eq(sdk.calls.markers[0].listeners.click.length, 0);
  });

  await checkAsync('H7 SDK 单例注入且 destroy 后过期 mount 不再建图', async () => {
    const sdk = makeFakeT(4, 5);
    const harness = createViewHarness({
      tk: 'test-key',
      list: [{ placeName: '西安', latitude: 34.26, longitude: 108.94 }]
    });
    const first = harness.view;
    await first.render();
    first.mount();
    eq(harness.head.children.length, 1);
    const script = harness.head.children[0];
    ok(script.src.indexOf('api.tianditu.gov.cn/api?v=4.0&tk=test-key') > 0);
    harness.windowStub.T = sdk.T;
    script.onload();
    await flush();
    eq(sdk.calls.maps.length, 1);
    eq(sdk.calls.centers.length, 1);
    first.destroy();
    eq(harness.head.children.length, 1);
    first.mount();
    await flush();
    eq(sdk.calls.maps.length, 1);
    const second = harness.factory();
    await second.render();
    second.mount();
    await flush();
    eq(harness.head.children.length, 1);
    eq(sdk.calls.maps.length, 2);
    second.destroy();
  });

  await checkAsync('H8 SDK onerror 与超时均显示加载失败占位', async () => {
    const first = createViewHarness({ tk: 'test-key', list: [], captureTimer: true });
    await first.view.render();
    first.view.mount();
    eq(first.head.children.length, 1);
    first.head.children[0].onerror();
    await flush();
    ok(first.mapHost.innerHTML.includes('地图脚本加载失败，请稍后重试'));
    first.view.destroy();

    const second = createViewHarness({ tk: 'test-key', list: [], captureTimer: true });
    await second.view.render();
    second.view.mount();
    eq(second.timerFns.length, 1);
    second.timerFns[0]();
    await flush();
    ok(second.mapHost.innerHTML.includes('地图脚本加载失败，请稍后重试'));
    second.view.destroy();

    const third = createViewHarness({ tk: 'test-key', list: [], captureTimer: true });
    await third.view.render();
    third.view.mount();
    third.head.children[0].onload();
    await flush();
    ok(third.mapHost.innerHTML.includes('地图脚本加载失败，请稍后重试'));
    third.view.destroy();
  });

  await checkAsync('H9 key 未配置不注入 SDK 且占位文案精确', async () => {
    const sdk = makeFakeT(4, 5);
    const harness = createViewHarness({
      tk: '',
      T: sdk.T,
      list: [{ placeName: '西安', latitude: 34.26, longitude: 108.94 }]
    });
    await harness.view.render();
    harness.view.mount();
    ok(harness.mapHost.innerHTML.includes(
      '地图尚未配置，请在后台「站点设置」中填写天地图密钥（tk）并配置域名白名单'
    ));
    eq(harness.head.children.length, 0);
    eq(sdk.calls.markers.length, 0);
    harness.view.destroy();
  });

  const clusteredList = [
    { placeName: 'A', latitude: 32.06, longitude: 118.79 },
    { placeName: 'B', latitude: 32.07, longitude: 118.80 },
    { placeName: 'C', latitude: 32.08, longitude: 118.81 }
  ];

  await checkAsync('H10 低 zoom 相近点位合并为一个聚合标记并显示数量', async () => {
    const sdk = makeFakeT(4, 4);
    const harness = createViewHarness({ tk: 'test-key', T: sdk.T, list: clusteredList });
    await harness.view.render();
    harness.view.mount();
    await flush();
    eq(clusterMarkers(sdk).length, 1);
    eq(sdk.calls.markers.length - clusterMarkers(sdk).length, 0);
    eq(sdk.calls.icons.length, 1);
    eq(sdk.calls.icons[0].count, 3);
    ok(sdk.calls.icons[0].iconUrl.indexOf('data:image/svg+xml') === 0);
    ok(decodeURIComponent(sdk.calls.icons[0].iconUrl).indexOf('>3</text>') > 0);
    harness.view.destroy();
  });

  await checkAsync('H11 点击聚合标记放大到组内视野', async () => {
    const sdk = makeFakeT(4, 4);
    const harness = createViewHarness({ tk: 'test-key', T: sdk.T, list: clusteredList });
    await harness.view.render();
    harness.view.mount();
    await flush();
    eq(sdk.calls.centers.length, 0);
    const viewportBefore = sdk.calls.viewport.length;
    clusterMarkers(sdk)[0].listeners.click[0]();
    eq(sdk.calls.viewport.length, viewportBefore);
    ok(sdk.calls.zoom > 4);
    eq(sdk.calls.centers.length, 1);
    eq(sdk.calls.centers[0][2], 6);
    ok(sdk.calls.centers[0][2] <= 14);
    harness.view.destroy();
  });

  await checkAsync('H12 zoomend 后重新分桶并分散为独立 marker', async () => {
    const sdk = makeFakeT(4, 4);
    const harness = createViewHarness({ tk: 'test-key', T: sdk.T, list: clusteredList });
    await harness.view.render();
    harness.view.mount();
    await flush();
    eq(clusterMarkers(sdk).length, 1);
    const map = sdk.calls.maps[0];
    eq(map.listeners.zoomend.length, 1);
    sdk.calls.zoom = 10;
    map.listeners.zoomend[0]();
    await flush();
    eq(clusterMarkers(sdk).length, 0);
    eq(sdk.calls.markers.length - sdk.calls.removed.length, 3);
    ok(sdk.calls.removed.length >= 1);
    harness.view.destroy();
  });

  await checkAsync('H13 destroy 解绑 zoom 监听并移除全部聚合标记', async () => {
    const sdk = makeFakeT(4, 4);
    const harness = createViewHarness({ tk: 'test-key', T: sdk.T, list: clusteredList });
    await harness.view.render();
    harness.view.mount();
    await flush();
    const total = sdk.calls.markers.length;
    eq(total, 1);
    harness.view.destroy();
    eq(sdk.calls.maps[0].listeners.zoomend.length, 0);
    eq(sdk.calls.removed.length, total);
    eq(sdk.calls.closed, 1);
    eq(clusterMarkers(sdk).length, 0);
  });

  await checkAsync('H14 弹窗显示站内相对路径照片且保留外部绝对 URL', async () => {
    const sdk = makeFakeT(4, 5);
    const harness = createViewHarness({
      tk: 'test-key',
      T: sdk.T,
      list: [{
        placeName: 'A', visitMonth: '2026.04', city: '西安', category: '旅行',
        photos: ['/uploads/footprints/a.jpg', 'https://ok.example/a.jpg',
          'javascript:evil()', '/private/x.jpg', '//cdn.example/x.jpg'],
        reason: 'r', latitude: 34.26, longitude: 108.94
      }]
    });
    await harness.view.render();
    harness.view.mount();
    await flush();
    sdk.calls.markers[0].listeners.click[0]();
    const html = sdk.calls.popups[0] || '';
    ok(html.includes('src="/uploads/footprints/a.jpg"'));
    ok(html.includes('src="https://ok.example/a.jpg"'));
    ok(!html.includes('javascript:'));
    ok(!html.includes('/private/x.jpg'));
    ok(!html.includes('//cdn.example/x.jpg'));
    harness.view.destroy();
  });

  await checkAsync('J7 并发 mount 只注入一次 SDK 脚本', async () => {
    const sdk = makeFakeT(4, 5);
    const harness = createViewHarness({ tk: 'test-key', list: [] });
    const first = harness.view;
    const second = harness.factory();
    await first.render();
    await second.render();
    first.mount();
    second.mount();
    eq(harness.head.children.length, 1);
    harness.windowStub.T = sdk.T;
    harness.head.children[0].onload();
    await flush();
    eq(sdk.calls.maps.length, 2);
    eq(harness.head.children.length, 1);
    first.destroy();
    second.destroy();
  });

  await checkAsync('J8 zoomend 不回环且按阈值重分桶', async () => {
    const sdk = makeFakeT(4, 5);
    const harness = createViewHarness({ tk: 'test-key', T: sdk.T, list: clusteredList });
    await harness.view.render();
    harness.view.mount();
    await flush();
    const map = sdk.calls.maps[0];
    const centersBefore = sdk.calls.centers.length;
    const viewportBefore = sdk.calls.viewport.length;
    const markersBefore = sdk.calls.markers.length;
    map.listeners.zoomend[0]();
    await flush();
    eq(sdk.calls.centers.length, centersBefore);
    eq(sdk.calls.viewport.length, viewportBefore);
    eq(sdk.calls.markers.length, markersBefore);
    sdk.calls.zoom = 10;
    map.listeners.zoomend[0]();
    await flush();
    eq(sdk.calls.centers.length, centersBefore);
    eq(sdk.calls.viewport.length, viewportBefore);
    ok(sdk.calls.markers.length > markersBefore);
    harness.view.destroy();
  });

  await checkAsync('J9 单次 mount 只做一次视野定位', async () => {
    const sdk = makeFakeT(4, 5);
    const harness = createViewHarness({ tk: 'test-key', T: sdk.T, list: clusteredList });
    await harness.view.render();
    harness.view.mount();
    await flush();
    eq(sdk.calls.viewportTargets.length, 1);
    eq(sdk.calls.viewport.length, 3);
    eq(sdk.calls.centers.length, 0);
    eq(sdk.calls.maps.length, 1);
    harness.view.destroy();
  });
}

asyncChecks().then(() => {
  console.log('\n=== 结果 ===');
  console.log(`  PASS=${passed}  FAIL=${failed}`);
  if (failed) process.exitCode = 1;
  else console.log('足迹功能验收通过');
});
