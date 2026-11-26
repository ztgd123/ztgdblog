# atblog 部署排障：`seed-admin.js` 数据库认证失败（Access denied）

> **现场环境**：宝塔面板 / MySQL 8.4.4 / Linux root SSH / 项目目录 `/www/wwwroot/ztgdblog/`
> **本文对应的报错**：
> ```
> [2026-11-18T13:18:48.668Z] ERROR 创建管理员失败: Access denied for user 'ztgd_blog'@'localhost' (using password: YES)
> ```
> **历史报错说明**：最早那条 `Error: Cannot find module 'dotenv'` 是依赖没装，用户执行 `npm ci` 后已消失，**与本次问题无关，不用再处理**。

> **本文所有密码一律用占位符 `<你的DB密码>` 表示，请自行替换。**
> 特别注意：命令行里的 `1999684ztgd` 是**管理员账号密码**（写进 `admin_user` 表的 bcrypt 值），**不是数据库密码**。`DB_PASSWORD` 必须填宝塔建库时设置的那个数据库密码，两者千万不要混用。

---

## 一句话根因（先看这里）

`Access denied for user 'ztgd_blog'@'localhost'` 由两件事之一造成，都与业务代码无关：

1. **MySQL 账号是按 `'用户'@'主机'` 精确匹配的**——`'ztgd_blog'@'localhost'` 与 `'ztgd_blog'@'127.0.0.1'`、`'ztgd_blog'@'%'` 是**三个不同的账号**。账号的 host 必须能被 `.env` 里 `DB_HOST` 的连接方式匹配到。
2. **密码不一致**——账号存在、host 也对，但 `.env` 的 `DB_PASSWORD` 与 MySQL 里该账号的密码不是同一个（最常见：把管理员密码误填成了 DB 密码，或宝塔随机密码里的特殊字符复制时丢了）。

另外，**当前 Node 是 14（npm 6.14.12），项目要求 16.9.0（npm 7.x）**。Node 版本不是本次 Access denied 的原因，但会导致最后 `verify:full` 的版本硬断言失败，**必须一起纠正**。

> 补充：项目用的是 `mysql2` 3.11.5 驱动，纯 JS 原生支持 MySQL 8.4 默认的 `caching_sha2_password`，所以**不要**按网上旧教程把认证插件改成 `mysql_native_password`（MySQL 8.4 默认已禁用它）。报错是 Access denied 而不是 "Client does not support authentication protocol"，也印证了插件本身没问题。

---

## A. 先确认 Node 版本（必须纠正）

### A1. 查看当前版本

```bash
node -v && npm -v
```

- **期望**：`v16.9.0` / `7.x`（如 `7.20.x`）
- **现场实测**：很可能是 `v14.x.x` / `6.14.12`（堆栈 `internal/modules/cjs/loader.js:638` 是 Node 14 的典型风格）
- 项目 `package.json` 里 `"engines": { "node": ">=16.9.0" }`，`verify:full` 会做硬断言，Node 14 一定不通过。

### A2. 切换到 Node 16.9.0（二选一）

**方式① 宝塔面板（推荐，SSH 不熟就用这个）**

1. 宝塔面板 → **软件商店** → 搜索并安装 **「Node.js版本管理器」**（部分版本叫「Node.js 版本管理」）。
2. 打开该插件 → **安装版本** → 选择 **16.9.0**。
3. 在已安装版本列表里把 16.9.0 设为**默认版本 / 点击切换**。
4. **重新打开一个 SSH 终端**（旧终端的环境变量还是旧 Node，面板切换不会自动作用于已打开的 shell），再执行 `node -v && npm -v` 确认。

**方式② 终端用 nvm（若服务器已装 nvm）**

```bash
source ~/.nvm/nvm.sh                 # 确保 nvm 在当前 shell 生效
nvm install 16.9.0
nvm use 16.9.0
nvm alias default 16.9.0             # 设为默认，避免重开终端后又变回旧版
node -v && npm -v                    # 再次确认
```

> 若 `nvm: command not found`，说明没装 nvm，走方式①。

### A3. 切版本后必须重装依赖

不同 Node 版本的 ABI 不同，原生模块不能复用。**切换后在项目根目录重新执行**：

```bash
cd /www/wwwroot/ztgdblog/
npm ci
node -v && npm -v        # 最终确认：v16.9.0 / 7.x
```

