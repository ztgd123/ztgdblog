# 宝塔面板可视化部署教程（ZTGD 的小窝）

本教程面向**已经装好宝塔面板的 Linux 服务器**，以图形界面操作为主线：每一节先说「在面板点哪里、填什么」，命令行只在面板没有对应功能时补充（例如建管理员、导入 SQL、跑验收门）。

全程不需要本机 Windows 环境，也不需要看懂 `docs/DEPLOY.md`；但所有技术口径与它一致。不同宝塔版本菜单名略有差异，找不到时用面板顶部的搜索框搜索关键词（如「Node」「反向代理」「SSL」），或按文中给出的「面板替代路径」操作。

下文中示例域名用 `ztgdblog.icu`，示例目录用 `/www/wwwroot/ztgdblog.icu/atblog`；请把它替换成你自己的域名与目录。

---

## 0. 开始前准备什么

在面板里先确认下面几件事，避免部署到一半才发现环境不对：

1. **面板可访问**：浏览器打开 `http://服务器IP:8888/面板入口`，能登录。
2. **已安装 Nginx**：面板左侧「软件商店」→ 已安装列表里能看到 Nginx。本教程用 Nginx 做反向代理。
3. **域名已解析**：你的域名 A 记录指向这台服务器；否则 Let's Encrypt 申请证书会失败。
4. **端口放通**：云服务器安全组（控制台）和面板「安全」里都放行 **80 / 443**；面板入口端口（如 8888）保持只在自己 IP 白名单开放。
5. **拿到 root 数据库密码**：面板左侧「数据库」→ 右上角「root 密码 / 数据库管理」可查看或重置；导入 SQL 时会用到。
6. **准备好项目文件**：本地的 `atblog` 目录（含 `server.js`、`sql/`、`assets/`、`.env.example`），稍后打包上传。

> 面板「终端」通常在左侧「终端」菜单；如果没有该菜单，用面板顶部搜索框搜索「终端」，或者直接用 SSH 登录服务器执行下面的命令（效果完全一样）。后文所有命令行操作都在这一个终端里执行，保证 Node 版本一致。

---

## 1. 软件商店：装 MySQL、Node 16.9.0、PM2

### 1.1 安装 MySQL 8.4.4

菜单路径：左侧「软件商店」→ 搜索 `MySQL` → 选择版本 **8.4.4** → 「安装」。

填写与确认项：

- 版本：选 **8.4.4**；安装过程会要求设置 root 密码，设成强密码并记下来。
- 若你的面板版本列表里没有 8.4.4（有些面板只到 8.0），选 **8.0 的最新小版本**也能跑：仓库的 `schema.sql` 用的是 `DEFAULT ('')` 表达式默认值，需要 MySQL ≥ 8.0.13。但交付基准是 8.4.4，验收门第 5 项会打印真实版本，部署后请按实际版本记录。
- 认证方式保持默认的 `caching_sha2_password`，不要改成 `mysql_native_password`：mysql2 3.11.5 原生支持前者，验收门会真连库验证。

界面确认：安装完成后，软件商店「已安装」里出现 MySQL，左侧「数据库」菜单可以正常打开。

### 1.2 切换 Node.js 到 16.9.0

菜单路径：左侧「软件商店」→ 安装 **「Node.js版本管理器」** → 打开该插件 → 版本列表里选 **16.9.0** → 点「切换 / 设为当前版本」。

- **必须是 16.9.x**。验收门第 4 项在交付档下对 Node 版本做硬断言，18/20/22 会直接 FAIL；依赖也按 16.9 锁定，`mysql2` 固定 3.11.5。
- 如果面板版本列表里没有 16.9.0：在面板「终端」里装 nvm 后手动安装：

```bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.7/install.sh | bash
source ~/.bashrc
nvm install 16.9.0
nvm use 16.9.0
node -v    # 必须输出 v16.9.0
npm -v     # 通常 7.x / 8.x
```

- 面板切换完一定要在**面板终端**里验证一次 `node -v`（面板 Web 终端有时不会自动加载 nvm 的 PATH）。后续 `npm ci`、seed、验收门都在这个终端里跑，保证用的是同一个 Node。

### 1.3 安装 PM2 管理器

