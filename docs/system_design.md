# 网站音乐播放器 · 系统设计与任务分解（ARCH-MUSIC）

| 项目 | 内容 |
| ---- | ---- |
| 文档语言 | 简体中文 |
| 上游输入 | team-lead 转达的用户拍板需求（无独立 PRD 文件，本文件以该消息为唯一需求真相源） |
| 技术栈 | Node.js 16.9 + Express 4.18 + MySQL 8.4（mysql2）+ 原生 ESM 前端 SPA + CSS 变量 |
| 硬约束 | 0 个新增 npm 生产依赖；Node 16 可运行；不新建数据库表；Cookie 不到前端；绝不自动播放 |
| 架构师 | 高见远（Bob / Architect） |
| 状态 | 定稿，可直接进入实现 |
| 说明 | 本阶段只产出设计文档与两张 Mermaid 图，**不改动任何业务源码**。 |

---

## 0. 结论摘要（先看这里）

1. **数据分两层**：私密态（网易云 Cookie）写进现有 `config` 表的 `music_session_cookie`，但纳入"隐藏键"清单——`/api/admin/config` 不返回、`PUT /api/admin/config` 不接受、`/api/admin/backup` 脱敏；公开态（歌单缓存、封面）落 `uploads/music/` 运行期文件，不建表、不需要用户执行任何 SQL。
2. **协议已查证**：网传 `/login/qr/key`、`/login/qr/create?qrimg=true`、`/login/qr/check` 是 `NeteaseCloudMusicApi` **包装层**接口，不是 `music.163.com` 原生接口。原生 weapi 三步为 `POST /weapi/login/qrcode/unikey`（体 `{type:1}`）、本地拼 `https://music.163.com/login?codekey=<unikey>` 生成二维码图、`POST /weapi/login/qrcode/client/login`（体 `{key,type:1,csrf_token:''}`），状态 800/801/802/803；803 时 Cookie（`MUSIC_U`、`__csrf`）在 **Set-Cookie 响应头**里，不在 body 里。二维码图片由本地 vendor 的 qrcode 生成器渲染，不请求第三方二维码服务。
3. **Node 16 没有全局 `fetch`**：服务端必须用内置 `https.request` + `zlib`（只声明 `Accept-Encoding: gzip, deflate`，绕开 br），0 依赖。weapi 加密用内置 `crypto`（AES-256-CBC 两次 + RSA JWK 导入）。
4. **播放链路同源**：`GET /api/music/stream?song=<id>` 服务端现取播放直链、校验上游域名白名单后流式转发；音频字节**不缓存**；播放链接内存缓存 ≤10 分钟。这样规避跨域频谱问题、隐藏上游 URL、可防 SSRF。
5. **频谱决策：v1 不做**。WebGL 弹窗只做程序化透明 CD 盒 + 旋转黑胶 + 镭射背片 + 开盖动画；不接 `AnalyserNode`。理由与预留扩展点见 §6.4。
6. **自动播放红线**：全代码库只有播放按钮的 click 回调里允许调用 `audio.play()`；页面加载、切页、开弹窗、歌单刷新、切歌（`下一首`）、`ended` 事件一律不调用 `play()`；`preload="none"`；`ended` 停在末帧并提示手动点按钮。
7. **任务分解 5 个**：T01 基础设施/安全底座 → T02 协议与缓存服务 → T03 后端路由 → T04 前台播放器 + WebGL 弹窗、T05 后台扫码面板（T04/T05 可并行）。见 §7。
8. **待明确事项：无**。所有取舍已在本文定稿，工程师可直接实现。

---

## 0.1 架构总览（数据流）

```text
【A. 后台扫码登录（一次性/失效时重做）】
管理员打开 /admin/settings
  → 前端 musicQr.js 调 POST /api/admin/music/qr/start（后台路由，继承 requireAuth）
  → NeteaseClient.weapi('/weapi/login/qrcode/unikey', {type:1}) → 得到 unikey
  → 后端只在内存保存 {key, 生成时间, 5 分钟过期}，返回 {key, qrUrl}
  → 前端用本地 vendor/qrcode.min.js 把 qrUrl 画成 <canvas>；不接触任何 Cookie
  → 前端每 3s 调 GET /api/admin/music/qr/check?key=...
  → 后端 weapi('/weapi/login/qrcode/client/login', {key,type:1,csrf_token:''})
      801 等待扫码 / 802 等待确认（可回显 nickname）/ 800 过期 / 803 成功
  → 803：后端从 Set-Cookie 只挑 MUSIC_U、__csrf 白名单，JSON 化
       UPSERT config(music_session_cookie, type='json') + config(music_cookie_meta, type='json')
  → 前端只收到 {state:'success'}，显示"登录成功"，停止轮询

【B. 歌单拉取与缓存】
访客打开任意前台页 → main.js boot() 调 initMusicPlayer()（单例）
  → GET /api/music/playlist
  → MusicCacheService 读 uploads/music/playlist-cache.json
      命中未过期 → 直接返回
      过期 → 返回旧数据 + stale:true，同时带锁异步刷新（stale-while-revalidate）
      无缓存 → 等待刷新
  → 刷新：NeteaseClient POST /api/v6/playlist/detail（无 Cookie，n≤300）
       取 id / al.picUrl / ar[].name → 下载封面到 uploads/music/covers/<sha1(id)>.jpg
       写 cache JSON（含 fetchedAt / ttlHours）
  → 前端拿 tracks 渲染"歌名 + 歌手 + 封面 + 播放/下一首"

【C. 播放（用户点播放按钮才发生）】
click 播放 → audio.src = `/api/music/stream?song=<id>` → audio.play()（唯一入口）
  → 后端校验 id 为数字且属于缓存歌单 → 内存 Map 查 playUrl（≤10min）
  → 未命中：weapi('/weapi/song/enhance/player/url/v1',
                  {ids:'[<id>]', level: music_quality, encodeType:'aac', csrf_token:''},
                  Cookie: MUSIC_U=..; __csrf=..)
  → 取 data[0].url，域名白名单校验（*.music.126.net / music.126.net）
  → https.request 流式 pipe 到 res，透传 Range，Cache-Control: no-store；不落盘
  → 若判定登录失效：写 music_cookie_meta.status='expired'，返回 46003（消息不含 Cookie）

【D. WebGL 弹窗（点击封面，绝不触发 C）】
click 封面 → import('./musicWebgl.js')（按需加载 vendor/three.module.min.js）
  → 创建 #musicModal 覆盖层 + Three.js 场景（封面纹理 + 程序化 CD 盒/黑胶/镭射/开盖）
  → 关闭时 cancelAnimationFrame + dispose geometry/material/texture/renderer + 移除 DOM
  → 全程不调用 audio.play()；正在播放的歌保持原状态
```

