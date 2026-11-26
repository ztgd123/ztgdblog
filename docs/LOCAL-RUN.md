# 本地运行教程（Windows 11 · ZTGD 的小窝）

本教程面向**这台 Windows 11 机器**：从零开始把 atblog 跑起来，打开 `http://localhost:3210/` 看到站点、`/admin` 能进后台。全程不需要管理员权限，也不依赖宝塔面板。

教程里的路径、版本、端口都是本机实测值（QA 报告 §9）。参数口径来自 `docs/DEPLOY.md`，遇到与旧文档不一致的地方以本教程为准，并在文中标注。

约定：命令块默认在 **Git Bash** 中执行；标注「PowerShell」的块必须在 PowerShell 中执行。项目根目录是 `A:/002Git/atblog`，所有 `node` / `npm` 命令都要在项目根目录发起（`.env` 按进程工作目录读取）。

---

## 1. 先确认 prerequisites（约 2 分钟）

| 组件 | 本机实测版本 | 实测路径 | 怎么确认 |
| --- | --- | --- | --- |
| Node.js | **v16.9.0**（npm 7.21.1） | `D:/software/dev/nvm/v16.9.0/node.exe` | Git Bash：`D:/software/dev/nvm/v16.9.0/node.exe -v` 应输出 `v16.9.0` |
| MySQL | **8.4.4**，官方 zip 免安装 | `D:/mysql-8.4.4-winx64`（`bin/mysql.exe`、`bin/mysqld.exe`） | Git Bash：`D:/mysql-8.4.4-winx64/bin/mysql.exe --version` 应输出 `Ver 8.4.4` |
| 项目 | 完整工作区（含 `node_modules` 或可执行 `npm ci`） | `A:/002Git/atblog` | Git Bash：`ls A:/002Git/atblog/server.js` 能看到文件 |
| 浏览器 | Google Chrome | `C:\Program Files\Google\Chrome\Application\chrome.exe` | PowerShell：`Test-Path 'C:\Program Files\Google\Chrome\Application\chrome.exe'` 返回 `True` |
| 端口 | **3210** | — | Git Bash：`netstat -ano \| grep ':3210' \| grep LISTENING`（应无输出） |

**为什么是 3210 而不是 3000**：本机的 3000 端口被 WorkBuddy 自带的 `local-preview` 进程占用，不是本项目。改占用别人的端口只会两边都起不来；本项目保持 `PORT=3210`。如果 3210 也被占了，先在 6.2 节用 `netstat` 查清占用者，再换一个端口并同时改 `.env` 里的 `PORT` 与 `SITE_URL`。

---

## 2. 首次安装（已装 Node 16.9 / MySQL 8.4.4 可整节跳过）

### 2.1 安装 Node 16.9.0（nvm-windows 已装在 `D:/software/dev/nvm`）

```bash
cd /d/software/dev/nvm
./nvm.exe install 16.9.0
./nvm.exe list
D:/software/dev/nvm/v16.9.0/node.exe -v
```

- 期望：`v16.9.0`。验收基线就是 **精确 16.9.x**，Node 18/20/22 跑不起来验收门的硬断言。
- 当前账号 `ZTGD\19275` **不是管理员**。`nvm use 16.9.0` 可能需要写系统符号链接而失败；这时不用提权，**直接用绝对路径**调用即可，本教程所有命令都给出绝对路径写法：

```bash
# Git Bash：用 16.9 的 npm 安装依赖
D:/software/dev/nvm/v16.9.0/node.exe \
  D:/software/dev/nvm/v16.9.0/node_modules/npm/bin/npm-cli.js ci
```

```powershell
# PowerShell 等价写法
& 'D:\software\dev\nvm\v16.9.0\node.exe' `
  'D:\software\dev\nvm\v16.9.0\node_modules\npm\bin\npm-cli.js' ci
```

- `npm ci` 期望输出 `added 115 packages` 且没有 `EBADENGINE`。依赖已锁定 8 个生产依赖（`mysql2` 钉在 3.11.5），**不要升级 `mysql2`**：老版本会带入要求 Node ≥16.14 的 `lru-cache`，导致 16.9 装不上。

### 2.2 安装 MySQL 8.4.4（zip 免安装，不需要管理员）

1. 下载官方 zip（清华/华为镜像当时没有 8.4.4，官方源可达）：
   `https://dev.mysql.com/get/Downloads/MySQL-8.4/mysql-8.4.4-winx64.zip`
2. 解压到 `D:/mysql-8.4.4-winx64`。zip 内嵌了一层同名目录，把里面的内容**上移到根**，最终应直接看到 `D:/mysql-8.4.4-winx64/bin/mysql.exe`。
3. 建立数据目录：