菜单路径：左侧「软件商店」→ 安装 **「PM2管理器」**（部分版本叫「PM2 管理器」）。

界面确认：插件打开后能看到进程列表（初始为空），并且有「添加项目 / 新建项目」入口。

> 为什么要 PM2：它负责守护 Node 进程（崩了自动拉起、开机自启）。本站单机单实例部署，PM2 的实例数必须锁死为 1，原因见第 7 节。

---

## 2. 数据库：建库与专用账号（字符集是关键）

菜单路径：左侧「数据库」→「添加数据库」。

填写项：

| 面板字段 | 填写值 | 说明 |
| --- | --- | --- |
| 数据库名 | `ztgd_atelier_blog` | 与 `sql/schema.sql` 里的库名一致 |
| 用户名 | `ztgd_blog` | 应用专用，不要用 root 连接 |
| 密码 | 自设强密码 | 后面写进 `.env` 的 `DB_PASSWORD` |
| 字符集 / 排序规则 | **utf8mb4 / utf8mb4_0900_ai_ci** | 见下方警告 |
| 访问权限 | 选择「指定数据库」并勾选 `ztgd_atelier_blog` | 不要给所有库的权限 |
| 认证插件（若面板有此项） | `caching_sha2_password` | 与 MySQL 8.4 默认一致 |

**重点警告**：字符集**必须**选 `utf8mb4`，不能选 `utf8`（3 字节）。中文 slug 如 `/2021/03/05/好久不见` 用 3 字节字符集会在入库时被截断，前台表现就是中文 URL 404。如果面板下拉框里没有 `utf8mb4_0900_ai_ci`，选 `utf8mb4` 开头的任意排序规则即可——`schema.sql` 会为每张表显式声明 `utf8mb4 / utf8mb4_0900_ai_ci`，导入后可用第 4 节的 SQL 核对。

界面确认：数据库列表出现 `ztgd_atelier_blog`，点「管理」能打开 phpMyAdmin。

---

## 3. 上传项目与安装依赖

### 3.1 上传

菜单路径：左侧「文件」→ 进入 `/www/wwwroot/ztgdblog.icu/` → 「上传」按钮选择本地打好的 zip → 上传完成后点「解压」。

解压后确认目录结构是 `/www/wwwroot/ztgdblog.icu/atblog/server.js`（**不要**多一层 `atblog/atblog/`）。如果面板上传限制文件大小，可以分卷压缩，或用面板终端 + `rz`/`sftp` 上传。

### 3.2 安装依赖（必须在 16.9 下）

打开左侧「终端」，执行：

```bash
cd /www/wwwroot/ztgdblog.icu/atblog
node -v          # 先确认输出 v16.9.0
npm ci
mkdir -p logs uploads
chmod -R 755 uploads
```

期望输出 `added 115 packages`，且**没有** `EBADENGINE`。

- 为什么用 `npm ci` 而不是 `npm install`：它严格按 `package-lock.json` 装，不会重写版本。当前锁文件是 `lockfileVersion: 2`，Node 16.9 自带的 npm 7 可直接读。
- 如果报 `EBADENGINE`（例如提示 `lru-cache@8` 要求 ≥16.14），说明终端里的 Node 不是 16.9 或依赖被改过，回到 1.2 节重新切换版本。
- `uploads/` 需要 Node 进程可写；面板 Node 项目通常以 root 运行，若你改成了 www 用户，请把该目录属主改为对应用户。
- `logs/` 是 `ecosystem.config.js` 里 PM2 日志的路径，先建好避免首次启动报路径错误。

---

## 4. 导入 SQL（表结构 + 种子）

面板没有「一键执行仓库 SQL」的通用按钮，两条路任选一条；**推荐先用 phpMyAdmin，失败再用终端**。

### 4.1 方式 A：面板数据库 → phpMyAdmin

1. 左侧「数据库」→ 找到 `ztgd_atelier_blog` → 点「管理」进入 phpMyAdmin。
2. 顶部选中数据库 `ztgd_atelier_blog` → 切到「导入」标签。
3. 点「选择文件」，选项目里的 `sql/schema.sql` → 点页面底部「执行」。
4. 成功后**不要关闭页面**，再导入一次 `sql/seed.sql`（同样选库 → 导入 → 执行）。