---

# Part A · 系统设计

## 1. 实现方案（Implementation Approach）

### 1.1 核心技术难点与选型

| 难点 | 决策 | 理由 |
| ---- | ---- | ---- |
| 网易云扫码登录 | 自建 weapi 代理，0 npm 包；用 `crypto` 做 AES×2 + RSA | 用户明确要求后台扫码、不手填 Cookie；Node 16 内置 crypto 足够 |
| Node 16 无 `fetch` | `https.request` + `zlib` 封装统一 `requestJson()` | 不装 `undici`/`node-fetch`；只声明 gzip/deflate，避免 br 解码分支 |
| 二维码图片 | 本地 vendor `qrcode.min.js` 渲染 `https://music.163.com/login?codekey=<unikey>` | 原生接口不返回 `qrimg`（那是包装层能力）；不引第三方图床，国内可用性可控 |
| Cookie 不外泄 | 复用 `config` 表 + 隐藏键清单 + 备份脱敏 | 用户不会 SQL；现有 `smtp_pass` 已验证"掩码 + 留空保持"模式，但 Cookie 比它更敏感，采用**完全不返回**而非掩码 |
| 歌单元数据缓存 | 运行期 JSON 文件 + stale-while-revalidate + 单飞锁 | 不建表；访客首屏不被上游拖慢；PM2 单进程内存锁足够 |
| 播放直链与音频 | 服务端现取 + 内存短缓存 + 同源流式代理 + 域名白名单 | 隐藏上游 URL、防 SSRF、规避跨域；音频字节不落盘，带宽只在播放时产生 |
| WebGL 弹窗 | vendor 单文件 Three.js r174，按需动态 import | 不装 npm；不引 CDN（国内可用性 + CSP）；首屏不加载约几百 KB 的库 |
| 频谱 | v1 不做 | 跨域音频进 Web Audio 会全 0；用户未要求；避免为了实现频谱再引入 CORS 头依赖 |

### 1.2 架构模式

- 后端沿用现有 Express Router + Service 分层（`server/routes/*` 只做参数校验/响应，`server/services/*` 做业务与上游通信）。
- 前端沿用现有"常驻组件 + `#view` 视图"模式：播放器是**左栏常驻组件**，生命周期挂在 `boot()`，不参与 `router` 的 `destroy/mount`；弹窗是 body 级浮层，按需创建与销毁。
- 配置读取沿用现有"每次请求读库、不做进程内缓存"的约定，后台改完歌单 ID / 开关立即生效。

### 1.3 明确不做（防止范围蔓延）

不建新表、不写迁移 SQL、不新增 npm 生产依赖、不做歌词/进度条/收藏/歌单切换/搜索、不做用户侧登录、不做音频字节缓存、不自动播下一首、不绑定文章 subtitle、不 CDN 加载 Three.js、不做频谱。

---

## 2. 文件清单（相对路径 · 职责 · 改动类型 · 依赖顺序）

> 顺序号即依赖顺序；同一序号内无依赖。工程师按 T01→T05 实施，见 §7。

| # | 路径 | 职责 | 类型 | 所属任务 |
| - | ---- | ---- | ---- | -------- |
| 1 | `server/services/musicConstants.js` | 配置键常量、隐藏键判定、错误状态枚举、上游域名白名单、Cookie 白名单 | 新增 | T01 |
| 2 | `server/config.js` | 增加 `music` 段：`cacheDir`（默认 `<upload.dir>/music`）、`defaultTtlHours=12`、`maxTtlHours=24`、`maxTracks=300`、`requestTimeoutMs=10000` | 修改 | T01 |
| 3 | `server/errors.js` | 新增 46001–46005 音乐业务错误码 + HTTP 映射 + 中文默认消息 | 修改 | T01 |
| 4 | `server/routes/admin.js` | ① 挂载 `/music` 子路由（继承 `requireAuth`）；② `GET /config` 过滤音乐私密键；③ `PUT /config` 拒绝私密键；④ `/backup` 对 config 表脱敏 | 修改 | T01（①④）/ T03（挂载） |
| 5 | `server/services/neteaseCrypto.js` | weapi 的 AES×2 + RSA 加密、JWK 公钥导入、表单编码、gzip 解压、Set-Cookie 白名单提取 | 新增 | T02 |
| 6 | `server/services/neteaseClient.js` |  upstream 调用：`qrKey()` / `qrCheck(key)` / `playlist(id)` / `playerUrl(id, cookies, quality)`；统一超时、UA/Referer、错误归一 | 新增 | T02 |
| 7 | `server/services/musicCacheService.js` | 歌单 JSON 缓存读写、TTL/陈旧返回、刷新单飞锁、封面下载到本地、播放链接内存缓存、Cookie 的 config 读写与状态更新 | 新增 | T02 |
| 8 | `server/routes/music.js` | 公开路由：`GET /playlist`、`GET /stream` | 新增 | T03 |
| 9 | `server/routes/admin-music.js` | 后台路由：`GET /status`、`POST /qr/start`、`GET /qr/check`、`POST /session/clear`、`POST /refresh`；全部依赖外层 requireAuth | 新增 | T03 |
| 10 | `server/routes/index.js` | `router.use('/music', require('./music'))` | 修改 | T03 |
| 11 | `assets/vendor/three.module.min.js` | Three.js r174 官方 min 单文件（一次下载入仓库，不 npm install） | 新增 | T04 |
| 12 | `assets/js/components/musicWebgl.js` | Three.js 场景：透明 CD 盒、旋转黑胶、镭射背片、开盖动画；暴露 `createCdScene()` / `destroy()` | 新增 | T04 |
| 13 | `assets/js/components/musicModal.js` | body 级弹窗容器、ESC/背景关闭、按需 import WebGL、生命周期清理 | 新增 | T04 |
| 14 | `assets/js/components/musicPlayer.js` | 左栏播放器单例：拉歌单、渲染、唯一的 `play()` 调用点、封面点击委托 | 新增 | T04 |
| 15 | `index.html` | `.leftnav` 内、`.ln-bottom` 之前插入 `<div class="music-player" id="musicPlayer">`（含 `<audio preload="none">`） | 修改 | T04 |
| 16 | `assets/js/main.js` | `boot()` 中调用 `initMusicPlayer()`；admin 路径不调用（左栏本来就隐藏） | 修改 | T04 |
| 17 | `assets/css/components.css` | 播放器与 WebGL 弹窗样式（含 390px 窄屏与 reduced-motion） | 修改 | T04 |
| 18 | `assets/vendor/qrcode.min.js` | qrcode-generator UMD min 单文件（本地 vendor，不 npm install） | 新增 | T05 |
| 19 | `assets/js/components/admin/musicQr.js` | 后台扫码面板 HTML 渲染 + 事件绑定 + 3s 轮询 + `destroy()` 清定时器 | 新增 | T05 |
| 20 | `assets/js/views/admin/manage.js` | `SETTINGS_FIELDS` 增加 4 个公开配置项；`settingsHtml` 插入扫码面板；`mount` 绑定；`destroy` 清理 | 修改 | T05 |
| 21 | `assets/css/admin.css` | 扫码面板样式（二维码、状态徽章、失效提示） | 修改 | T05 |

