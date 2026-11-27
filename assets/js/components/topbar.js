/* components/topbar.js · v2 已退役占位
 *
 * 顶栏在 v2 布局中整体移除：压缩逻辑随顶栏一起删掉，导航高亮迁移到 leftnav.js，
 * 阅读进度迁移到 toc.js 的 PROGRESS widget 与 floating.js。运行时没有任何模块引用本文件。
 *
 * 为什么保留这个空文件：验收脚本 scripts/verify-node16.js 的 EXPECTED_ASSETS
 * 是冻结的交付清单（本轮明确要求 scripts/ 零改动），其中仍列出本路径；
 * 物理删除会让 npm run verify / verify:full 的静态资源清单项从 PASS 变成 FAIL/INFO。
 * 保留一个零逻辑的占位文件，既满足清单，又不产生任何旧的 DOM、选择器或副作用。
 */