```bash
mkdir -p D:/mysql-8.4.4-winx64/data
```

4. 在 `D:/mysql-8.4.4-winx64/my.ini` 写入以下内容（这就是本机正在用的配置）：

```ini
[mysqld]
basedir=D:/mysql-8.4.4-winx64
datadir=D:/mysql-8.4.4-winx64/data
port=3306
character-set-server=utf8mb4
collation-server=utf8mb4_0900_ai_ci
# MySQL 8.4 默认已是 caching_sha2_password；该版本已移除 default_authentication_plugin 变量，
# 故不在此显式声明，改为在 CREATE USER 时用 IDENTIFIED WITH caching_sha2_password 指定。
bind-address=127.0.0.1

[client]
port=3306
default-character-set=utf8mb4

[mysql]
default-character-set=utf8mb4
```

> **不要加 `skip-name-resolve`**。本机初版配置加了它，导致 `127.0.0.1` 无法反解成 `localhost`，root 登录报 `ERROR 1130`。去掉后重启即正常。

5. 初始化数据目录（**只需做一次**，会创建系统库并把 root 密码置空）：

```bash
cd D:/mysql-8.4.4-winx64/bin
./mysqld.exe --initialize-insecure --basedir=D:/mysql-8.4.4-winx64 --datadir=D:/mysql-8.4.4-winx64/data --console
```

期望看到 `[MY-013577] InnoDB initialization has ended.` 与 `[MY-010453] root@localhost is created with an empty password`。**root 空密码仅用于本机测试**，不要把这个配置搬到公网机器。

6. 启动 MySQL（常驻方式见第 6.1 节，这里先按前台方式确认能起）：

```bash
./mysqld.exe --defaults-file=D:/mysql-8.4.4-winx64/my.ini --console
```

另开一个终端验证：

```bash
D:/mysql-8.4.4-winx64/bin/mysql.exe -h 127.0.0.1 -u root -e "SELECT VERSION(), @@character_set_server;"
# 应输出 8.4.4 与 utf8mb4
```

---

## 3. 建库、导入种子、创建应用账号

> 前提：3306 已在线（第 6.1 节有验证方法）。数据库离线时下面每条命令都会报 `ECONNREFUSED` 或 `Can't connect to MySQL server`。

1. **建账号**（本机应用账号是 `ztgd_blog`，`.env` 用 `DB_HOST=127.0.0.1` 连接，所以两个 host 都建，避免反解差异）：

```bash
D:/mysql-8.4.4-winx64/bin/mysql.exe -h 127.0.0.1 -u root
```

在 mysql 提示符里逐条执行：

```sql
CREATE DATABASE IF NOT EXISTS ztgd_atelier_blog
  DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

CREATE USER IF NOT EXISTS 'ztgd_blog'@'localhost'
  IDENTIFIED WITH caching_sha2_password BY 'Ztgd@Qa2026!Db';
CREATE USER IF NOT EXISTS 'ztgd_blog'@'127.0.0.1'
  IDENTIFIED WITH caching_sha2_password BY 'Ztgd@Qa2026!Db';

GRANT SELECT, INSERT, UPDATE, DELETE ON ztgd_atelier_blog.* TO 'ztgd_blog'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON ztgd_atelier_blog.* TO 'ztgd_blog'@'127.0.0.1';
FLUSH PRIVILEGES;
EXIT;
```

- 密码就是本机 `.env` 里那一个；换机部署时改成自己的强密码，并同步改 `.env`。
- **为什么必须 `caching_sha2_password`**：MySQL 8.4 默认是它，mysql2 3.11.5 用纯 JS 实现了这套认证交换，不需要编译原生模块；验收门第 5 项会真的用 `.env` 账号连一次库验证。
- **为什么必须 `utf8mb4`**：中文 slug（如 `/2021/03/05/好久不见`）要能存能查。用 3 字节的 `utf8` 会在入库阶段被截断，前台表现就是中文 URL 404。

2. **导入表结构与种子**（在项目根目录执行）：

```bash
cd A:/002Git/atblog
D:/mysql-8.4.4-winx64/bin/mysql.exe -h 127.0.0.1 -u root < sql/schema.sql
D:/mysql-8.4.4-winx64/bin/mysql.exe -h 127.0.0.1 -u root < sql/seed.sql
D:/mysql-8.4.4-winx64/bin/mysql.exe -h 127.0.0.1 -u root -e "SELECT COUNT(*) AS tables_count FROM information_schema.TABLES WHERE TABLE_SCHEMA='ztgd_atelier_blog';"
```