**不需要改动**：`server/db.js`、`sql/*`（无表结构变更）、`assets/js/components/leftnav.js`（播放器 DOM 常驻，组件只读 store 计数）、`server/middleware/*`（现有 `apiNoStore` 已覆盖 `/api`）、`.env*`（无新密钥）。

**本阶段产出（非实现文件）**：`docs/system_design.md`、`docs/music-class-diagram.mermaid`、`docs/music-sequence-diagram.mermaid`。现有 `docs/class-diagram.mermaid` / `docs/sequence-diagram.mermaid` 是基线架构图，**不覆盖**。

---

## 3. 数据结构与接口（Data Structures & Interfaces）

### 3.1 类图

见 `docs/music-class-diagram.mermaid`（同内容内嵌如下）。

```mermaid
classDiagram
    class MusicConfigKeys {
        +String ENABLED$
        +String PLAYLIST_ID$
        +String CACHE_TTL_HOURS$
        +String QUALITY$
        +String SESSION_COOKIE$
        +String COOKIE_META$
        +isSecretKey(key) boolean
    }
    class NeteaseCrypto {
        +String AES_KEY$
        +String IV$
        +String MODULUS_HEX$
        +String EXPONENT$
        +weapiBody(json) Object
        +aesCbc(text, key) String
        +rsaEncSecKey(secretKey) String
        +parseCookies(setCookieArray) Object
    }
    class NeteaseClient {
        -Number timeoutMs
        +requestJson(url, body, cookies) Object
        +qrKey() Object
        +qrCheck(key) Object
        +playlist(id) Object
        +playerUrl(id, cookies, quality) String
        -assertHost(url) void
    }
    class MusicCacheService {
        -String cacheDir
        -Map playUrlCache
        -Boolean refreshing
        -Map qrSessions
        +getPlaylist() Object
        +refreshPlaylist(force) Object
        +readCachedPlaylist() Object
        +downloadCover(url, id) String
        +getPlayerUrl(id) String
        +getCookies() Object
        +getCookieMeta() Object
        +saveCookies(obj, nickname) void
        +clearCookies() void
        +markExpired() void
        +startQrSession() String
        +getQrSession(key) Object
    }
    class PublicMusicRoutes {
        +getPlaylist(req, res, next) void
        +streamAudio(req, res, next) void
    }
    class AdminMusicRoutes {
        +status(req, res, next) void
        +qrStart(req, res, next) void
        +qrCheck(req, res, next) void
        +sessionClear(req, res, next) void
        +refresh(req, res, next) void
    }
    class Track {
        +Number id
        +String name
        +String artist
        +String album
        +String cover
        +String streamUrl
    }
    class PlaylistCache {
        +Number version
        +String playlistId
        +String fetchedAt
        +Number ttlHours
        +Track[] tracks
    }
    class CookieMeta {
        +String status
        +String updatedAt
        +String lastOkAt
        +String nickname
        +String reason
    }
    class MusicPlayer {
        -HTMLAudioElement audio
        -Track[] tracks
        -Number index
        -Boolean initialized
        +initMusicPlayer() Object
        +render() void
        +onPlayClick() void
        +onNextClick() void
        +onCoverClick(track) void
        +destroy() void
    }
    class MusicModal {
        -Object webgl
        +openMusicModal(track) Object
        +close() void
        +destroy() void
    }
    class MusicWebgl {
        +createCdScene(container, coverUrl) Object
        +dispose() void
    }
    class AdminMusicQr {
        -Number timer
        +renderMusicQrPanel(status) String
        +bindMusicQr(root, ctx) Object
        +destroy() void
    }

    MusicConfigKeys <.. MusicCacheService : 使用键名
    NeteaseCrypto <.. NeteaseClient : 加密/解析Cookie
    NeteaseClient <.. MusicCacheService : 拉取歌单/播放链接
    PlaylistCache "1" *-- "0..300" Track : 包含
    MusicCacheService --> PlaylistCache : 读写文件
    MusicCacheService --> CookieMeta : 维护状态
    PublicMusicRoutes --> MusicCacheService : 读缓存/取流
    AdminMusicRoutes --> MusicCacheService : 扫码/刷新/清会话
    MusicPlayer --> PublicMusicRoutes : fetch
    MusicPlayer --> MusicModal : 点击封面(动态import)
    MusicModal --> MusicWebgl : 创建/销毁场景
    AdminMusicQr --> AdminMusicRoutes : 轮询/操作
```