> 如果服务是用 PM2 或宝塔 Node 项目管理器在跑，切换 Node 后记得**重启服务**，否则进程仍在用旧 Node。

---

## B. 诊断数据库认证失败（核心）

> 以下命令默认在 `/www/wwwroot/ztgdblog/` 下执行。

### B0. 先理解 `user@host` 为什么这么关键

MySQL 认证分两步：

1. 客户端连上来，MySQL 根据来源（socket 还是 TCP、IP 反向解析）识别出一个 **host**；
2. 在这个 host 下找匹配的用户账号。

所以 `'ztgd_blog'@'localhost'`（通常对应 **Unix socket** 连接）和 `'ztgd_blog'@'127.0.0.1'`（对应 **TCP** 连接）是两个独立账号，密码也可以不同。报错里显示的 `localhost`，是 MySQL **识别到的你的连接来源**，提示你这台机器的连接被解析成了 localhost。

- `config.js` 默认 `DB_HOST=127.0.0.1`，但报错显示 localhost → 强烈提示 **`.env` 里 `DB_HOST` 被改成了 `localhost`**（宝塔环境常这么配），或者 MySQL 把 127.0.0.1 反向解析成了 localhost。
- 修复原则：**让 MySQL 账号的 host 与 `.env` 的 `DB_HOST` 对齐，且密码与 `DB_PASSWORD` 完全一致**。

### B1. 看 `.env` 实际值（不要把密码打印出来）

```bash
grep -E '^DB_(HOST|PORT|USER|NAME)=' .env
```

- 这里**故意排除了 `DB_PASSWORD`**，避免在终端/截图里泄漏密码。
- **重点确认 `DB_HOST` 是 `localhost` 还是 `127.0.0.1`**——后面所有建账号/改 host 的操作都以它为准。
- 另外请**自己悄悄核对** `DB_PASSWORD` 那一行的值：是不是误填成了管理员密码 `1999684ztgd`？是不是与宝塔建库时填的密码一致？

### B2. 用 root 登录 MySQL，列出账号和 host

```bash
mysql -u root -p -e "SELECT user,host,plugin FROM mysql.user WHERE user='ztgd_blog';"
```

执行后输入 MySQL root 密码。**看什么**：

- 有没有 `ztgd_blog` 这一行？没有 → 账号不存在（情况1）。
- 如果有，`host` 列是什么：`localhost` / `127.0.0.1` / `%`？是否包含 B1 里 `DB_HOST` 对应的那个值？不包含 → host 不匹配（情况2）。
- `plugin` 列应为 `caching_sha2_password`（MySQL 8.4 默认），这是正常的，不用改。

> **不知道 MySQL root 密码怎么办**：宝塔面板 → **数据库** → **数据库管理**（或顶部「数据库」页）里可以查看/设置 root 密码；也可以在 SSH 里试 `grep -i mysql_root /www/server/panel/config/config.json`（宝塔默认安装路径）。宝塔环境有时 `mysql -u root` 走 socket 免密，直接回车即可。

### B3. 按结果分支处理（四选一）

下面的 SQL 建议**写成文件再执行**，可以彻底避开密码里 `$`、单引号、反引号等字符被 shell 提前解析的问题：

```bash
cat > /tmp/fix-db.sql <<'EOF'
-- 把下面 SQL 按你的情况替换后执行
EOF
mysql -u root -p < /tmp/fix-db.sql
rm -f /tmp/fix-db.sql
```

> 注意 here-doc 的 `<<'EOF'` 带引号，能保证内容原样写入、变量不展开。执行完记得 `rm` 删掉临时文件。

---

#### 情况 1：账号根本不存在（B2 查询无结果）

建库 + 建账号 + 授权一次做完。把 `<你的DB密码>` 换成 `.env` 里 `DB_PASSWORD` 的值。

**如果 B1 里 `DB_HOST=localhost`**：

```sql
CREATE DATABASE IF NOT EXISTS `ztgd_atelier_blog` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'ztgd_blog'@'localhost' IDENTIFIED WITH caching_sha2_password BY '<你的DB密码>';
GRANT ALL PRIVILEGES ON `ztgd_atelier_blog`.* TO 'ztgd_blog'@'localhost';
FLUSH PRIVILEGES;
```

**如果 B1 里 `DB_HOST=127.0.0.1`**：