界面确认：左侧表列表出现 **10 张表**：`admin_user / article / article_tag / category / comment / config / link / note / tag / visit_record`。

### 4.2 方式 B：面板终端

```bash
cd /www/wwwroot/ztgdblog.icu/atblog
mysql -u root -p < sql/schema.sql
mysql -u root -p < sql/seed.sql
mysql -u root -p -e "SELECT COUNT(*) AS tables_count FROM information_schema.TABLES WHERE TABLE_SCHEMA='ztgd_atelier_blog';"
# 期望 tables_count = 10
```

`root` 密码即 0 节记录的那一个；`-p` 后会提示输入（不会回显）。

- 两条导入命令**不能有任何 ERROR**。`schema.sql` 已修复 MySQL 8.4 不允许 TEXT 字面量默认值的问题（改为 `DEFAULT ('')` 表达式默认值），可以直接在 8.4.4 上执行；旧版脚本会报 `ERROR 1101`，遇到时请先更新项目文件。
- `seed.sql` 全部是 `INSERT IGNORE`，重复执行不会覆盖后台改过的配置（5 个分类、18 项 config）。

### 4.3 核对字符集与表数量

在 phpMyAdmin 的「SQL」标签（或面板终端）执行：

```sql
SELECT TABLE_NAME, TABLE_COLLATION
FROM information_schema.TABLES
WHERE TABLE_SCHEMA='ztgd_atelier_blog';
```

期望 10 行，且 `TABLE_COLLATION` 全部是 `utf8mb4_0900_ai_ci`。只要这里不对，中文路径迟早 404，务必先修再往下走。

---

## 5. 建管理员（面板没有对应按钮）

**先做第 6 节配好 `.env`，再回来执行本节**：脚本要从项目根目录的 `.env` 读数据库连接参数。打开面板「终端」：

```bash
cd /www/wwwroot/ztgdblog.icu/atblog
node server/scripts/seed-admin.js --username admin --password '换成你自己的强密码(至少8位)'
```

期望输出：`[INFO] 管理员已就绪: id=1 username=admin affected=1`。

- 密码用 bcryptjs 哈希（成本因子 10）后写入 `admin_user`。
- 重复执行会**重置该账号密码**并清空 `last_login_at`；这是故意提供的找回手段。
- 脚本读取项目根目录的 `.env` 连库；`.env` 不存在或账号密码不对都会报连库失败。
- 交互式方式 `npm run seed` 在非 TTY 的面板终端里可能卡住，始终用带参数的写法。

---

## 6. 用文件管理器编辑 `.env`

菜单路径：左侧「文件」→ `/www/wwwroot/ztgdblog.icu/atblog` → 找到 `.env.example` → 复制一份并命名为 `.env`（若面板隐藏了点开头文件，打开文件管理器右上角的「显示隐藏文件」开关）→ 右键 `.env` →「编辑」，填入：

```dotenv
NODE_ENV=production
PORT=3210
# 进程时区，只影响日志时间戳与「本地 Date」类计算。
# 文章时间的展示与录入走 assets/js/timezone.js 的固定 +8 换算，不读这个值，填错也不会错 8 小时
TZ=Asia/Shanghai
TRUST_PROXY=1
SITE_URL=https://ztgdblog.icu

DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=ztgd_blog
DB_PASSWORD=第2节设置的数据库密码
DB_NAME=ztgd_atelier_blog
DB_POOL_SIZE=10

JWT_SECRET=在面板终端生成的第1串随机值
IP_PEPPER=在面板终端生成的第2串随机值
COOKIE_NAME=atblog_token
COOKIE_SECURE=true

UPLOAD_DIR=uploads
UPLOAD_MAX_MB=5
LOG_LEVEL=info
```

两个密钥在面板「终端」里生成（**跑两次，取两个不同的值**）：

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

第一串填 `JWT_SECRET`，第二串填 `IP_PEPPER`。

关键项说明：