### 3.2 歌单 item（前后端统一字段）

| 字段 | 类型 | 说明 |
| ---- | ---- | ---- |
| `id` | Number | 网易云歌曲 ID，正整数 |
| `name` | String | 歌名；前端 `escapeHtml` 后显示 |
| `artist` | String | 歌手名，多人用 ` / ` 连接；**不要 subtitle、不绑定文章** |
| `album` | String | 专辑名，仅内部保留，UI 不显示 |
| `cover` | String | 本地路径 `/uploads/music/covers/<sha1>.jpg`；下载失败时空串（前端用占位块） |
| `streamUrl` | String | `/api/music/stream?song=<id>`，同源，服务端拼装，**前端不接触上游 URL** |

返回体：`{enabled, playlistId, tracks, updatedAt, stale, notice}`。`notice` 用于"登录已失效，请联系博主重新扫码"等温和提示，**绝不包含 Cookie/上游地址**。

### 3.3 缓存与持久化

| 存储 | 位置 | 结构/字段 | 生命周期 |
| ---- | ---- | --------- | -------- |
| 歌单元数据 | `uploads/music/playlist-cache.json`（运行期，git 忽略） | `{version:1, playlistId, fetchedAt, ttlHours, tracks:[Track]}` | TTL 由 `music_cache_ttl_hours` 控制，默认 12h，钳制 6–24h |
| 封面 | `uploads/music/covers/<sha1(songId)>.jpg` | 二进制图片，下载时限 2MB、只允许 `image/*` | 永久缓存，失败文件删除，不重试风暴 |
| 播放链接 | 进程内 `Map<id, {url, expiresAt}>` | 不落盘 | ≤10 分钟 |
| 扫码会话 | 进程内 `Map<key, {createdAt}>` | 不落盘 | 5 分钟，PM2 单进程足够 |
| Cookie | `config` 表 `music_session_cookie`，`type='json'` | `{"MUSIC_U":"...","__csrf":"..."}`（只白名单字段） | 直到管理员清空或判定失效；**任何接口都不返回明文** |
| Cookie 状态 | `config` 表 `music_cookie_meta`，`type='json'` | `{status:'none|pending|ok|expired', updatedAt, lastOkAt, nickname, reason}` | 可公开给后台状态接口，不含敏感值 |

**零 SQL 迁移**：两个 config 键由服务端 `UPSERT` 逻辑（`SELECT id` 存在则 `UPDATE`，否则 `INSERT`，与 `admin.js` 现有写法一致）自动创建。用户无需数据库操作。

### 3.4 接口契约

**通用**：响应统一 `{code, data, message}`（`server/response.js`）；`/api` 已全局 `no-store`；后台路由挂在 `router.use(auth.requireAuth)` 之后，未登录统一 `40100`。

#### 公开（无鉴权）

| 方法 | 路径 | 入参 | 成功返回 | 错误码 |
| ---- | ---- | ---- | -------- | ------ |
| GET | `/api/music/playlist` | 无 | `{enabled, playlistId, tracks, updatedAt, stale, notice}` | `46001` 未配置歌单/未开启；无缓存且上游失败 `46004`；有旧缓存时**永远返回旧缓存 + `stale:true`** |
| GET | `/api/music/stream` | `song`=正整数且属于缓存歌单；可选 `Range` 头 | 音频字节流，`Content-Type` 沿用上游、`Accept-Ranges: bytes`、`Cache-Control: no-store` | `40001` 参数非法；`40400` 不在歌单；`46002` 未登录；`46003` 登录失效；`46004` 上游失败。**错误消息固定，不回显上游 URL/Cookie** |

#### 后台（全部继承 `auth.requireAuth`，前缀 `/api/admin/music`）

| 方法 | 路径 | 入参 | 成功返回 | 错误码 |
| ---- | ---- | ---- | -------- | ------ |
| GET | `/status` | 无 | `{playlistId, enabled, cacheTtlHours, quality, login:{status,updatedAt,lastOkAt,nickname}, cache:{updatedAt,trackCount,stale}}` | `40100` |
| POST | `/qr/start` | 无 | `{key, qrUrl, expiresIn:300}`；`qrUrl` = `https://music.163.com/login?codekey=<key>` | `42901` 10s 内重复；`46004` 上游失败 |
| GET | `/qr/check` | `key`（必须由 `/qr/start` 产生且未过期） | `{state:'waiting|scanned|success|expired', code:801|802|803|800, checkedAt, nickname?}`；`success` 时已完成入库 | `40001` key 非法；`46005` 会话过期 |
| POST | `/session/clear` | 无 | `{cleared:true}` | `40100` |
| POST | `/refresh` | 无 | `{ok:true, trackCount, updatedAt}`（强制刷新，等待完成） | `46001` 未配置；`46004` 上游失败 |

**轮询节流**：`/qr/check` 对同一 key 每 2.5s 最多向上游请求一次；间隔内返回上次结果。前端 3s 轮询，最长 5 分钟，800/803 立即停止。

**错误码新增**（`server/errors.js`）：

| code | HTTP | 默认消息 |
| ---- | ---- | -------- |
| `46001` | 400 | 音乐功能尚未配置完整 |
| `46002` | 409 | 网易云登录尚未完成，请在后台扫码 |
| `46003` | 409 | 网易云登录已失效，请重新扫码 |
| `46004` | 502 | 音乐服务暂时不可用 |
| `46005` | 400 | 二维码已过期，请重新获取 |

### 3.5 config key 命名与可见性

| key | type | 默认值 | 后台设置页 | 可见性 |
| ---- | ---- | ------ | ---------- | ------ |
| `music_enabled` | boolean | `'0'` | 开关 | 普通 |
| `music_playlist_id` | string | `''` | 文本（仅数字，1–20 位） | 普通 |
| `music_cache_ttl_hours` | number | `12` | 数字（6–24，越界钳制） | 普通 |
| `music_quality` | string | `'standard'` | 文本（`standard/higher/exhigh/lossless`） | 普通 |
| `music_session_cookie` | json | 不存在 | **不出现在字段数组** | **完全隐藏**：`/config` 过滤、`PUT` 拒绝、`/backup` 脱敏、不写日志、不进错误响应 |
| `music_cookie_meta` | json | 不存在 | **不出现在字段数组** | 仅经 `/api/admin/music/status` 暴露安全字段 |