期望：`tables_count = 10`（9 个实体表 + `article_tag` 关联表），两条导入命令**没有任何 ERROR**。

- `schema.sql` 已修复 MySQL 8.4 不允许 TEXT 字面量默认值的问题（现为 `DEFAULT ('')` 表达式默认值），可以直接在 8.4.4 上执行；早期版本会在此报 `ERROR 1101`，如果你的文件是旧版请先更新。
- `seed.sql` 全部 `INSERT IGNORE`，重复执行不会覆盖后台已改的配置（5 个分类、18 项 config）。

3. 验证应用账号真能连：

```bash
D:/mysql-8.4.4-winx64/bin/mysql.exe -h 127.0.0.1 -u ztgd_blog -p'Ztgd@Qa2026!Db' -e "SELECT CURRENT_USER(), VERSION();"
# who=ztgd_blog@127.0.0.1  ver=8.4.4
```

---

## 4. 配置 `.env`（本机已配好，可整节跳过；重建时照此填）

复制样例（Git Bash）：

```bash
cd A:/002Git/atblog
cp .env.example .env
```

本机当前实测值如下，可直接粘贴进 `.env`：

```dotenv
NODE_ENV=development
PORT=3210
TRUST_PROXY=1
SITE_URL=http://localhost:3210

DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=ztgd_blog
DB_PASSWORD=Ztgd@Qa2026!Db
DB_NAME=ztgd_atelier_blog
DB_POOL_SIZE=10

JWT_SECRET=594a4ccd879eb4b92217310796d5b768ec66b344a5fcabbf49156bbc29238acd
IP_PEPPER=8c2e96c3d87a3c7cb4ad7d5eec1e5a95bea7beb68a87b416280460bf54126b38
COOKIE_NAME=atblog_token
COOKIE_SECURE=false

UPLOAD_DIR=uploads
UPLOAD_MAX_MB=5
LOG_LEVEL=info
```

各必填项的作用：

| 变量 | 本机值 | 为什么这样填 |
| --- | --- | --- |
| `NODE_ENV` | `development` | 本地开发档；改成 `production` 后缺 `JWT_SECRET` / `IP_PEPPER` 会直接启动失败 |
| `PORT` | `3210` | 避开被 WorkBuddy 占用的 3000；改端口必须同步改 `SITE_URL` |
| `SITE_URL` | `http://localhost:3210` | RSS 里生成绝对链接用 |
| `TRUST_PROXY` | `1` | 当前实测值；纯直连不经过反代时可填 `0`，本机保持 1 不影响使用 |
| `DB_*` | 与第 3 节账号一致 | 验收门第 5 项复用这份配置真连库 |
| `JWT_SECRET` | 长随机串 | 签 JWT 的密钥；生产环境必须有 |
| `IP_PEPPER` | **另一串**长随机串 | DB 只存 `sha256(ip+pepper)` 前 32 位，不存明文 IP；必须与 JWT_SECRET 不同 |
| `COOKIE_SECURE` | `false` | 本地是 http；填 `true` 浏览器不会回传 Cookie，登录后一刷新就掉登录 |
| `UPLOAD_DIR` | `uploads` | 相对进程工作目录解析，所以必须**在项目根目录启动服务**；目录需可写 |

换新环境时重新生成两个密钥（**跑两次、取两个不同的值**）：

```bash
D:/software/dev/nvm/v16.9.0/node.exe -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
D:/software/dev/nvm/v16.9.0/node.exe -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

第一段填 `JWT_SECRET`，第二段填 `IP_PEPPER`。当前 `.env` 里的值是本机 QA 专用，**不要用于公网、不要外传**。`.env` 已在 `.gitignore` 中，不会入库。

---

## 5. 创建管理员

```bash
cd A:/002Git/atblog
D:/software/dev/nvm/v16.9.0/node.exe server/scripts/seed-admin.js --username admin --password '改成你自己的8位以上密码'
```

期望输出：`[INFO] 管理员已就绪: id=1 username=admin affected=1`。

- 建管理员不需要图形界面；这个脚本把密码用 bcryptjs（成本因子 10）哈希后写入 `admin_user`。
- 重复执行会**重置该账号密码**并清空 `last_login_at`，这是有意为之的找回手段。
- 必须在 MySQL 在线、`.env` 正确、且从项目根目录执行；否则报连库失败或找不到 `.env`。
- 交互式方式：`npm run seed`（会提示输入用户名与密码）。

---

## 6. 每次开机怎么启动（核心章节）

程序没有注册成 Windows 服务，会话结束进程就被回收。所以**每次开机按 6.1 → 6.2 → 6.3 的顺序来**。

### 6.1 拉起 MySQL（3306）

**PowerShell（推荐，一条命令后台常驻）**：

```powershell
$mysqld = 'D:\mysql-8.4.4-winx64\bin\mysqld.exe'
$p = Start-Process -FilePath $mysqld `
  -ArgumentList @('--defaults-file=D:\mysql-8.4.4-winx64\my.ini') `
  -WorkingDirectory 'D:\mysql-8.4.4-winx64' `
  -WindowStyle Hidden -PassThru
"mysqld PID=$($p.Id)"
```