| 变量 | 生产值 | 为什么 |
| --- | --- | --- |
| `NODE_ENV` | `production` | 生产档缺 `JWT_SECRET` / `IP_PEPPER` 会**直接启动失败**，避免落到可猜的默认值 |
| `PORT` | `3210` | Node 进程监听的本地端口，反代指向它；不要用 80/443（交给 Nginx） |
| `TRUST_PROXY` | `1` | 经过一层 Nginx 反代，应用才认得 `X-Forwarded-For` 里的真实客户端 IP，否则限流拿到的是 127.0.0.1 |
| `SITE_URL` | `https://你的域名` | RSS 生成绝对链接用，必须带 `https://` 且不要尾斜杠 |
| `COOKIE_SECURE` | `true` | 全站 HTTPS 必须开；否则浏览器不回传 Cookie，登录后一刷新就掉 |
| `UPLOAD_DIR` | `uploads` | 相对**进程工作目录**解析，所以第 7 节的运行目录必须是项目根 |

> `.env` 含密钥，文件管理器编辑完记得保存，并确认权限不外泄（面板用户可读即可）。改完 `.env` **必须重启 PM2 进程**才生效，见第 7 节与第 13 节。

---

## 7. 添加 Node 项目（PM2）

菜单路径有两种，面板版本不同二选一：

- 左侧「网站」→「Node 项目」→「添加项目」；或
- 左侧「软件商店」→ 已安装「PM2管理器」→ 打开插件 →「添加项目」。

填写项：

| 面板字段 | 填写值 |
| --- | --- |
| 项目名称 | `ztgd-atelier-blog` |
| 运行目录 / 项目目录 | `/www/wwwroot/ztgdblog.icu/atblog`（**必须是项目根**） |
| 启动文件 | `server.js`（若面板支持选配置文件，优先选 `ecosystem.config.js`） |
| 包管理器 | `npm` |
| Node 版本 | `16.9.0`（版本管理器当前版本） |
| 启动方式 | `PM2` |
| 运行端口 | `3210`（与 `.env` 一致） |
| **实例数 / 进程数** | **1** |
| 运行模式 | `fork`（不要用 `cluster` / 多实例） |

界面确认：项目列表里出现 `ztgd-atelier-blog`，状态为「运行中」，点「日志」能看到 `服务已启动: http://0.0.0.0:3210 (production, Node v16.9.0)` 类似输出。

**为什么实例数只能是 1**：限流器的第一层是**进程内 Map**（浏览量 30 分钟去重、登录失败 5 次/10 分钟、评论 30 秒间隔）。多实例会让每个进程各自计数，防刷直接失效；数据库唯一键只能兜住「点赞永久唯一」，兜不住「30 分钟浏览量去重」。仓库里的 `ecosystem.config.js` 已固定 `instances: 1`、`exec_mode: 'fork'`、日志路径 `logs/pm2-*.log`，如果面板允许选它就用它，避免手填出错。

面板改过 `.env` 或代码后，在项目列表点「重启」；命令行等价操作（面板终端）：

```bash
cd /www/wwwroot/ztgdblog.icu/atblog
pm2 restart ztgd-atelier-blog
pm2 logs ztgd-atelier-blog --lines 50
```

---

## 8. 网站与反向代理

### 8.1 添加站点

菜单路径：左侧「网站」→「添加站点」。

填写项：

- 域名：你的域名（如 `ztgdblog.icu`，按需同时填 `www.ztgdblog.icu`）。
- 根目录：`/www/wwwroot/ztgdblog.icu`（项目在它下面的 `atblog/` 子目录，**站点根不要填到 `atblog`**，否则反代配置和上传目录路径要跟着改）。
- 数据库：选「不创建数据库」（第 2 节已建好）。
- PHP 版本：纯静态/反代站点，选「纯静态」即可。

界面确认：网站列表出现该域名，点「设置」能打开站点设置面板。

### 8.2 配置反向代理

菜单路径：网站列表点域名 →「设置」→ 左侧「反向代理」→「添加反向代理」。

填写项：

| 字段 | 值 |
| --- | --- |
| 代理名称 | `atblog-node`（随意，便于识别） |
| 目标 URL | `http://127.0.0.1:3210` |
| 发送域名 | `$host` |
| 缓存 | 关闭 / 不要开启代理缓存 |

面板生成的配置里**必须**包含这几个请求头。到「设置」→「配置文件」里核对，若缺失就补上（已有 `location /` 时只改里面的内容，**不要重复新增**一个 `location /`）：