```sql
CREATE DATABASE IF NOT EXISTS `ztgd_atelier_blog` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'ztgd_blog'@'127.0.0.1' IDENTIFIED WITH caching_sha2_password BY '<你的DB密码>';
GRANT ALL PRIVILEGES ON `ztgd_atelier_blog`.* TO 'ztgd_blog'@'127.0.0.1';
FLUSH PRIVILEGES;
```

**稳妥写法（两个 host 都建，以后改 DB_HOST 不再踩坑；生产推荐）**：

```sql
CREATE DATABASE IF NOT EXISTS `ztgd_atelier_blog` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'ztgd_blog'@'localhost'   IDENTIFIED WITH caching_sha2_password BY '<你的DB密码>';
CREATE USER IF NOT EXISTS 'ztgd_blog'@'127.0.0.1'   IDENTIFIED WITH caching_sha2_password BY '<你的DB密码>';
GRANT ALL PRIVILEGES ON `ztgd_atelier_blog`.* TO 'ztgd_blog'@'localhost';
GRANT ALL PRIVILEGES ON `ztgd_atelier_blog`.* TO 'ztgd_blog'@'127.0.0.1';
FLUSH PRIVILEGES;
```

> 不推荐用 `@'%'`（任意 host 可连），仅当确认需要远程访问时才建，且务必配强密码 + 防火墙限制。
>
> MySQL 8.x 起 `GRANT` 不能再顺带创建用户/设密码，必须先 `CREATE USER` 再 `GRANT`，上面的写法已遵守。

---

#### 情况 2：账号存在但 host 不匹配（B2 有账号，但 host 不含 B1 的 DB_HOST）

例如只有 `'ztgd_blog'@'127.0.0.1'`，而 `.env` 的 `DB_HOST=localhost`，则补建 localhost 账号：

```sql
CREATE USER 'ztgd_blog'@'localhost' IDENTIFIED WITH caching_sha2_password BY '<你的DB密码>';
GRANT ALL PRIVILEGES ON `ztgd_atelier_blog`.* TO 'ztgd_blog'@'localhost';
FLUSH PRIVILEGES;
```

或者把旧账号直接改名换 host（密码不变）：

```sql
RENAME USER 'ztgd_blog'@'127.0.0.1' TO 'ztgd_blog'@'localhost';
FLUSH PRIVILEGES;
```

若连旧密码也不可信，最干净是删除重建：

```sql
DROP USER 'ztgd_blog'@'127.0.0.1';
CREATE USER 'ztgd_blog'@'localhost' IDENTIFIED WITH caching_sha2_password BY '<你的DB密码>';
GRANT ALL PRIVILEGES ON `ztgd_atelier_blog`.* TO 'ztgd_blog'@'localhost';
FLUSH PRIVILEGES;
```

---

#### 情况 3：host 正确但密码不一致（最常见）

报错里 `(using password: YES)` 说明客户端确实带了密码，只是没对上——这类占现场问题的大头。**先回 B1 核对是不是把管理员密码填进了 DB_PASSWORD**，再重置 MySQL 侧密码：

```sql
ALTER USER 'ztgd_blog'@'localhost' IDENTIFIED WITH caching_sha2_password BY '<你的DB密码>';
FLUSH PRIVILEGES;
```

> 把 `'ztgd_blog'@'localhost'` 里的 host 换成 B2 查到的实际值。
> **必须逐字一致**：注意大小写、首尾空格、特殊字符（`$`、引号、中文全角符号）。改完 `.env` 后如果服务在跑，重启服务让它重新读取 `.env`。

---

#### 情况 4：宝塔建库时用的账号名不是 `ztgd_blog`

宝塔会自动生成数据库账号（常见用户名与库名同名、或带随机后缀）。到宝塔面板 **数据库** 页核对实际的库名/用户名/密码，然后**二选一**：

- **方案 A（推荐，少改动）**：改 `.env`，让 `DB_USER` / `DB_PASSWORD` / `DB_NAME` 与宝塔里显示的实际值完全一致。
- **方案 B**：按情况 1 的 SQL 重建 `ztgd_blog` 账号并授权到 `ztgd_atelier_blog` 库，`.env` 保持不变。

---

### B4. 验证账号能连（用与 `.env` 相同的 host）

```bash
mysql -h <DB_HOST> -u ztgd_blog -p -e "SELECT 1;"
```