> `GET /api/site/config` 已有 `PUBLIC_SITE_KEYS` 白名单（只含 `DEFAULTS` 的键），新增 `music_*` 键天然不会下发到公开站点配置；**不要**把音乐键加进 `site.js` 的 `DEFAULTS`。

---

## 4. 程序调用流程（Program Call Flow）

见 `docs/music-sequence-diagram.mermaid`（同内容内嵌如下）。

```mermaid
sequenceDiagram
    autonumber
    actor A as 管理员
    actor V as 访客/浏览器
    participant UI as manage.js + musicQr.js
    participant MP as musicPlayer.js
    participant AR as /api/admin/music/*
    participant PR as /api/music/*
    participant CS as MusicCacheService
    participant NC as NeteaseClient + Crypto
    participant N as music.163.com
    participant DB as config 表
    participant FS as uploads/music/*
    participant MD as musicModal.js + WebGL

    rect rgb(245,240,232)
    Note over A,N: ① 后台扫码登录（Cookie 只落服务端）
    A->>UI: 打开 /admin/settings
    UI->>AR: GET /status
    AR->>CS: getCookieMeta()
    CS->>DB: SELECT music_cookie_meta
    DB-->>CS: status=none/expired
    AR-->>UI: login.status
    A->>UI: 点击「获取二维码」
    UI->>AR: POST /qr/start
    AR->>CS: startQrSession()
    CS->>NC: qrKey()
    NC->>N: POST /weapi/login/qrcode/unikey {type:1} (AES×2+RSA)
    N-->>NC: {code:200, unikey}
    NC-->>CS: unikey
    CS->>CS: Map[key]={createdAt, 5min TTL}
    CS-->>AR: {key, qrUrl, expiresIn}
    AR-->>UI: {key, qrUrl}
    UI->>UI: vendor/qrcode.min.js 绘制 canvas（本地，不请求第三方）
    loop 每 3s，最长 5min，800/803 停止
        UI->>AR: GET /qr/check?key=
        AR->>CS: getQrSession(key) + 节流 2.5s
        CS->>NC: qrCheck(key)
        NC->>N: POST /weapi/login/qrcode/client/login {key,type:1,csrf_token:''}
        N-->>NC: 801/802/800/803 + Set-Cookie
        alt 803 成功
            NC->>NC: parseCookies() 仅取 MUSIC_U / __csrf
            NC-->>CS: {code:803, cookies, nickname}
            CS->>DB: UPSERT music_session_cookie(type=json) + music_cookie_meta(status=ok)
            CS-->>AR: {state:'success'}
            AR-->>UI: success
            UI->>A: 显示「登录成功」（无 Cookie 明文）
        else 800/801/802
            AR-->>UI: expired/waiting/scanned
        end
    end
    end

    rect rgb(238,244,240)
    Note over V,FS: ② 首次拉歌单（绝不 play）
    V->>MP: 页面加载 → initMusicPlayer()（单例，左栏常驻）
    MP->>PR: GET /api/music/playlist
    PR->>CS: getPlaylist()
    CS->>DB: SELECT music_enabled / music_playlist_id / ttl / quality
    DB-->>CS: 配置
    CS->>FS: 读 playlist-cache.json
    alt 缓存新鲜
        FS-->>CS: tracks
        CS-->>PR: {tracks, stale:false}
    else 缓存过期/不存在
        CS->>CS: refreshing 单飞锁
        CS->>NC: playlist(id)
        NC->>N: POST /api/v6/playlist/detail (s/id/n/t，无 Cookie)
        N-->>NC: {playlist:{tracks:[...]}}
        loop 每张封面
            CS->>N: GET 封面（域名白名单、≤2MB、image/*）
            N-->>CS: 图片字节
            CS->>FS: 写 covers/<sha1(id)>.jpg（原子改名）
        end
        CS->>FS: 写 playlist-cache.json
        CS-->>PR: {tracks, stale:false}
    end
    PR-->>MP: {enabled,tracks,streamUrl,...}
    MP->>V: 渲染歌名/歌手/封面/播放/下一首（audio preload=none，无 play 调用）
    end

    rect rgb(240,240,248)
    Note over V,N: ③ 用户点播放按钮（唯一 play 入口）
    V->>MP: click 播放
    MP->>MP: audio.src = streamUrl; audio.play()
    MP->>PR: GET /api/music/stream?song=<id> (Range)
    PR->>CS: 校验 id ∈ tracks；getPlayerUrl(id)
    CS->>DB: SELECT music_session_cookie（仅服务端）
    CS->>NC: playerUrl(id, cookies, quality)
    NC->>N: POST /weapi/song/enhance/player/url/v1 (weapi + Cookie)
    N-->>NC: data[0].url / 失效错误
    alt 失效
        CS->>DB: UPSERT music_cookie_meta(status=expired)
        CS-->>PR: throw 46003
        PR-->>MP: {code:46003}
        MP->>V: 温和提示「登录已失效，请联系博主重新扫码」
    else 成功
        NC->>NC: assertHost(url) 仅 *.music.126.net
        NC-->>CS: url（内存缓存 ≤10min）
        CS-->>PR: url
        PR->>N: https.get(url) 流式
        N-->>PR: 音频字节
        PR-->>MP: audio/mpeg + Accept-Ranges + no-store（不落盘）
    end
    end

    rect rgb(248,240,244)
    Note over V,MD: ④ 点击封面 → 仅开弹窗
    V->>MP: click 封面
    MP->>MD: import('./musicModal.js').openMusicModal(track)
    MD->>MD: 动态 import three.module.min.js；createCdScene(cover)
    MD->>V: 显示 CD 盒/黑胶/镭射/开盖动画（不调用 play）
    V->>MD: ESC / 关闭 / 背景点击
    MD->>MD: cancelAnimationFrame + dispose + 移除 DOM
    end

    rect rgb(240,240,240)
    Note over V,MP: ⑤ SPA 切页 / ended
    V->>MP: router.navigate(...)
    MP->>MP: 无重新 init、无 src 重设、无 play 调用（左栏在 #view 之外）
    V->>MP: audio 'ended'
    MP->>V: 停在当前帧，提示「点播放按钮继续」（不自动下一首）
    end
```

