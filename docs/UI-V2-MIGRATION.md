# ZTGD 的小窝 · 前台 v2 三栏布局重构设计（UI-V2-MIGRATION v1.0）

| 项目 | 内容 |
| --- | --- |
| 文档语言 | 简体中文 |
| 架构师 | 高见远（Gao） / software-architect |
| 上游输入 | `design-v2.html`（布局与交互唯一真相源）、`DESIGN_SPEC.md` v2.0、`DEV_HANDOFF.md`、`git diff DESIGN_SPEC.md` |
| 现状代码 | `index.html` + `assets/css/{tokens,base,layout,components,motion,admin,cursors}.css` + `assets/js/{main,router,dom,store,motion,api}.js` + 9 个 components + 13 个前台 views |
| 下游读者 | 软件工程师（按第 7 章任务表实现）、QA（按各任务验收点验证） |
| 硬约束 | **不改数据库 schema、不改 config 已有字段、不新增后端字段、后端路由/service 尽量不动**；纯前端布局重构 + CSS；零新增依赖；Node 16.9 兼容；只动 transform/opacity 的动效纪律；`prefers-reduced-motion` 降级；中文注释解释「为什么」 |
| 真相源优先级 | 布局与交互以 `design-v2.html` 为准 > `DESIGN_SPEC.md` v2.0 > 本文工程裁决 > `DEV_HANDOFF.md`（其中「Vue + MySQL」为早期文案，**与现状不符，以现状原生 ES Modules SPA 为准**） |

> **一句话结论**：现有架构是「原生 ES Modules SPA + 自建 History 路由，页面切换只换中栏 `#view` 的 DOM，左右栏由 `index.html` 常驻 + components 注入」。v2 的「左右常驻、中栏唯一变化」与此架构天然契合——**不需要推倒重来，也不需要后端配合**。改造集中在 `index.html` 骨架、4 个 CSS 文件、以及 components/views 的删改；新增 1 个 `leftnav.js` 负责左栏计数与高亮。

---

## 0. 现状核实结论（动手前必读）

### 0.1 架构事实（已逐文件核实，纠正早期文案）

| 项 | 现状事实 | 证据 |
| --- | --- | --- |
| 框架 | **原生 ES Modules + 模板字符串渲染**，无 Vue/React，无构建步骤 | `main.js` 用 `import`，`router.js` 自建 History 路由 |
| 路由 | `Router` 类，`register(pattern, factory, layout)`；`navigate()` 生命周期为 beforeLeave(180ms) → factory → `swap(innerHTML)` → enter | `assets/js/router.js` |
| 唯一变化区 | `<main id="view" class="view">`，router 只改它的 `innerHTML` | `router.js:14,69` |
| 常驻区 | `<header class="topbar">` + `.canvas`(3 列) + `#menuOverlay` + `#searchPanel` + footer 全在 `index.html` 常驻 | `index.html:28-150` |
| 布局控制 | `document.body.dataset.layout = site/admin/login`，CSS 用它隐藏左右栏 | `router.js:111`, `layout.css:87-99` |
| 数据入口 | `api.get('/api/site/config')` → `store.setState(data)`，components 通过 `store.subscribe` 订阅重绘 | `main.js:70`, `store.js` |
| 响应包裹 | 后端统一 `{code,data,message}`，`api.get` 已解包成 `data` | `api.js:34-41`, `server/response.js` |

### 0.2 设计稿中「非产品页面」的识别（避免误实现）

`design-v2.html` 顶部 5 个标签是**演示用 tab**，不是产品路由：

| 标签 | 性质 | 是否落地 |
| --- | --- | --- |
| 01 首页 / 02 文章列表 / 03 文章详情+目录 / 05 说说归档 | 真实页面，对应 `/`、`/articles`、`/YYYY/MM/DD/:slug`、`/notes` | ✅ 是 |
| 04 布局对比与原则 | 设计说明页 | ❌ 否（仅文档价值） |
| 「高亮常驻区域」开关 | 演示三栏常驻性的视觉辅助（`body.persistent`） | ❌ **否，不进生产** |
| 「zone-tag 唯一变化区 / 常驻·不变」角标 | 演示标注 | ❌ 否，不进生产 |

### 0.3 现有夜间模式核实

全仓搜索 `night/dark/theme/夜间` 仅命中 `about.js:82` 的历史文字（「更换博客主题为 hexo-theme-matery」），**没有任何夜间切换实现**。结论：v2「移除夜间切换」= 保持现状、不要新增；左栏底部只放搜索 + RSS 即可（`floating.js` 里 `data-float="settings"` 的 v1.1 占位按钮不在左栏，保留不算回归，可选清理）。

---

## 1. 实现方案与框架选型（Implementation Approach）

### 1.1 核心技术挑战

| # | 挑战 | 应对 |
| --- | --- | --- |
| C1 | 设计稿要求「左右栏在所有页面完全一致」，但现状 3 个 view（about/archive/notes）在 `mount()` 里用 `overrideRail()` 改写 `#railRight.innerHTML` | **删除这 3 处的 override/restore 逻辑**，右栏回归常驻；归档的年份跳转移入中栏或依赖全屏菜单 ARCHIVE 栏。这是本轮最容易漏的回归点。 |
| C2 | 左栏 7 项计数要「数据来自现有 API、不硬编码、不改后端」 | 新增 `leftnav.js`，一次性 `Promise.all` 调用 **4 个已有只读端点**（config/articles/notes/stats/archive/years），逐项降级为 `→`。见第 5 章。 |
| C3 | 文章详情页右栏要切 TOC，而 `toc.js` 现状用 `savedRail + innerHTML 替换` 抢占 `#railRight` | 保留该机制但改造为 v2 结构（TOC+RELATED+PROGRESS），并在 `rails.js` 增加 `body.has-toc` 守卫，避免 store 更新时把 TOC 冲掉。 |
| C4 | 全屏菜单触发源从顶栏菱形按钮改为左栏「全部栏目」文字项 | `menu.js` 的 `trigger` 从 `#menuTrigger` 改为静态 `#menuEntry`（`<button>` 避免被 router 拦截）；开合/stagger/ESC/遮罩点击逻辑全部复用。 |
| C5 | 13 项动效重编号，且要删除顶栏/菱形/头像光环相关动效 | 以 `DESIGN_SPEC.md` 第 5 章 M01–M13 表为准，改造 `motion.css` 与 `motion.js` 的 `isReduced()` 降级，两处必须同步。 |
| C6 | 4 个响应式断点，且 `<768px` 左栏折叠为顶部横条、右栏内容移到底部 | 右栏是 `#view` 之外的常驻 DOM，用 CSS `order` 在单列 flex 中把它排到 `#view` 之后，避免复制 DOM。 |

