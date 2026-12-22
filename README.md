# ZTGD 的小窝

个人博客 · 纸本文学 + 炼金工房风格。

## 技术栈

- 后端：Node.js（>= 16.9）+ Express 4 + MySQL（mysql2）+ JWT 鉴权
- 前端：原生 ES Module 单页应用（自研轻量 router / store / 组件），无构建步骤
- 部署：PM2 + 宝塔 / Nginx，静态资源与接口同域

## 功能

- 文章（分类、标签、归档、搜索、加密文章、AI 摘要）、碎碎念（Memos 同步）
- 相册、足迹地图、友链与朋友圈、书籍、游戏、音乐播放器、评论、RSS
- 独立后台 `/admin`：内容管理、站点设置、媒体与备份

## 目录结构

```
server.js              # 入口
server/                # config / db / 中间件 / routes / services
assets/                # 前端 css、js（views、components）、图片与字体
sql/                   # schema.sql、seed.sql、migrations/
index.html             # SPA 页面骨架
uploads/               # 运行期上传文件（不入库）
```

## 本地运行

```bash
npm install
cp .env.example .env   # 按需填写数据库、JWT、站点等配置
node server/scripts/seed-admin.js --username admin --password '<强密码>'
npm start
```

默认监听 `PORT`（见 `.env`，示例 3000）。数据库结构见 `sql/schema.sql`。

## 部署

```bash
pm2 start ecosystem.config.js
pm2 restart ztgd-atelier-blog
```

`sql/migrations/` 下为各功能对应的增量 SQL，按日期顺序执行即可（均带幂等保护）。