**Git Bash / 支持后台任务的终端**：前台保活写法如下（终端关掉服务就停）：

```bash
D:/mysql-8.4.4-winx64/bin/mysqld.exe --defaults-file=D:/mysql-8.4.4-winx64/my.ini --console
```

若你的终端工具支持后台任务（例如 WorkBuddy 的 Bash 工具），用 `run_in_background: true` 执行上面这条命令，进程会随会话保活；不要加 `&` 后直接关终端，那样容易被一起回收。

**验证 3306 真的在线（三选一）**：

```powershell
# PowerShell：TcpTestSucceeded = True 即可
Test-NetConnection -ComputerName 127.0.0.1 -Port 3306
Get-NetTCPConnection -LocalPort 3306 -State Listen
```

```bash
# Git Bash
netstat -ano | grep ':3306' | grep LISTENING
D:/mysql-8.4.4-winx64/bin/mysqladmin.exe -h 127.0.0.1 -u root ping
# mysqld is alive
```

### 6.2 起 Node 服务（3210）

**方式 A：`npm start` 直跑**（PATH 里已是 16.9 时）：

```bash
cd A:/002Git/atblog
npm start
```

期望输出：`服务已启动: http://0.0.0.0:3210 (development, Node v16.9.0)`。这种方式终端必须一直开着。

**方式 B：指定 16.9 绝对路径 + 端口（本机验证过的方式）**：

```bash
cd A:/002Git/atblog
PORT=3210 D:/software/dev/nvm/v16.9.0/node.exe server.js
```

后台常驻（PowerShell）：

```powershell
$node = 'D:\software\dev\nvm\v16.9.0\node.exe'
# .env 里已写 PORT=3210，无需再传环境变量；若确实要覆盖，先设置再启动：
# $env:PORT = '3210'
$p = Start-Process -FilePath $node -ArgumentList 'server.js' `
  -WorkingDirectory 'A:\002Git\atblog' -WindowStyle Hidden -PassThru
"node PID=$($p.Id)"
```

> 更稳妥的做法是只依赖项目根目录的 `.env`（已含 `PORT=3210`），不要在启动命令里再传一次环境变量，避免两处口径打架。

**端口提醒**：不要图省事改成 3000 —— 那是 WorkBuddy 预览服务的端口，改过去本项目起不来。确认端口占用：

```bash
netstat -ano | grep -E ':3000|:3210' | grep LISTENING
```

### 6.3 浏览器打开

```powershell
& 'C:\Program Files\Google\Chrome\Application\chrome.exe' 'http://localhost:3210/'
```

- 前台首页：`http://localhost:3210/`
- 后台登录：`http://localhost:3210/admin` → 自动跳 `/admin/login`，用第 5 节建的管理员登录
- 健康检查：`http://localhost:3210/api/health`，应返回 `{"code":0,"data":{"ok":true,"version":"1.0.0","node":"v16.9.0"}}`

后台是独立入口：`/admin*` 路径才加载后台代码，访客不会下载后台资源。文章**不在数据库里灌**，登录后用左侧「写文章」逐篇录入。

---

## 7. 快速验收

```bash
cd A:/002Git/atblog
npm run verify        # 开发档：环境未就绪的项只标 SKIP
npm run verify:full   # 交付档：服务在跑 + DB 在线时全部硬断言
```

若要显式指定 16.9 与端口：

```bash
PORT=3210 D:/software/dev/nvm/v16.9.0/node.exe scripts/verify-node16.js --full
```

期望计数（本机实测）：

| 场景 | 期望结果 |
| --- | --- |
| MySQL 在线 + 服务在跑 + Node 16.9，`npm run verify:full` | `PASS=9 SKIP=0 FAIL=0`，退出码 0 |
| 同样环境下 `npm run verify` | `PASS=9 SKIP=0 FAIL=0` |
| 只起服务、MySQL 没起，`npm run verify` | `PASS=8 SKIP=1 FAIL=0`（第 5 项 SKIP） |
| 什么都没起，`npm run verify`（Node 已是 16.9） | `PASS=5 SKIP=3 FAIL=0` |