### 1.2 框架选型（沿用现状，零新增依赖）

| 层 | 选型 | 理由 |
| --- | --- | --- |
| 渲染 | 原生 ES Modules + 模板字符串 | 零依赖、零构建；v2 是布局改造，引入框架属于净负担 |
| 路由 | 自建 `router.js`（History API） | 只换 `#view` 的契约正是 v2「中栏唯一变化」所需；不动 |
| 状态 | `store.js` 发布订阅 | 常驻左/右栏靠它响应 config 到达与路由变化；新增 `navStats` 一片状态即可 |
| 样式 | 原生 CSS 变量 + 分文件 | `tokens/base/layout/components/motion/admin/cursors` 切分继续沿用；motion 保持延迟加载 |
| 图标 | 内联 SVG（`icons.js`）+ 设计稿字符（⌕ / RSS / ✦） | 不打包图标库 |
| 纸纹/光标 | `paper-grain` 内联 SVG + `cursors.css` | 两者与布局解耦，**本轮不动 cursors.css** |

**结论**：`package.json` 依赖一个都不加；前端 ESM 语法保持现状的保守风格（用 `el.closest ? ... : ...` 而非可选链），Node 16.9 验收门不受影响。

---

## 2. 文件清单（File List）

> 路径相对仓库根 `A:/002Git/atblog/`。标记：`新增` `改造` `删除` `保持`。

```text
index.html                              [改造] 删除 topbar，重建三区骨架，保留所有 JS 依赖的 id
assets/css/tokens.css                   [改造] 栅格尺寸/缓动/时长 token，移除 --topbar-h 依赖
assets/css/base.css                     [改造] prose scroll-margin-top 去掉顶栏偏移（仅 1 处）
assets/css/layout.css                   [改造] 删 topbar 样式；.canvas 改 v2 三栏栅格 + sticky + 4 断点
assets/css/components.css              [改造] 删顶栏/菱形/UPDATE/旧右栏样式；新增 leftnav/rightcol/widget/toc
assets/css/motion.css                   [改造] 按 M01–M13 重排；删顶栏/菱形/头像光环动效
assets/css/admin.css                    [微调] 清理 .topbar 选择器（元素已删，规则成 no-op）
assets/css/cursors.css                  [保持] 语义光标，与布局无冲突

assets/js/main.js                       [改造] 移除 initTopbar，接入 initLeftNav
assets/js/components/leftnav.js         [新增] 左栏计数聚合 + 导航高亮（本轮唯一新增 JS）
assets/js/components/topbar.js          [删除] 压缩/进度/syncNav 逻辑分流到 leftnav/floating/toc
assets/js/components/menu.js            [改造] trigger 改 #menuEntry，其余复用
assets/js/components/siteIdentity.js    [改造] 站名/副标题/竖排标语/38px 头像选择器改到左栏
assets/js/components/rails.js           [改造] 删 UPDATE；右栏补 profile + cat-list；加 has-toc 守卫
assets/js/components/toc.js             [改造] 右栏 TOC + RELATED + PROGRESS；保留移动抽屉
assets/js/components/floating.js        [微调] 阅读进度补一根 scaleX 条（M09）
assets/js/components/searchPanel.js     [保持] 仅把 #searchTrigger 元素移到左栏，id 不变即零改动
assets/js/components/footer.js          [保持]
assets/js/components/comments.js        [保持]

assets/js/views/home.js                 [改造] 中栏删除分类筛选 chips，保留列表 + 分页
assets/js/views/articleDetail.js        [改造] 给 toc.build 传 neighbors/progress
assets/js/views/about.js                [改造] 删除 overrideRail/restoreRail；建议移除 120px 大头像卡
assets/js/views/archive.js              [改造] 删除 overrideRail/restoreRail；年份跳转移入中栏
assets/js/views/notes.js                [改造] 删除 overrideRail/restoreRail
assets/js/views/{articles,categories,links,search,recent,notice,topics,notFound}.js [保持]
assets/js/views/admin/*                 [保持] 后台无侧栏，不受影响

assets/js/{router,dom,store,motion,api,scroll,icons,timezone,beian-days}.js [保持]
server/**                               [保持] 零改动
sql/schema.sql, sql/seed.sql            [保持] 零改动
package.json / package-lock.json        [保持] 零新增依赖

docs/UI-V2-MIGRATION.md                 [本文]
docs/ui-v2-class-diagram.mermaid        [新增] v2 前端类图（不覆盖 v1 的 class-diagram.mermaid）
docs/ui-v2-sequence-diagram.mermaid     [新增] v2 调用时序图（不覆盖 v1 的 sequence-diagram.mermaid）
```

### 2.1 现状 vs v2 逐文件差异清单