---

## 5. Anything UNCLEAR（假设与澄清）

1. **无必须向用户确认的问题**。以下为已定假设，若与事实不符再调整：
   - 假设站点为 PM2 **单进程**（看 `ecosystem.config.js` 惯例）；扫码会话与播放链接缓存放进程内即可。若将来多实例，需把这两项挪进 config 表或 Redis，但不在本次范围。
   - 假设服务器出站可访问 `music.163.com` / `*.music.126.net`（国内阿里云通常可达）；上线前用一条 curl/TLS 连通性检查验证（T01 验收点）。
   - 假设固定歌单不超过 300 首；超过时截断并在后台状态里显示 `trackCount=300`。
   - 假设访客听歌是公开行为，不需要访客登录；后台接口靠现有 JWT Cookie 鉴权。
   - 假设二维码必须由网易云 App 扫（不是微信），后台提示文案要写清楚。
2. **协议风险说明**：weapi 字段与密钥是网易前端协议，可能随版本变化；已把三处上游路径与加密封装集中在 `neteaseClient.js` / `neteaseCrypto.js` 两个文件，失效时只改这两处。

---

# Part B · 任务分解

## 6. Required Packages（依赖清单）

**新增 npm 生产依赖：无。** 复用现有：`express@4.18.2`、`mysql2@3.11.5`、`jsonwebtoken@9.0.2`；Node 内置：`https`、`crypto`、`zlib`、`fs`、`path`、`url`。

**本地 vendor 单文件（下载进仓库，不执行 `npm install`）**：

```
- three@0.174.0/build/three.module.min.js → assets/vendor/three.module.min.js：WebGL 弹窗（官方 min 单文件）
- qrcode-generator@1.4.4/qrcode.min.js → assets/vendor/qrcode.min.js：后台扫码图本地渲染（UMD 单文件）
```

下载源建议 `https://cdn.jsdelivr.net/npm/three@0.174.0/build/three.module.min.js` 与 `https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js`；下载时校验文件非空且为 JS 文本。Three.js 文件较大，首屏不加载，仅弹窗打开时动态 import。

---

## 7. Task List（按依赖排序，共 5 个）

### T01 · 基础设施、配置键与安全底座（P0）

- **源文件**：`server/services/musicConstants.js`（新增）、`server/config.js`（修改）、`server/errors.js`（修改）、`server/routes/admin.js`（修改：config 过滤 + PUT 拒绝 + backup 脱敏）
- **依赖**：无
- **实现要点**：
  - 隐藏键判定：`music_session_cookie` 与 `music_cookie_meta` 都从 `GET /config` 剔除；`PUT /config` 遇到它们直接 `skipped`；`/backup` 的 `tables.config` 中把 `music_session_cookie` 的 `value` 置为 `'[REDACTED]'`（保留其它行）。
  - 新增 `music` 配置段与 5 个错误码。
  - 在一处用 `https.request` 做 TLS 连通性自检脚本/一次性验证（不新增 npm 包）。
- **验收点**：
  1. 管理员 `GET /api/admin/config` 响应全文搜索不到 `music_session_cookie` 的 value；
  2. `PUT /api/admin/config` 提交 `music_session_cookie` 返回 `skipped` 且不落库；
  3. `GET /api/admin/backup` 中该键 value 为 `[REDACTED]`；
  4. 未登录访问任何新增后台路由返回 `40100`；
  5. Node 16 下 `npm start` 正常，`npm run verify` 通过。

### T02 · 网易云协议客户端与缓存服务（P0）

- **源文件**：`server/services/neteaseCrypto.js`（新增）、`server/services/neteaseClient.js`（新增）、`server/services/musicCacheService.js`（新增）
- **依赖**：T01
- **实现要点**：
  - weapi  body：`params=二次AES(base64)`, `encSecKey=RSA(reverse(随机16字节key))`；公钥用 JWK `createPublicKey`；请求头带 `Referer/Origin/UA`；只声明 gzip/deflate。
  - `qrKey` / `qrCheck` / `playlist` / `playerUrl` 四个方法，统一超时与错误归一；803 的 Cookie 只取 `MUSIC_U`、`__csrf`。
  - 缓存服务：TTL 钳制、stale-while-revalidate、`refreshing` 单飞锁、封面白名单下载与原子写、播放 URL 内存 10 分钟、Cookie 的 UPSERT 与状态标记。
- **验收点**：
  1. 用一次性脚本能拿到 `unikey`，并且 `qrCheck` 返回 801（未扫）而不是解析错误；
  2. 给定测试歌单 ID，`playlist()` 返回 ≥1 首且字段映射正确，`artist` 已拼接；
  3. 封面下载后 `uploads/music/covers/` 出现本地文件，重复刷新不重复下载；
  4. 缓存文件 `fetchedAt/ttlHours` 正确；把 TTL 改成 6 后刷新行为符合；
  5. 日志与错误对象中不出现 `MUSIC_U` 字符串。

### T03 · 后端路由接入（P0）

- **源文件**：`server/routes/music.js`（新增）、`server/routes/admin-music.js`（新增）、`server/routes/index.js`（修改）、`server/routes/admin.js`（修改：挂载 `/music` 子路由）
- **依赖**：T01、T02
- **实现要点**：
  - 严格按 §3.4 契约实现；`stream` 用 `https.request` pipe，透传 `Range`，禁止跟随任意 `Location`，上游 URL 必须过域名白名单。
  - `qr/check` 的 2.5s 节流与 key 归属校验；`/qr/start` 的 10s 去重。
  - 所有失败路径返回固定中文文案，不含 Cookie / 上游 URL / 堆栈。