- `<DB_HOST>` 填 B1 查到的值（`localhost` 或 `127.0.0.1`），密码填 `DB_PASSWORD`。
- **期望**：输出 `1`，无 Access denied。
- 注意：`-h localhost` 走 Unix socket，`-h 127.0.0.1` 走 TCP；如果这两个里只有一个能连，就说明了 host 匹配的差异所在。

若想直接验证 Node 侧（绕开 mysql 客户端的 host 解析差异），在项目根目录执行：

```bash
node -e "require('./server/db').ping().then(ok=>console.log('DB ping:',ok)).catch(e=>{console.error(e.message);process.exit(1)})"
```

期望输出 `DB ping: true`。

### B5. 确认库已建、表已导入

```bash
mysql -u root -p -e "SHOW DATABASES LIKE 'ztgd_atelier_blog';"
mysql -u root -p -e "USE \`ztgd_atelier_blog\`; SHOW TABLES;"
```

- 第一条应有 `ztgd_atelier_blog` 一行；没有则回情况 1 建库。
- 第二条应能看到 `admin_user`、`article` 等业务表；表不全或为空，在项目根目录重跑初始化脚本：

```bash
mysql -u root -p < sql/schema.sql
mysql -u root -p < sql/seed.sql
```

> `sql/schema.sql` 已修复 MySQL 8.4 下 TEXT 字段默认值的问题，8.4.4 可直接使用。`seed.sql` 只是基础数据，不会创建管理员（管理员由下一步 seed 脚本创建）。

### B6. 重新执行 seed

```bash
cd /www/wwwroot/ztgdblog/
node server/scripts/seed-admin.js --username ztgd --password '1999684ztgd'
```

- 这里的 `1999684ztgd` 是**管理员密码**，按用户原意保留；用单引号包裹避免特殊字符被 shell 解析。
- **期望输出**：包含 `管理员已就绪`。
- 若仍报 Access denied，回到 B1/B2 重新核对 host 和密码——不可能有第三种原因（代码侧连接参数就来自 `.env`）。

---

## C. 最后验收

1. **先确保服务正在运行**（宝塔 Node 项目管理器 / PM2 中状态为运行中；如刚切过 Node 版本需重启服务）。
2. 在项目根目录执行：

```bash
npm run verify:full
```

3. **期望结果**：`PASS=9 SKIP=0 FAIL=0`。
   - 若出现 Node 版本相关 FAIL → 回 A 章节，确认 shell 里的 `node -v` 真是 `v16.9.0`。
   - 若出现 DB 相关 FAIL → 回 B4 的 `node -e "...ping()..."` 验证。

> **不要动的部分**（与本次认证问题无关，均已按设计完成，改了反而会引入回归）：
> - SQL 文件里已移除 `source` / `source_id` 字段；
> - 旧链接 `/?p=` 已降级跳转到 `/articles`。
> 本次只处理 Node 版本与 MySQL 账号/密码，不需要修改任何业务源码或 SQL 结构文件。

---

## D. 安全提醒

```bash
chmod 600 .env
```

- `.env` 含数据库密码，是服务器上的敏感文件，权限设为仅属主可读写（600）。
- **不要把密码贴到公开场合**：包括群聊、工单截图、终端历史。上文的 `grep` 命令已刻意排除 `DB_PASSWORD`，请保持这个习惯。
- 生产环境**不要用 root 空密码或弱密码**，数据库账号也应遵循最小权限原则（本例仅授权 `ztgd_atelier_blog.*` 即可）。
- 排障用过的 `/tmp/fix-db.sql` 记得删除；若用 `mysql -u root -p` 交互式输入密码，注意不要写成命令行明文参数。

---

## E. 根因总结（给用户看的一句话）

> 这个报错**与博客代码无关**：`Access denied for user 'ztgd_blog'@'localhost'` 是 MySQL 的 **`'用户'@'主机'` 精确匹配 + 密码一致性**问题——要么 `.env` 的 `DB_HOST` 与数据库账号授权的 host 没对齐，要么 `.env` 的 `DB_PASSWORD` 与账号密码不一致（尤其别把管理员密码 `1999684ztgd` 当成数据库密码）。最早的 `Cannot find module 'dotenv'` 只是没装依赖，`npm ci` 已经解决；另外当前 Node 14 必须换成 **16.9.0**，否则最后验收过不了。按本文 A → B → C 顺序执行即可恢复。