```nginx
location / {
    proxy_pass http://127.0.0.1:3210;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    # 关键：ipHash 只取 XFF 最左侧，必须是真实客户端而不是 nginx 的 127.0.0.1
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
}
```

- 没有 `X-Forwarded-For`：应用看到所有请求都来自 127.0.0.1，浏览量去重点赞唯一都会误判，所有访客被当成同一个人。
- 没有 `X-Forwarded-Proto`：应用认为当前是 http，HTTPS 下 Cookie 行为可能异常。
- 反代缓存或覆盖 `Cache-Control`：`/api/auth/me` 被缓存会导致后台一直跳回登录页。应用的 API 自带 `no-store`，别让 Nginx 覆盖它。

### 8.3 上传目录交给 Nginx 直出（可选但推荐）

在同一份「配置文件」里，追加在 `location /` 之后：

```nginx
location /uploads/ {
    alias /www/wwwroot/ztgdblog.icu/atblog/uploads/;
    expires 30d;
}
```

注意 `alias` 末尾的 `/` 不能少，路径指向项目下的 `uploads` 目录。保存后面板会提示检测配置，点「确定」让 Nginx reload。这样图片由 Nginx 直接返回，不再经过 Node。

### 8.4 禁止下载敏感文件

菜单路径：网站「设置」→「配置文件」（部分版本在「防篡改」/「目录保护」里也有类似开关），加入：

```nginx
# 防御纵深：这些文件/目录绝不能通过站点域名访问
location ~ ^/(\.env$|\.git/|sql/|server/|docs/|node_modules/|package(-lock)?\.json$|ecosystem\.config\.js$) {
    return 404;
}
```

应用本身也只暴露 `index.html` 与 `/assets`、`/uploads`、API，正常情况下这些路径已经是 404；这里再加一道面板层规则，防止将来改配置时误开放。保存后同样让 Nginx reload。

---

## 9. SSL：申请证书并打开 HTTPS

菜单路径：网站列表点域名 →「SSL」→「Let's Encrypt」→「申请」。

填写与勾选：

- 域名：勾选已解析到本机的域名（`ztgdblog.icu` 与 `www` 都要勾选就都勾）。
- 验证方式：默认「文件验证」即可（需要 80 端口可访问）。
- 申请成功后，打开「强制 HTTPS」开关（部分版本叫「强制跳转 HTTPS」）。

**开了 HTTPS 之后必须做这两件事**：

1. 回到第 6 节，把 `.env` 里的 `SITE_URL` 改成 `https://你的域名`、`COOKIE_SECURE` 改成 `true`（如果还没填）。
2. 到「Node 项目」里**重启** `ztgd-atelier-blog`，让新环境变量生效。

否则表现是：能登录，但一刷新就掉登录（浏览器在 https 页面拒绝回传没有 `Secure` 标记的 Cookie）。`TRUST_PROXY=1` 也要保持，这样应用才知道请求原本是 HTTPS。

---

## 10. 防火墙与安全

1. **云服务器安全组**（阿里云/腾讯云控制台）与面板「安全」→「系统防火墙」都要放行 **80 / 443**；面板入口端口（8888 等）建议限制为自己 IP。
2. 确认 **3210 不需要对公网开放**：Node 启动日志显示监听 `0.0.0.0:3210`（同端口可由 Nginx 的 `127.0.0.1` 反代访问），所以**不要**在安全组或面板防火墙放行 3210，否则等于绕过 Nginx 直接暴露应用；面板验收脚本走 127.0.0.1，不受影响。
3. 第 8.4 节的敏感目录规则保存后，用浏览器直接访问 `https://你的域名/.env`、`https://你的域名/sql/schema.sql`、`https://你的域名/server/app.js`，均应返回 404。
4. 面板「网站」→ 对应站点 →「设置」里若有「防篡改」「目录保护」功能，可把 `/sql`、`/server`、`/docs`、`/.env` 加进去，作为面板层的额外保护；没有这些菜单时以第 8.4 节的 Nginx 规则为准。

---

## 11. 上线验收

### 11.1 面板终端跑验收门

```bash
cd /www/wwwroot/ztgdblog.icu/atblog
npm run verify:full
```