- **验收点**：
  1. 未配置时 `GET /api/music/playlist` 返回 `46001`；
  2. 配置歌单 ID 后公开接口返回 tracks 且每项 `streamUrl` 是站内路径；
  3. `GET /api/music/stream?song=not-a-number` 返回 `40001`，未登录返回 `46002` 或 `46004`，响应体不含 `music.126.net`；
  4. 带 `Range: bytes=0-1023` 请求返回 `206`；
  5. 后台五条路由未登录全 `40100`，登录后状态码符合契约。

### T04 · 前台播放器与 WebGL 弹窗（P1）

- **源文件**：`index.html`、`assets/js/main.js`、`assets/js/components/musicPlayer.js`、`assets/js/components/musicModal.js`、`assets/js/components/musicWebgl.js`、`assets/vendor/three.module.min.js`、`assets/css/components.css`
- **依赖**：T03
- **实现要点**：
  - 播放器 DOM 插在 `.ln-bottom` 之前，只显示歌名/歌手/封面 + 播放/下一首；`audio preload="none"`；所有动态文本走 `escapeHtml()`。
  - `initMusicPlayer()` 模块级单例；只在 `boot()` 调用一次；不订阅 route 做重建。
  - **唯一 `audio.play()` 在播放按钮 click 回调里**；下一首只切曲不播放（`ended` 也不自动播）。
  - 封面点击委托到 `musicModal.openMusicModal()`；弹窗按需动态 import Three.js；关闭时 `dispose()` + `cancelAnimationFrame` + 移除 DOM；`prefers-reduced-motion` 时停转。
- **验收点**：
  1. Network 面板：页面加载/切页/开弹窗/刷新歌单均无音频请求、`play()` 调用点全仓仅 1 处；
  2. `preload="none"` 生效，首屏无媒体下载；
  3. 连点 5 次封面只出现 1 个弹窗；关闭后 DOM 与 WebGL context 释放（无 `Too many active WebGL contexts`）；
  4. 切页后播放不中断、不重复初始化；
  5. 390px 窄屏左栏播放器不溢出；歌名含 `<script>` 的测试数据被转义为文本。

### T05 · 后台扫码面板与配置联调（P1）

- **源文件**：`assets/vendor/qrcode.min.js`、`assets/js/components/admin/musicQr.js`、`assets/js/views/admin/manage.js`、`assets/css/admin.css`
- **依赖**：T03
- **实现要点**：
  - `SETTINGS_FIELDS` 追加 4 个公开键（`music_enabled` 用 boolean、`music_playlist_id` 用 string、`music_cache_ttl_hours` 用 number、`music_quality` 用 string），hint 写清"歌单 ID 从网易云歌单分享链接里取"与"6–24 小时"。
  - `settingsHtml()` 在表单前插入扫码面板；`mount()` 里 `bindMusicQr()`；`destroy()` 必须 `clearInterval` + 解绑（现有 `destroy(){}` 是空的，要改成清理）。
  - 状态显示：`none/expired` 显示"去扫码"，`ok` 显示"已登录 + 时间"，`pending` 显示二维码与状态文案；失效时醒目标注"请重新扫码"。
- **验收点**：
  1. 打开设置页显示二维码，未扫码时状态为"等待扫码"，每 3s 轮询；
  2. 802 显示"等待确认（昵称…）"；803 后停止轮询并显示成功；刷新页面状态仍为已登录；
  3. 离开设置页后 Network 不再有 `/qr/check` 请求（定时器已清）；
  4. 浏览器 DOM / XHR 响应中搜索不到 `MUSIC_U`；
  5. 清空会话后公开播放器给出温和失效提示，后台状态回到 `none`。

### 7.1 任务依赖图

```mermaid
graph LR
    T01[T01 基础设施/安全底座] --> T02[T02 协议与缓存服务]
    T01 --> T03[T03 后端路由接入]
    T02 --> T03
    T03 --> T04[T04 前台播放器 + WebGL]
    T03 --> T05[T05 后台扫码面板]
    T04 --> QA[QA 回归]
    T05 --> QA
```

---

## 8. Shared Knowledge（工程师必读的横切约定）

1. **响应格式**：所有新增 API 用 `response.sendOk/sendFail`，形如 `{code:0,data:...,message:'ok'}`；前端统一用 `assets/js/api.js`，错误用 `ApiError.code` 判断。
2. **鉴权**：后台路由必须挂到 `server/routes/admin.js` 的 `router.use(auth.requireAuth)` 之下；**不要**另外新建 `/api/admin/...` 顶层 router 而漏掉鉴权。
3. **Cookie 红线**：`MUSIC_U` / `__csrf` 只在 `neteaseClient` → `musicCacheService` → SQL 这条链路出现；禁止 `console.log`、禁止进 `err.message`、禁止进响应体、禁止下发给 `/api/site/config`、禁止出现在 `/api/admin/backup`。
4. **Node 16**：没有全局 `fetch`，用 `https.request`；请求 `Accept-Encoding: gzip, deflate`（不要 br）；超时 ≤10s；上游失败统一归一为 `46004`。
5. **weapi 常量**（集中在 `neteaseCrypto.js`，不要散落）：
   - `AES_KEY = '0CoJUm6Qyw8W8jud'`，`IV = '0102030405060708'`，AES-CBC + PKCS#7，两次 base64；
   - 随机 16 位 key 用 `crypto.randomBytes` 映射到字母数字；RSA 公钥 `n` = `00e0b509f6259df8642dbc35662901477df22677ec152b5ff68ace615bb7b725152b3ab17a876aea8a5aa76d2e417629ec4ee341f56135fccf695280104e0312ecbda92557c93870114af6c9d05c4f7f0c3685b7a46bee255932575cce10b424d813cfe4875d3e82047b97ddef52741d546b8e289dc6935b3ece0462db0a22b8e7`（转 base64url 后作 JWK 的 `n`），`e='AQAB'`；明文为随机 key 的**逆序字符串**，`padding: RSA_PKCS1_V1_5`，结果取 hex；
   - 表单体 `params=${encodeURIComponent(params)}&encSecKey=${encSecKey}`。