| 文件 | 现状 | v2 目标 | 动作 |
| --- | --- | --- | --- |
| `index.html` | `<header.topbar>`(brand + topnav 7 项 + searchTrigger + 菱形 menuTrigger + readProgress) + `.canvas`(avatar-rail 左 / #view / rail 右) | 无顶栏；`.canvas` 内 `.leftnav`(38px 徽章 + 站名 + 竖排标语 + 7 项计数导航 + 全部栏目 + 搜索/RSS) / `#view` / `.rightcol`(profile + tagcloud + cat-list + now-reading) | 改造骨架，**保留全部 id** |
| `tokens.css` | `--rail-left:230px; --rail-right:230px; --canvas-max:1480px; --gap-canvas:32px; --topbar-h:48px` | `196px / 208px / 1180px / 28px`；新增 `--frame-top:24px`；移除 `--topbar-h` 引用 | 改 token 值 |
| `base.css` | `.prose h2/h3 { scroll-margin-top: calc(var(--topbar-h)+16px) }` | 无顶栏 → `scroll-margin-top:24px` | 1 处 |
| `layout.css` | `.topbar*`、`avatar-rail/rail--right sticky top: calc(topbar-h+16px)`、3 断点 | 删 `.topbar*`；`.leftnav/.rightcol sticky top:24px`；栅格 `196/1fr/208`；4 断点 | 大改 |
| `components.css` | `.brand*/.topnav*/.diamond-btn*/.avatar-rail/.rail-updates*/.rail-links/.rail-vertical(右)/.rail-cloud/.rail-now` | 删上述；加 `.ln-*/.avatar-sm(38px)/.rightcol/.widget/.profile/.tagcloud/.cat-list/.rail-badge/.toc/.related/.progress`；菜单 6 栏重绘 | 大改 |
| `motion.css` | M02 顶栏压缩 / M03 菱形旋转 / M09 头像光环呼吸 / 顶栏进度 | 删这三项；按 M01–M13 重排；降级块同步 | 大改 |
| `admin.css` | 含 `.topbar` 隐藏规则 | 元素已删，规则 no-op；清理即可 | 微调 |
| `cursors.css` | 语义光标 | 不变 | 保持 |
| `main.js` | `initTopbar()` + 7 个 init + config 请求 | 去 `initTopbar`，加 `initLeftNav()`；config 请求保留 | 小改 |
| `topbar.js` | 顶栏压缩 + readProgress + syncNav | 文件删除；syncNav→leftnav，进度→floating/toc | 删除 |
| `leftnav.js` | 不存在 | 新增：7 项计数聚合 + `.is-active` 高亮 | 新增 |
| `menu.js` | trigger `#menuTrigger`（菱形） | trigger `#menuEntry`（文字项）；列内容与开合逻辑复用 | 小改 |
| `siteIdentity.js` | `.brand-jp/.brand-sub`、`.rail--right .rail-vertical`、96px avatar + ring | `.ln-site-jp/.ln-site-sub`、`.ln-vertical`、38px `.avatar-sm`（无 ring） | 改选择器 |
| `rails.js` | `renderUpdates`(UPDATE) + cloud + now | 删 UPDATE；加 profile + cat-list；cloud/now 复用；加 `has-toc` 守卫 | 改造 |
| `toc.js` | 替换右栏为 TOC drawer + 移动抽屉 | TOC + RELATED + PROGRESS；选择器和结构按 v2 | 改造 |
| `home.js` | 中栏有 `#homeFilters` 分类 chips | **删除筛选**（右栏已有分类） | 小改 |
| `articleDetail.js` | toc.build 传 tocJson/prose | 增传 `neighbors` 与 `progress` 宿主 | 小改 |
| `about.js` | `overrideRail()` 写右栏 SINCE badge + 120px 头像 | 删 override；头像建议移除（全站仅一枚） | 改造 |
| `archive.js` | `overrideRail()` 写右栏年份跳转 | 删 override；年份跳转移入中栏/交给全屏菜单 | 改造 |
| `notes.js` | `overrideRail()` 写右栏 NOTES COUNT | 删 override | 改造 |

---

## 3. DOM 骨架方案（index.html 新骨架草图）

### 3.1 结构草图

> 与 router 的约定：**`#view` 必须仍是 `<main>` 且 id/class 不变**；router 只替换它的 innerHTML。`body[data-layout]` 仍由 router 设置。

```html
<body data-layout="site">

  <!-- 纸纹：保持现状 -->
  <div class="paper-grain" aria-hidden="true"><svg>…feTurbulence…</svg></div>

  <!-- v2 三区框架（保留 .canvas 容器名，减少 media query 改动面） -->
  <div class="canvas"><!-- grid: 196px minmax(0,1fr) 208px -->

    <!-- ① 左栏：全站常驻，所有页面 DOM 与视觉一致 -->
    <aside class="leftnav" id="railLeft" aria-label="站点标识与常驻导航">
      <a class="ln-brand" href="/" data-link>
        <span class="avatar-sm" id="lnAvatar"><span class="avatar-glyph">錬</span></span>
        <span class="ln-brand-text">
          <b class="ln-site-jp">ZTGD の小窝</b>
          <small class="ln-site-sub">錬金術士のノート</small>
        </span>
      </a>

      <div class="ln-vertical">不思議と出逢う、夢を見た。</div>

      <!-- 7 项常驻导航：链接静态写在 HTML，JS 只填计数 + 高亮，避免重绘 -->
      <ul class="ln-menu" id="lnMenu" aria-label="主导航">
        <li><a href="/"          data-nav="home"       data-link class="is-active">HOME     <em data-count="home">01</em></a></li>
        <li><a href="/articles"  data-nav="articles"   data-link>ARTICLES <em data-count="articles">→</em></a></li>
        <li><a href="/notes"     data-nav="notes"      data-link>NOTES    <em data-count="notes">→</em></a></li>
        <li><a href="/category"  data-nav="categories" data-link>CATEGORY <em data-count="categories">→</em></a></li>
        <li><a href="/archive"   data-nav="archive"    data-link>ARCHIVE  <em data-count="archive">→</em></a></li>
        <li><a href="/about"     data-nav="about"      data-link>ABOUT    <em>→</em></a></li>
        <li><a href="/links"     data-nav="links"      data-link>LINKS    <em>→</em></a></li>
      </ul>

      <!-- 文字入口：用 <button> 不被 router 的 a[data-link] 拦截 -->
      <button class="menu-entry" id="menuEntry" type="button"
              aria-expanded="false" aria-controls="menuOverlay">全部栏目 <em>MENU</em></button>

      <div class="ln-bottom">
        <button class="ln-ico" id="searchTrigger" type="button" aria-label="搜索">⌕</button>
        <a class="ln-ico" href="/rss.xml" data-rail="rss" aria-label="RSS">RSS</a>
      </div>
    </aside>

    <!-- ② 中栏：唯一变化区，router 只改这里 -->
    <main id="view" class="view" tabindex="-1"></main>

    <!-- ③ 右栏：常规页常驻；文章页整块切为 TOC/RELATED/PROGRESS -->
    <aside class="rightcol" id="railRight" aria-label="常驻次要信息">
      <div class="widget profile" id="railProfile"></div>
      <div class="widget">
        <h4 class="en-label">TAG CLOUD</h4>
        <div class="tagcloud" id="railCloud"></div>
      </div>
      <div class="widget">
        <h4 class="en-label">CATEGORY</h4>
        <ul class="cat-list" id="railCats"></ul>
      </div>
      <div class="rail-badge" id="railNow"></div>
    </aside>

  </div>

  <!-- 全屏菜单：结构/id 全部保持，只改触发器与配色 -->
  <div class="menu-overlay" id="menuOverlay" aria-hidden="true" role="dialog" aria-modal="true">
    <button class="menu-close" id="menuClose" type="button" aria-label="关闭菜单">×</button>
    <div class="menu-columns" id="menuColumns" data-motion="stagger" data-motion-group="menu"></div>
    <div class="menu-footer">
      <span>© <span id="menuYear"></span> <span id="menuFooterSite">ZTGD 的小窝</span></span>
      <span class="menu-footer-sep">✦</span>
      <span id="menuFooterText">与不可思议相逢，做了一个梦</span>
    </div>
  </div>

  <!-- 搜索面板：id 全部保持，searchPanel.js 零改动 -->
  <div class="search-panel" id="searchPanel" aria-hidden="true" role="dialog" aria-modal="true">
    <div class="search-inner">
      <button class="search-close" id="searchClose" type="button" aria-label="关闭搜索">×</button>
      <div class="search-label">SEARCH THE ATELIER</div>
      <input type="search" id="searchInput" placeholder="搜索文章、标签、说说…" autocomplete="off">
      <div class="search-hint">输入关键词即时检索 · ESC 关闭</div>
      <div class="search-results" id="searchResults"></div>
    </div>
  </div>

  <!-- 页脚：完全保持 -->
  <footer class="site-footer">…<span id="footerYear"></span>…<div id="footerBeian"></div></footer>

  <script src="/assets/js/beian-days.js"></script>
  <script src="/assets/js/timezone.js"></script>
  <script type="module" src="/assets/js/main.js"></script>
  <script>/* motion.css 延迟加载，保持不变 */</script>
</body>
```

### 3.2 必须保留的 id 清单（改骨架时逐个核对）

`#view` · `#railLeft` · `#railRight` · `#railProfile` · `#railCloud` · `#railCats` · `#railNow` · `#lnMenu` · `#menuEntry` · `#searchTrigger` · `#menuOverlay` · `#menuColumns` · `#menuClose` · `#menuYear` · `#menuFooterSite` · `#menuFooterText` · `#searchPanel` · `#searchInput` · `#searchResults` · `#searchClose` · `#footerYear` · `#footerBeian`

> `footer.js` 依赖 `menuYear/footerYear/menuFooterSite/menuFooterText/footerBeian`；`searchPanel.js` 依赖 `searchTrigger/searchInput/searchResults/searchClose`；`menu.js` 依赖 `menuOverlay/menuColumns/menuClose`。**漏一个就是线上 500/空白组件。**

### 3.3 关键设计决策

1. **7 项导航链接静态写在 HTML**：JS 只更新 `[data-count]` 和 `.is-active`，不重写 `ln-menu.innerHTML`——避免计数请求回来时闪一下、也避免键盘焦点丢失。
2. **`#menuEntry` 用 `<button>`**：设计稿是 `<a href="#">`，但 `<button>` 语义更准且不会被 router 的 `a[data-link]` 拦截。
3. **`#searchTrigger` id 不变**：`searchPanel.js` 依赖它，元素从顶栏搬到左栏即可，JS 零改动。
4. **右栏拆成 4 个稳定宿主**：`railProfile / railCloud / railCats / railNow`，`rails.js` 只写这 4 个 host，TOC 整块替换时不影响宿主定义。

---

## 4. 组件迁移映射表（v1 → v2）

| v1 组件/文件 | v2 处置 | 数据来自 | 备注 |
| --- | --- | --- | --- |
| `topbar.js` — 压缩 | **删除** | — | 无顶栏 |
| `topbar.js` — readProgress scaleX | 迁移到 `toc.js` 的 PROGRESS widget + `floating.js` | `scroll.onScroll({progress})` | M09 |
| `topbar.js` — syncNav | 迁移到 **`leftnav.js`** | `store.state.route.path` | 高亮映射见 4.1 |
| `siteIdentity.js` | 改造 | `/api/site/config` → `site.*` | 站名/副标题/竖排标语/38px 徽章 |
| `rails.js` — renderUpdates | **删除** | — | v2 左栏禁止出现文章列表（纪律 1） |
| `rails.js` — renderCloud | 复用（移到 `.tagcloud`） | `config.tags[{name,slug,count}]` | 12 个上限 |
| `rails.js` — renderNow | 复用（改为 `.rail-badge` 角标样式） | `config.site.nowReading` | 支持字符串 JSON |
| `rails.js` — renderProfile | **新增** | `config.site.introZh / siteName / siteNameSub` | 纯文字，**无头像** |
| `rails.js` — renderCats | **新增** | `config.categories[{name,slug,count}]` | 5 项带计数 |
| `menu.js` — trigger | 改 `#menuTrigger` → `#menuEntry` | — | 开合逻辑不动 |
| `menu.js` — 6 列内容 | 复用 | `config.categories`, `config.site.specialLinks`, 年份(前端算) | HOME/ARTICLES/NOTES/ARCHIVE/SPECIAL/ABOUT 已匹配 |
| `toc.js` | 改造 | `article.tocJson` 或正文 h2/h3 `[data-toc-id]` + `neighbors` + scroll | 右栏文章页专用 |
| `searchPanel.js` | 保持 | `/api/search` | id 不变 |
| `floating.js` | 微调（进度条） | `scroll.progress` | 保留回顶/评论 |
| `footer.js` / `comments.js` | 保持 | — | 无回归 |
| `home.js` — `#homeFilters` | **删除**（中栏不放筛选） | — | 保留分页 |
| `about.js` / `archive.js` / `notes.js` — `overrideRail` | **删除**（右栏必须常驻） | — | 见 C1 |
| `articles.js` — filters | 保持 | `config.categories` | 列表页筛选保留 |

### 4.1 左栏导航高亮映射（`leftnav.js` 的 `syncNav`）

沿用 `topbar.js` 已有判定，仅把选择器换成 `#lnMenu a[data-nav]`：

| data-nav | 激活条件（`route.path`） |
| --- | --- |
| `home` | `=== '/'` |
| `articles` | 以 `/articles` / `/category` / `/tag` 开头，或匹配 `/^\/\d{4}\//` |
| `notes` | 以 `/notes` 开头 |
| `categories` | 以 `/category` 开头 |
| `archive` | 以 `/archive` 开头 |
| `about` | 以 `/about` 或 `/links` 开头 |
| `links` | 以 `/links` 开头（与 about 可同时亮，设计稿 ABOUT/LINKS 均无计数，属装饰性入口） |

> 多个 nav 同时命中属预期（如 `/category/foo` 让 ARTICLES 与 CATEGORY 同亮）；如需严格单选，以 `categories` 优先。

---

## 5. 左栏计数数据来源（关键，逐项）

**原则**：只用现有只读端点，前端聚合；任一项失败就显示 `→`，绝不硬编码设计稿里的 42/24/06/21—26 这些**演示数字**。

### 5.1 一次聚合的调用清单

在 `leftnav.js` 的 `initLeftNav()` 里发一次（可与 `main.js` 的 config 请求并行）：

```js
Promise.all([
  api.get('/api/articles', { pageSize: 1 }),  // → { total, ... }
  api.get('/api/notes/stats'),                // → [{year,count}, ...]
  api.get('/api/archive/years')               // → [{year,count}, ...]
]).then(...)
```

`config.categories.length` 直接从 `store.state.categories` 取（config 到达后订阅更新）。

### 5.2 七项逐项映射

| # | 导航项 | 设计稿值 | 数据来源（现有 API / 字段） | 前端计算 | 失败降级 |
| --- | --- | --- | --- | --- | --- |
| 1 | HOME | `01` | 无对应实体计数 | 设计常量 `01`（代表首页分区序号，非业务数据） | 恒为 `01` |
| 2 | ARTICLES | `42` | `GET /api/articles?pageSize=1` → `data.total`（`articleService.list` 已返回 `total`，按 `status='published'` 过滤） | 直接取 `total` | `→` |
| 3 | NOTES | `24` | `GET /api/notes/stats` → `[{year,count}]`（`noteService.stats()` 已按 published + 北京时区分组） | `sum(count)` | `→` |
| 4 | CATEGORY | `06` | `GET /api/site/config` → `data.categories[]`（SQL 已 `COUNT(a.id)` 且过滤 published） | `categories.length` | `→` |
| 5 | ARCHIVE | `21—26` | `GET /api/archive/years` → `[{year,count}]`（`archiveService.years()` 已按北京时区） | 取 `min/max` 年份，截后两位 → `21—26`；空数组 → `→` | `→` |
| 6 | ABOUT | `→` | 无计数语义 | 静态 `→` | 恒为 `→` |
| 7 | LINKS | `→` | 无计数语义 | 静态 `→` | 恒为 `→` |

> **为什么这样取而不改后端**：`articleService.list()`、`noteService.stats()`、`archiveService.years()`、`site.js /config` 四个端点都已存在且字段齐全；新增后端字段会触碰数据库/配置，违反用户硬约束。多出的 3 个请求都是轻量只读查询，个人站规模下开销可忽略。

### 5.3 降级与边界

- 每项 `Promise.all` 内部用 `.catch(() => '→')` **逐项**兜底，不能因为一个失败让整栏计数全空。
- `[data-count]` 初始值是 `→`，请求回来再覆盖，首屏无闪烁。
- HOME 的 `01` 是设计稿常量；若产品认为应是文章数，需用户确认（见第 9 章）。
- 计数格式：数字直接用字符串；年份区间用 `—`（em dash）连接后两位。

---

## 6. CSS 改造方案

### 6.1 tokens.css

```css
:root {
  /* 栅格 v2 定稿 */
  --rail-left: 196px;
  --rail-right: 208px;
  --canvas-max: 1180px;
  --gap-canvas: 28px;
  --frame-top: 24px;        /* 新增：左右栏 sticky top，替代原 topbar-h 偏移 */
  --canvas-pad-x: 30px;     /* 新增：画布左右 padding */

  /* 移除引用：--topbar-h / --topbar-h-compact（无顶栏后无意义，可保留 token 但不被使用） */
  /* 头像徽章 */
  --avatar-sm: 38px;
}
```

> **色彩待裁决**：`tokens.css` 现 `--rose:#9b6d5f`，设计稿/规范是 `--rose:#B98A76`。改为规范值会让全站主色变亮（更贴近稿）。建议按稿对齐，但列入第 9 章待确认，默认执行「对齐规范」。`--rose-deep:#9C6F5C` 已一致。

### 6.2 layout.css（三栏栅格）

```css
.canvas {
  position: relative; z-index: 2;
  max-width: var(--canvas-max);
  margin: 0 auto;
  padding: var(--frame-top) var(--canvas-pad-x) 0;
  display: grid;
  grid-template-columns: var(--rail-left) minmax(0, 1fr) var(--rail-right);
  gap: var(--gap-canvas);
  align-items: start;
}
.leftnav, .rightcol {
  position: sticky;
  top: var(--frame-top);
  align-self: start;
  max-height: calc(100vh - var(--frame-top) * 2);
}
.leftnav { border-right: 1px solid var(--line); padding-right: 22px; }
.rightcol { border-left: 1px solid var(--line); padding-left: 20px; }
.view { min-width: 0; min-height: 60vh; outline: none; }
```

**删除**：全部 `.topbar / .topbar__bg / .topbar__wash / .topbar__content / .topbar__progress` 规则；`admin/login` 隐藏规则里的 `.topbar` 项。

**响应式 4 断点**（按 `DESIGN_SPEC.md` 第 6 章）：

| 断点 | 规则 |
| --- | --- |
| `≥1200px` | 默认三栏 `196 / 1fr / 208` |
| `992–1199px` | `--rail-right:150px`；`.tagcloud` 两列 |
| `768–991px` | 隐藏 `.rightcol`；`--rail-left:150px`；`.canvas` 两列 |
| `<768px` | `.canvas` 单列 flex；`.leftnav` 顶部横条（`.ln-vertical` 改横排、导航横向滚动、徽章缩小）；`.rightcol` 用 `order:3` 排到 `#view` 之后（实现「内容移到页面底部」）；文章卡片单列；TOC 抽屉见 6.4 |

```css
@media (max-width: 767px) {
  .canvas { display: flex; flex-direction: column; gap: 16px; padding: 16px; }
  .leftnav { order: 1; position: static; max-height: none; border-right: 0;
             border-bottom: 1px solid var(--line); padding: 0 0 12px; }
  .ln-menu { display: flex; overflow-x: auto; gap: 8px; }
  .ln-vertical { writing-mode: horizontal-tb; height: auto; }
  .view { order: 2; }
  .rightcol { order: 3; position: static; max-height: none; border-left: 0;
              border-top: 1px solid var(--line); padding: 16px 0 0; }
}
```

### 6.3 components.css（组件外观）

**删除**（顶栏/菱形/旧左栏/旧右栏专属）：
`.brand, .brand-crest, .crest-ring, .crest-letters, .brand-text, .brand-jp, .brand-sub, .topnav*, .top-tools, .icon-btn, .diamond-btn*, .menu-lines, .menu-badge, .avatar-rail, .avatar-frame(96px), .avatar-ring, .avatar-plate, .rail-updates*, .rail-links, .rail-vertical(右栏版), .rail-cloud, .rail-now`

**新增**（对应设计稿 47–142 行）：

| 选择器 | 规格要点 |
| --- | --- |
| `.ln-brand` | flex 对齐；下边框 1px line；`padding-bottom:14px` |
| `.avatar-sm` | `38×38`，1.5px gold 边，径向渐变底，中心「錬」17px serif；**无 ring 元素** |
| `.ln-brand-text b/small` | 站名 13px serif / 副标 9px Georgia letter-spacing .1em |
| `.ln-vertical` | `writing-mode:vertical-rl`；11px/1.9 serif；letter-spacing .22em；`height:96px`；右侧 rose-pale 细线；M07 浮动 |
| `.ln-menu a` | 11px Georgia 大写 + `em` 计数 9px；`padding:8px 10px`；左边框 2px transparent；hover 左移 padding + 淡底；`.is-active` rose 淡底 + rose 左边框 |
| `.menu-entry` | 上边框 1px line；rose-deep 文字；右侧 `MENU` 小字；M03 hover 左移 2px |
| `.ln-bottom` / `.ln-ico` | `26×26`，1px line 边框，⌕ 与 RSS 两枚 |
| `.rightcol .widget` | 下边框 1px line + `padding-bottom/margin-bottom:16px`；末项去边框 |
| `.profile` | 纯文字：b 14px serif rose-deep / small 10px Georgia / p 11px serif；**无头像** |
| `.tagcloud span` | 10px，1px line 边，半透纸白底，hover rose 边 |
| `.cat-list li` | 11px，点线下边框，两端对齐，`em` 为 9px 计数 |
| `.rail-badge` | 2px accent 边 + `::before/::after` 四角星 ✦（全站 accent 第 1 处） |
| `.toc-title/.toc/.toc li.on` | 目录 + 2px 指示条（M08 scaleY） |
| `.related/.progress` | 文章页右栏相关阅读与进度条 |

**改造**：`.menu-overlay` 遮罩改 `rgba(156,111,92,.93)`；`.menu-column` 6 栏 + 半透明白分隔线；`.menu-close` hover rotate 90°；`.chip/.pager/.post/.filters` 微调到稿的字号（正文 12–13px，meta 10px）。

**移动 TOC 抽屉选择器**：把 `body.has-toc .rail--right …` 全部改为 `body.has-toc .rightcol …`（同时 `toc.js` 生成的 DOM 类名保持一致）。

### 6.4 motion.css（M01–M13 重排）

| 编号 | 触发 | 实现位置 | 时长/曲线/延迟 |
| --- | --- | --- | --- |
| M01 | 中栏路由切换 | `.view.is-leaving/.is-entering/.is-ready`（现有） | 360ms out-quint；离场 180ms |
| M02 | 列表卡片入场 | `.motion-fade.is-shown`（`observeList`） | 480ms out-quint，逐项 70ms，一批≤8 |
| M03 | 「全部栏目」hover | `.menu-entry:hover`（纯 CSS） | 180ms standard，色变 + translateX 2px |
| M04 | 菜单遮罩 | `.menu-overlay` opacity | 280ms standard |
| M05 | 菜单分栏入场 | `.motion-stagger.is-shown`（`stagger`） | 420ms out-quint，逐栏 60ms |
| M06 | 菜单收起 | `.motion-stagger--out.is-shown` | 260ms in-out-quart，reverse |
| M07 | 竖排标语浮动 | `.ln-vertical` 循环 | 7s standard，translateY 0→-6→0 |
| M08 | TOC 高亮 | `.toc-indicator` | 260ms out-quint，scaleY(.3→1) |
| M09 | 阅读进度 | `.progress-bar i` / `#floatProgress` | 60ms linear，scaleX(0→1) origin left |
| M10 | 链接/按钮 hover | `a:hover/.chip:hover` | 180ms standard |
| M11 | 图片懒加载 | `.motion-image.is-shown` | 400ms out-quint，scale 1.02→1 |
| M12 | 评论区展开 | `.note-content.is-expanded`（noteExpand） | 240ms standard |
| M13 | 404 徽章晃动 | `.nf-badge.is-shaking` | 600ms out-back，延迟 200ms |

**删除的 v1 动效**：`.topbar__bg/__wash/__content` 压缩、`.diamond-btn`/`.menu-lines`/`.menu-badge` 旋转、`.avatar-ring` 呼吸（ring 元素已删）。

**降级块**（`motion.css` + `motion.js` 双处同步）：

```css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration:.01ms!important; animation-iteration-count:1!important;
    transition-duration:var(--dur-reduced)!important; scroll-behavior:auto!important;
  }
  .view.is-leaving,.view.is-entering,.view.is-ready { transform:none!important; }
  .ln-vertical { animation:none!important; transform:none!important; } /* M07 必须关 */
  .motion-stagger,.motion-stagger.is-shown,.motion-fade,.motion-fade.is-shown {
    opacity:1!important; transform:none!important; animation:none!important;
  } /* M05 stagger 降级为同时显示 */
}
```

> `motion.js` 的 `observeList` 修复（逐项放行所有 intersecting entry + Set 防重复）**必须原样保留**，禁止回退到 `slice(0,batchSize)` 版本——那是上一轮修掉的永久隐藏 bug。

### 6.5 跨文件约定

- **命名**：左栏 `.ln-*`（`ln-brand/ln-vertical/ln-menu/menu-entry/ln-bottom/ln-ico`）；右栏 `.widget/.profile/.tagcloud/.cat-list/.rail-badge`；文章页 `.toc-*/.related/.progress`。沿用 `.is-active` 表选中、`.is-open` 表浮层、`.is-shown` 表动效入场。
- **数据契约**：所有 API 经 `api.get` 解包为裸 `data`；计数缺失一律 `→`；日期展示统一走 `dom.js` 的北京时间格式化。
- **动效纪律**：只动 `transform/opacity`；循环动画同屏 ≤3 个（本轮只剩 M07 一个常驻循环）；`prefers-reduced-motion` 下位移动效全部关闭。
- **中文注释**：新增/改造逻辑写「为什么这么做」，尤其 M05 降级、`has-toc` 守卫、计数逐项降级三处。
- **零新增依赖 / Node 16.9**：不引包、不引构建工具；前端保持保守 ESM 语法。

---

## 7. 数据结构与接口（classDiagram）

```mermaid
classDiagram
    %% ===== 数据模型（现有 API 已提供，零新增字段）=====
    class SiteConfig {
        +String siteName
        +String siteNameJp
        +String siteNameSub
        +String avatarUrl
        +Boolean avatarRing
        +String verticalSlogan
        +String introZh
        +String since
        +Object nowReading
        +Array specialLinks
        +String rssUrl
    }
    class Category {
        +Number id
        +String name
        +String slug
        +Number count
    }
    class Tag {
        +Number id
        +String name
        +String slug
        +Number count
    }
    class ArticleSummary {
        +Number id
        +String title
        +String url
        +String publishedAt
        +Number wordCount
        +Number viewCount
    }
    class ArticleDetail {
        +String contentHtml
        +Array tocJson
        +Object neighbors
        +Boolean allowComment
    }
    class ArchiveYear {
        +Number year
        +Number count
    }
    class NavStats {
        +Number articlesTotal
        +Number notesTotal
        +Number categoriesCount
        +String archiveRange
    }

    %% ===== 前端常驻组件 =====
    class Router {
        -Array routes
        -Object currentView
        +register(pattern, factory, layout)
        +navigate(rawPath, options)
        +swap(html, layout)
        -beforeLeave(view)
        -enter(view)
    }
    class Store {
        -Object state
        +getState()
        +setState(patch)
        +subscribe(fn)
    }
    class LeftNav {
        -Object counts
        +initLeftNav()
        -loadNavStats()
        -syncNav(routePath)
        -renderCounts(state)
    }
    class Menu {
        -Boolean isOpen
        +initMenu()
        +open()
        +close()
        -buildColumns(state)
    }
    class SiteIdentity {
        +initSiteIdentity()
        +avatarHtml(site, extraClass)
        +resolveUrl(value, fallback)
        -apply(site)
    }
    class Rails {
        +initRails()
        -renderProfile(site)
        -renderCloud(tags)
        -renderCats(categories)
        -renderNow(site)
        -hasToc()
    }
    class TocController {
        +build(options) TocHandle
        -extractFromProse(prose)
        -cachePositions(prose)
        -setActive(index)
    }
    class SearchPanel {
        +initSearchPanel()
        +open()
        +close()
    }
    class MotionKit {
        +isReduced()
        +stagger(nodes, options)
        +observeList(nodes, options)
        +scrollToY(targetY, duration)
    }
    class ArticleDetailView {
        +render() String
        +mount()
        +destroy()
    }

    %% ===== 关系 =====
    Router --> Store : setState(route)
    LeftNav --> Store : subscribe / setState(navStats)
    LeftNav --> NavStats : 聚合填充
    Menu --> Store : subscribe(categories/site)
    Menu --> SiteIdentity : resolveUrl
    SiteIdentity --> SiteConfig : 读 site.*
    Rails --> Store : subscribe(config)
    Rails --> Category : cat-list
    Rails --> Tag : tagcloud
    Rails ..> TocController : has-toc 守卫（互斥）
    TocController --> ArticleDetail : tocJson/neighbors
    TocController --> MotionKit : scrollToY / isReduced
    ArticleDetailView --> TocController : build()
    ArticleDetailView --> ArticleDetail : API data
    NavStats ..> ArticleSummary : /api/articles total
    NavStats ..> ArchiveYear : /api/archive/years
```

---

## 8. 程序调用流程（sequenceDiagram）

```mermaid
sequenceDiagram
    autonumber
    participant U as 读者浏览器
    participant M as main.js
    participant R as Router
    participant LN as LeftNav
    participant API as 现有只读 API
    participant ST as Store
    participant RA as Rails
    participant V as View(#view)
    participant TC as TocController
    participant MN as Menu

    %% ---- 流程 1：首屏启动 ----
    U->>M: 载入 index.html
    M->>R: start() + navigate(当前路径, replace)
    R->>ST: setState(route)
    ST-->>LN: 通知 route → syncNav 高亮
    R->>V: factory() → render() → swap(innerHTML)
    R->>V: enter() → mount()
    M->>API: GET /api/site/config
    M->>LN: initLeftNav()
    par 计数聚合
        LN->>API: GET /api/articles?pageSize=1
        LN->>API: GET /api/notes/stats
        LN->>API: GET /api/archive/years
    end
    API-->>LN: total / stats[] / years[]
    LN->>ST: setState(navStats)
    LN->>LN: renderCounts() 填 [data-count]（失败项 →）
    API-->>M: config
    M->>ST: setState(config)
    ST-->>RA: 订阅触发 → profile/cloud/cats/now 重绘
    ST-->>MN: 订阅触发 → buildColumns 6 栏

    %% ---- 流程 2：切页（左右栏不动）----
    U->>R: 点击 ln-menu 的 a[data-link]
    R->>V: beforeLeave → destroy()（180ms）
    R->>V: render() → swap() 只改 #view
    R->>ST: setState(route)
    ST-->>LN: syncNav 更新高亮（仅类名变化，DOM 不重建）
    Note over RA,LN: 左右栏 DOM 与视觉保持不变

    %% ---- 流程 3：进入文章详情（右栏切 TOC）----
    U->>R: 点击文章卡片
    R->>V: articleDetail.render() → GET /api/articles/by-path
    V->>V: mount()
    V->>TC: build({tocJson, prose, neighbors})
    TC->>RA: 保存 #railRight.innerHTML
    TC->>TC: 整块替换为 TOC + RELATED + PROGRESS
    TC->>TC: body.classList.add('has-toc')
    TC->>ST: 订阅 scroll → setActive + progress scaleX
    Note over RA: 此期间 Rails 的 store 更新被 has-toc 守卫跳过
    U->>R: 离开文章页
    R->>V: destroy() → TC.destroy() 恢复右栏 + 移除 has-toc

    %% ---- 流程 4：全屏菜单 ----
    U->>MN: 点击左栏 #menuEntry
    MN->>MN: open() → is-open + stagger(6栏, 60ms)
    U->>MN: ESC / 点 × / 点遮罩
    MN->>MN: close() → stagger out(reverse) → is-open 移除
```

---

## 9. 待明确事项（Anything UNCLEAR）

| # | 事项 | 建议默认（工程按此执行，除非用户否决） |
| --- | --- | --- |
| 1 | 左栏 HOME 的 `01` 是设计稿常量还是业务计数？ | 按稿取常量 `01`（无对应实体）。若要显示文章数需用户确认。 |
| 2 | `--rose` 是否从现值 `#9b6d5f` 对齐到规范 `#B98A76`？ | 按稿对齐（会小幅提亮主色）。若希望「配色完全不变」则保留现值。 |
| 3 | 归档页「年份跳转」去处：设计稿说右栏常驻，但旧实现放在右栏 | 移入归档中栏顶部（或依赖全屏菜单 ARCHIVE 栏），右栏保持常驻 widget。 |
| 4 | 关于页 120px 大头像是否移除？ | 建议移除（「头像全站仅一枚」纪律），中栏改纯文字简介 + SKILLS + CONTACT。 |
| 5 | 设计稿的「布局对比」标签与「高亮常驻区域」开关 | 确认不进生产（仅设计演示）。 |
| 6 | 左栏 ABOUT/LINKS 无计数（→）是否与 ARTICLES/CATEGORY 同时高亮冲突 | 允许装饰性同时高亮；如要严格单选，以更具体的路由优先。 |

> 除上述 6 项外无阻塞性问题；所有项都有可用默认值，工程师不必等待即可开工。

---

## 10. 依赖包（Required Packages）

**零新增依赖**。`package.json` / `package-lock.json` 不动。

```text
（无）— 本轮为纯前端布局重构 + CSS，沿用现有 8 个生产依赖与原生 ES Modules。
```

---

## 11. 任务列表（按依赖顺序，共 5 个）

> 遵循「≤5 任务、首任务为基础设施、每任务≥3 个相关文件、按模块分层、依赖尽量短」的原则。

### T01 · 骨架与栅格基础设施 〔P0〕
- **源文件**：`index.html`、`assets/css/tokens.css`、`assets/css/layout.css`、`assets/css/base.css`
- **依赖**：无
- **内容**：删除 topbar；按第 3 章骨架重建三区与全部 id；tokens 改栅格值；layout 三栏栅格 + sticky + 4 断点；base 的 scroll-margin-top。
- **验收点**：① 全站无 `.topbar` 元素；② 三栏 `196/1fr/208`、gap 28、max 1180；③ 第 3.2 节 id 清单逐个存在；④ 4 个断点无溢出/重叠；⑤ `#view` 的 id/class 未变，router 仍能挂载。

### T02 · 常驻左栏 + 全屏菜单 〔P0〕
- **源文件**：`assets/js/components/leftnav.js`(新增)、`assets/js/components/menu.js`、`assets/js/components/siteIdentity.js`、`assets/js/components/topbar.js`(删除)、`assets/js/main.js`
- **依赖**：T01
- **内容**：7 项计数聚合（第 5 章）+ 导航高亮；trigger 改 `#menuEntry`；站名/标语/38px 头像选择器改到左栏；main 去 `initTopbar` 加 `initLeftNav`。
- **验收点**：① 计数来自 4 个现有 API，断网/失败显示 `→`，无硬编码 42/24；② 左栏在 4 个页面 DOM 完全一致；③ 菜单由「全部栏目」唤出，× / 遮罩 / ESC 三种关闭都生效；④ 头像全站仅一枚 38px；⑤ `searchPanel.js` 零改动仍可用。

### T03 · 常驻右栏 + 文章页 TOC/进度 〔P0〕
- **源文件**：`assets/js/components/rails.js`、`assets/js/components/toc.js`、`assets/js/components/floating.js`、`assets/js/views/articleDetail.js`
- **依赖**：T01
- **内容**：删 UPDATE；右栏补 profile + cat-list；加 `has-toc` 守卫；TOC 改造为 TOC+RELATED+PROGRESS；进度条 scaleX；articleDetail 传 neighbors。
- **验收点**：① 常规页右栏 = profile(无头像)→tagcloud→cat-list→NOW READING；② 文章页右栏切 TOC，高亮随滚动准确，相关阅读与进度条出现；③ 离开文章页右栏完整恢复；④ store 更新不冲掉 TOC；⑤ `observeList` 修复未被回退。

### T04 · 中栏视图按稿收敛 〔P0〕
- **源文件**：`assets/js/views/home.js`、`assets/js/views/about.js`、`assets/js/views/archive.js`、`assets/js/views/notes.js`
- **依赖**：T01
- **内容**：首页删分类筛选；3 个 view 删除 `overrideRail/restoreRail`；归档年份跳转移入中栏；关于页大头像建议移除。
- **验收点**：① 首页中栏无 `.filters`；② 全站切页右栏不再被任何 view 改写；③ 归档年份跳转仍可用；④ 友链申请弹窗、说说展开、评论功能无回归。

### T05 · 组件样式与动效对齐 〔P1〕
- **源文件**：`assets/css/components.css`、`assets/css/motion.css`、`assets/css/admin.css`（`cursors.css` 保持）
- **依赖**：T01（样式按本设计的类名契约编写；T02–T04 合入后做集成验收）
- **内容**：components 删顶栏/菱形/UPDATE/旧右栏样式，新增 `ln-*/rightcol/widget/toc`；motion 按 M01–M13 重排并删旧动效；降级块同步；清理 admin 的 topbar 选择器。
- **验收点**：① `DESIGN_SPEC.md` 第 9 章验收清单逐条通过；② M01–M13 时长/曲线/延迟符合表；③ `prefers-reduced-motion` 下位移动效关闭、stagger 同时显示；④ 同屏循环动画仅 M07 一个；⑤ 光标样式无回归。

### 11.1 任务依赖图

```mermaid
graph LR
    T01[T01 骨架与栅格基础设施 P0] --> T02[T02 常驻左栏+菜单 P0]
    T01 --> T03[T03 常驻右栏+TOC/进度 P0]
    T01 --> T04[T04 中栏视图收敛 P0]
    T01 --> T05[T05 组件样式与动效 P1]
    T02 --> T05
    T03 --> T05
    T04 --> T05
```

---

## 12. 交付与上线提示

- 本轮只改前端静态资源（index.html + assets 下 CSS/JS），**无需 pm2 restart、无需改数据库、无需重新配置**——静态资源 no-cache + ETag，覆盖上传后访客刷新即可。
- 打包 zip 时按原目录结构覆盖；`server/`、`sql/`、`.env` 不进包。
- 建议上线前跑现有验收门：`npm run verify:full` 期望 `PASS=9 SKIP=0 FAIL=0`；光标/observeList 脚本 `check-cursor.js` / `check-observelist.js` 保持全绿。
- QA 重点回归：4 断点截图、`prefers-reduced-motion` 模拟、文章页右栏进/出恢复、友链申请弹窗、说说展开、评论提交、后台不受影响。