期望最后一行：**`PASS=9 SKIP=0 FAIL=0`**，并且 `exit code = 0`。九项里包含：Node 版本硬断言、用 `.env` 账号真连 MySQL 8.4（认证 `caching_sha2_password`）、`/api/health` 冒烟、静态产物清单、后台鉴权探针（未登录 `/api/admin/stats` 必须 401/40100，`/api/auth/me` 返回 `user:null`）。

> `docs/DEPLOY.md` §8.1 写的 `PASS=7` 是旧数据；实测交付档为 **9 项 PASS**（第 8 项含两条断言）。`verify:full` 走 127.0.0.1 的 `PORT`，不需要域名可访问，但要求 Node 服务与 MySQL 都在跑。

如果 FAIL：

- 第 4 项 FAIL → Node 不是 16.9.x，回第 1.2 节；
- 第 5 项 FAIL → `.env` 的 DB 账号/密码/库名与第 2 节不一致，或数据库没启动；
- 第 6/8 项 FAIL → 第 7 节 Node 项目没起来，或 `PORT` 与 `.env` 不一致，用 `pm2 logs` 看报错。

### 11.2 浏览器检查

1. 打开 `https://你的域名/`：首页应显示纸张质感样式、顶栏/三栏/页脚完整（不是裸 HTML）。
2. 打开 `https://你的域名/admin` → 自动跳登录页 → 用第 5 节的管理员登录；刷新一次确认没有掉登录。
3. 用「写文章」录入一篇中文标题的文章，保存后打开其中文 URL，确认正文、目录、字数与阅读时长正常。
4. 后台「媒体与备份」上传一张图片，确认 `https://你的域名/uploads/...` 能直接访问（走 Nginx 直出）。

### 11.3 三条旧链 301 自查

在面板终端执行（先把 `你的域名` 换成真实域名）：

```bash
curl -sI https://你的域名/shuoshuo    | head -n 1   # 期望 301，Location: /notes
curl -sI https://你的域名/posts       | head -n 1   # 期望 301，Location: /articles
curl -sI https://你的域名/feed/       | head -n 1   # 期望 301，Location: /rss.xml
curl -sI https://你的域名/categories  | head -n 1   # 期望 301，Location: /articles
```

> QA 报告早期记录里 `/categories` 的目标是 `/category`，那是旧值；现已修复为 `/articles`（`/category` 在前端不存在，跳过去只会得到 404 视图）。再给任意文章地址补一个尾斜杠，应 301 回无斜杠的规范路径。

---

## 12. 备份（面板计划任务）

菜单路径：左侧「计划任务」→「添加任务」：

| 字段 | 值 |
| --- | --- |
| 任务类型 | `Shell 脚本` |
| 任务名称 | `atblog 每日备份` |
| 执行周期 | 每天 03:00（按站点低峰调整） |
| 脚本内容 | 见下方 |

一次性先建立只含数据库凭据的文件（把密码替换成第 2 节设置的真实密码后再执行，避免把密码写进计划任务、暴露在进程列表里）：

```bash
cat > /root/.my.cnf <<'EOF'
[client]
user=ztgd_blog
password=第2节设置的数据库密码
EOF
chmod 600 /root/.my.cnf
mkdir -p /www/backup
```

计划任务脚本：

```bash
mysqldump --defaults-file=/root/.my.cnf --single-transaction --default-character-set=utf8mb4 \
  ztgd_atelier_blog > /www/backup/atblog-$(date +%F).sql
tar czf /www/backup/atblog-uploads-$(date +%F).tar.gz \
  -C /www/wwwroot/ztgdblog.icu/atblog uploads
```

- `--single-transaction` 让 InnoDB 在线一致性备份，不锁网站；`--default-character-set=utf8mb4` 保住中文内容。
- 计划任务里若用 `-p'密码'`，密码会出现在进程命令行中，不推荐；用 `/root/.my.cnf` + `chmod 600` 更安全（对应 `docs/DEPLOY.md` 第 10 章的整库备份口径）。
- 面板「计划任务」还支持把备份文件转存到对象存储/远端，建议至少做一份异地副本。
- 恢复：先停 Node 项目 → `mysql -u ztgd_blog -p ztgd_atelier_blog < 备份.sql` → 解包 `uploads` → 重启项目。