6. **上游路径（已查证）**：`POST https://music.163.com/weapi/login/qrcode/unikey`、`POST https://music.163.com/weapi/login/qrcode/client/login`、`POST https://music.163.com/weapi/song/enhance/player/url/v1`、`POST https://music.163.com/api/v6/playlist/detail`（明文档，无 Cookie）。`/login/qr/key|create|check` 与 `qrimg` 是第三方包装层接口，**不要**直接打到 `music.163.com`。
7. **SSRF/URL 注入**：客户端永远不能传 URL；封面与音频 URL 只能来自上游响应，且必须过 `^https://([a-z0-9-]+\.)?music\.126\.net/|^https://p[1-4]\.music\.126\.net/` 白名单（端口/用户信息/IP 字面量一律拒绝）；禁止跟随重定向到白名单外域名；Host 头由 Node 按 URL 自动设置，禁止用请求头里的 `Host` 拼上游地址。
8. **前端安全**：所有服务端文本（歌名、歌手、昵称、状态、notice）用 `escapeHtml()`；图片 `src` 只接受以 `/uploads/music/covers/` 开头的本地路径，否则用占位；弹窗链接无外链。
9. **时间**：缓存时间戳统一 ISO 8601 UTC（`db.toIso` 风格）；前端展示可由现有 `timezone.js` 处理。
10. **自动播放红线**：`audio.play()` 全仓只允许出现在 `musicPlayer.js` 的播放按钮 handler 中。QA 可用 `grep -R "\.play()" assets/js` 核验只有 1 处（含注释说明）。
11. **资源释放**：WebGL 弹窗关闭必须 dispose；后台扫码面板切页必须清 interval。两处都是 SPA 生命周期里最容易泄漏的点。
12. **无数据库变更**：不要写 `sql/migrations/*`；两个 config 键由服务层 UPSERT 自动创建。若确实需要手工清理，运维只需 `docker exec <mysql容器> mysql -uroot -p... -e "DELETE FROM config WHERE cfg_key LIKE 'music_%';"`（仅在用户明确要求时提供，实现阶段不需要）。

---

## 9. 关键风险与对策

| # | 风险 | 影响 | 对策 |
| - | ---- | ---- | ---- |
| 1 | 二维码接口/加密协议失效或改版 | 后台无法登录 | 上游调用集中在 2 个 service；状态接口返回 `46004` 而非崩溃；前端显示"上游暂不可用，稍后重试"；保留 `qrUrl` 文本链接兜底（用户可手动打开网易云登录页） |
| 2 | Cookie 过期 / 被踢下线 | 会员歌曲拿到无效直链 | `playerUrl` 失败即 `markExpired()` → `music_cookie_meta.status='expired'`；后台状态醒目标红；公开端只给温和提示，不泄露细节；管理员重扫码即可恢复 |
| 3 | Cookie 泄露 | 账号被盗 | 完全隐藏键 + 备份脱敏 + 不上日志/错误 + Set-Cookie 白名单只留必要键 + 不返回前端；QA 加三项搜索断言 |
| 4 | 版权 / VIP / 下架歌曲无直链 | 点播放无声音 | `playerUrl` 返回空 url 时跳过并给"该歌曲暂无可用音源，点下一首"；不尝试绕过版权；不缓存失败结果超过 60s |
| 5 | iOS / 移动端手势限制 | 播放被浏览器拦截 | 只有一个用户手势入口；不用 autoplay；`preload="none"`；若 `play()` 返回 rejected Promise，捕获并显示"请再点一次播放" |
| 6 | 跨域频谱（ACAO） | 频谱全 0 | v1 不做频谱；WebGL 只做视觉动画。音频走同源代理，将来若要加频谱也只需在代理响应上加 CORS 头并接 `AnalyserNode` |
| 7 | Three.js 体积 / CDN 不可用 | 首屏变慢、弹窗白屏 | vendor 单文件入仓库 + 动态 import；首屏零加载；加载失败降级为"封面大图 + 静态 CD 框" CSS 版本，不影响播放 |
| 8 | 音频带宽 / 上游限流 | 服务器流量与 502 | 字节不缓存；内存直链缓存 10 分钟；`Cache-Control: no-store` 防 CDN 缓存整曲；单进程并发流上限（建议 4）+ 每 IP 粗粒度限流；`music_quality` 默认 `standard` |
| 9 | 封面下载失败/超大图 | 左栏破图、磁盘膨胀 | 只下载 `image/*` 且 ≤2MB、域名白名单、临时文件 + 原子改名、失败删除；前端空 cover 用占位块 |
| 10 | 多实例部署导致扫码会话丢失 | 扫码偶发失败 | 当前 PM2 单进程假设；若改多实例，把 `qrSessions` 与 `playUrlCache` 迁到 config 表或共享存储（本次不做） |
| 11 | SPA 切页重复播放 / WebGL context 泄漏 | 声音重叠、浏览器告警 | 播放器挂在 `#view` 外且单例初始化；弹窗每次关闭都 dispose；QA 用连续切页 + 连开弹窗验证 |

---

## 10. 待明确事项

**无。** 用户已拍板音源、登录方式、UI 范围、自动播放红线、WebGL 风格、依赖策略与缓存策略；文中剩余取舍（不做频谱、不做自动下一首、本地 QR vendor、同源音频代理）均已在 §0 与 §6 定稿，工程师可直接执行。

---

## 11. 交付对照表（team-lead 要求的 8 项输出）

| 要求 | 本文位置 |
| ---- | -------- |
| 1. 架构总览（数据流） | §0.1 |
| 2. 文件清单（路径/职责/类型/依赖顺序） | §2 |
| 3. 接口契约（路由/方法/入参/返回/鉴权/错误码 + config key） | §3.4、§3.5 |
| 4. 数据结构（歌单 item、缓存、Cookie 存储） | §3.2、§3.3、§3.1 类图 |
| 5. 前端组件划分（挂载/销毁/切页不重播） | §2、§4 时序图④⑤、§8 第 11 条 |
| 6. 关键风险与对策 | §9 |
| 7. 有序任务列表（文件 + 验收点） | §7 |
| 8. 待明确事项 | §10 |