九次 PASS 的来源：检查 1（禁用 API 扫描）、2（双模式语法）、3（依赖 engines）、4（Node 版本）、5（真连 MySQL）、6（health 冒烟）、7（产物清单）、8 拆成两条断言（`/api/admin/stats` 未登录 401、`/api/auth/me` 返回 `user:null`）。

> **与 DEPLOY.md 的不一致**：`docs/DEPLOY.md` §8 写「八项检查」且 §8.1 写 `PASS=7 SKIP=0 FAIL=0`，这是旧数据。本教程以实测为准：**9 项 PASS**。另外 QA 报告 §2.1 早期 R10 写 `/categories → /category` 也是旧值，现已修复为 `301 → /articles`。

单独跑某项检查时可加 `--skip-db` / `--skip-health`（第 8 项跟随 health 开关）。

---

## 8. 常见卡点（本机语境）

| 现象 | 原因与处理 |
| --- | --- |
| 服务起来但接口报 `ECONNREFUSED 127.0.0.1:3306` | MySQL 没在跑。按 6.1 拉起并验证 3306 LISTENING；QA 收尾时后台服务随会话结束被回收，这是最常见原因 |
| `mysql -u root` 报 `ERROR 1130` | `my.ini` 里误加了 `skip-name-resolve`，`127.0.0.1` 反解不了 `localhost`。删掉该行重启 mysqld |
| `npm ci` 报 `EBADENGINE lru-cache@8` | 用的不是 Node 16.9，或依赖被改过。用绝对路径 `D:/software/dev/nvm/v16.9.0/node.exe` 调 npm，确认 `mysql2` 是 3.11.5 |
| 明明起了服务，浏览器却打不开 | 端口看错了：服务在 3210，不要访问 3000；3000 属于 WorkBuddy 的 local-preview 进程 |
| 登录成功但一刷新就掉登录 | `.env` 里 `COOKIE_SECURE=true` 了。本地 http 必须是 `false`；否则浏览器不回传 Cookie |
| `npm run seed` 报「非交互环境请用 --username/--password」 | 终端不是 TTY。按第 5 节用带参数的非交互写法 |
| 中文 URL 打开 404 | 库/表字符集不是 `utf8mb4`。重跑 `sql/schema.sql`，并用 `SHOW CREATE TABLE article` 核对排序规则是 `utf8mb4_0900_ai_ci` |
| `/2024/01/01/xxx` 这类深层路径样式全丢 | 历史问题已修复：`index.html` 资源路径全部改为 `/assets/...` 绝对路径。若仍出现，检查代理是否改写了路径 |
| 登录报「登录尝试过于频繁」 | 同 IP 5 次失败锁 10 分钟；重启 Node 进程可立即清零限流 Map |
| 阅读量不涨 / 点赞点了没反应 | 同 IP 30 分钟内浏览只计一次、点赞永久唯一，这是设计行为，不是 bug |
| `/api/health` 返回 200 但 `verify` 仍 FAIL | 第 6 项会校验 `data.ok/version/node` 形状，同端口上别的服务返回 `{code:0}` 不算通过；确认 3210 上是本站 |
| 创建管理员时连不上库 | 先做第 6.1 节，再确认 `.env` 的 `DB_USER/DB_PASSWORD` 与第 3 节建的一致 |

---

## 9. 怎么干净地关闭（不留僵尸）

**停 Node 服务**：

```powershell
# PowerShell：按 PID 停（用第 6.2 节记录下来 PID）
Stop-Process -Id <node_pid>

# 或查命令行再停
Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*server.js*' } |
  Select-Object ProcessId, CommandLine
```

```bash
# Git Bash：按端口反查 PID 再结束
netstat -ano | grep ':3210' | grep LISTENING
taskkill //PID <pid> //F
```

**停 MySQL**：

```bash
D:/mysql-8.4.4-winx64/bin/mysqladmin.exe -h 127.0.0.1 -u root shutdown
```

```powershell
# 若上面方式失败，按进程名停（先确认没有别的 mysqld 在用）
Get-Process mysqld -ErrorAction SilentlyContinue | Stop-Process
```

**确认都停干净**：

```powershell
Get-NetTCPConnection -LocalPort 3306,3210 -State Listen -ErrorAction SilentlyContinue
# 无输出即全部关闭
```

下次开机从第 6 节重新开始即可；第 2~5 节的安装与建库只需做一次。

---

*本教程与 `docs/BAOTA-DEPLOY.md` 互相独立：本地运行不需要宝塔，宝塔部署不需要本机 Windows 环境。*