另外，后台「媒体与备份」→「下载数据备份」可以导出 8 张业务表的 JSON。**它刻意不导出 `admin_user`**（里面是 bcrypt 哈希，外流等于送离线爆破素材）；换新机器恢复时用第 5 节的 `seed-admin.js` 重建管理员。

---

## 13. 宝塔专属坑（按出现频率排序）

| 现象 | 原因与处理 |
| --- | --- |
| `npm ci` 报 `EBADENGINE`，或验收门第 4 项 FAIL | Node 不是 16.9.0。面板「Node.js版本管理器」切到 16.9.0 后，**在面板终端 `node -v` 复核**再装依赖 |
| 防刷形同虚设：所有人被当成同一 IP，或限流完全不生效 | 两种可能：① PM2 实例数 > 1，进程内 Map 各算各的 → 改成 1 / fork；② 反代没传 `X-Forwarded-For` 与 `X-Forwarded-Proto` → 按 8.2 补齐请求头 |
| 登录成功但刷新就掉登录 | HTTPS 站点却把 `COOKIE_SECURE` 留成 `false`，或没开强制 HTTPS / 没传 `X-Forwarded-Proto`。改成 `true` 后**重启 PM2** |
| 面板文件管理器改完 `.env` 没反应 | 环境变量只在进程启动时读取。到「Node 项目」点「重启」，或在终端 `pm2 restart ztgd-atelier-blog` |
| 后台样式全丢 / 一直跳回登录页 | 前者检查 Nginx 是否拦截 `/assets`；后者检查反代是否缓存了 `/api/auth/me`（`Cache-Control: no-store` 不能被覆盖） |
| 中文文章 URL 404 | 第 2 节建库时选了 `utf8`（3 字节）。重建库/表为 `utf8mb4`，用第 4.3 节 SQL 核对 10 张表的排序规则 |
| `/.env`、`/sql/`、`/server/` 能被浏览器打开 | 第 8.4 节规则没生效，或站点根目录指错。保存配置后确认 Nginx 已 reload |
| 导入 SQL 报 `ERROR 1101` / `Table doesn't exist` | 项目文件是旧版 `schema.sql`（TEXT 默认值问题）。更新到修复版后先 DROP 旧库再按第 4 节重导；`seed.sql` 幂等可重复跑 |
| 站点打开是 502 | Node 项目没运行或端口不一致。看「Node 项目」日志 / `pm2 logs`，确认 `.env` 的 `PORT` 与反代目标 `127.0.0.1:3210` 相同 |
| 上传图片 404 | 第 8.3 节 `alias` 路径末尾少了 `/` 或指错目录；同时确认 `uploads/` 对 Node 进程可写 |
| `/categories` 跳到不存在的 `/category` | 旧 `config.legacy_redirects` 数据未更新。后台「站点设置」改映射，或执行 `UPDATE config SET value = REPLACE(value, '"/categories":"/category"', '"/categories":"/articles"') WHERE cfg_key = 'legacy_redirects';` |

---

## 14. 已有站点升级：评论头像字段

本次改动给 `comment` 表增加了 `author_avatar VARCHAR(500)`（位于 `author_url` 之后），访客可在评论表单填头像地址；没填仍是首字母占位。

- **已有站点（线上已建表）**：上传新版代码 → 面板「数据库 → ztgd_atelier_blog → phpMyAdmin → SQL」执行 `sql/migrate-comment-avatar.sql` → 在「Node 项目」里**重启 PM2**（`pm2 restart ztgd-atelier-blog`）让新版前后端生效。该脚本可重复执行，列已存在时会跳过；也可在面板终端按第 4.2 节方式执行 `mysql -u ztgd_blog -p ztgd_atelier_blog < sql/migrate-comment-avatar.sql`。
- **全新站点**：不用执行迁移，直接用新版 `sql/schema.sql` 导入即可，comment 表已自带该列。
- 升级后老评论的头像为空，前台照旧显示首字母，不需要回填数据。
- 后台「下载数据备份」走 `SELECT * FROM comment`，新列会自动进入备份文件，无需改备份逻辑。

---

*本教程与 `docs/LOCAL-RUN.md` 互相独立：宝塔部署不依赖本机 Windows 环境，本地运行也不需要面板。遇到命令与面板版本差异时，以「在面板里找到对应项」为准，不要照抄不存在的菜单名。*
