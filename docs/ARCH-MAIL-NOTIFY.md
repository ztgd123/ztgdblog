# 架构设计：邮件通知与回复功能（mail_notify）

> 架构师：高见远（Gao） · 依据 `docs/PRD-mail-notify.md` v2 + 用户已拍板 Q1–Q4
> 项目：`A:\002Git\atblog` · Node.js + Express + MySQL + 原生 ES Modules SPA · PM2 单实例（fork）
> 关联图：本文内嵌类图与时序图；另存 `docs/mail-notify-class-diagram.mermaid`、`docs/mail-notify-sequence-diagram.mermaid`

---

## 0. 已拍板决策（覆盖 PRD 中 PM 推荐，本设计以此为准）

| # | 决策 | 对架构的影响 |
| --- | --- | --- |
| Q1 | **新评论通知 = 每日两次汇总**（北京 08:00 / 20:00） | 不走即时发信；`commentService.create()` **不触发**新评论邮件；新增独立定时汇总调度器扫描 `pending` 评论 |
| Q2 | **信息一致 = 昵称+邮箱联合**（缺邮箱退化只比昵称） | 新增纯函数判定 `isSameAuthor()`，只与**直接父评论**比较 |
| Q3 | **回复直接 approved 立即公开 + 立即发信** | `create()` 按 `parentId` 决定 status；顶层仍 `pending`；回复需 `recount()` 回写 comment_count |
| Q4 | **站点名写死文案「ztgd的小窝」** | 定义常量 `MAIL_SITE_NAME = 'ztgd的小窝'`，邮件主题/正文只用它，不读 `config.siteName` |

> Q5/Q6 采用 PM 推荐默认：两种邮件独立开关（默认开）、`mail_notify_to` 缺省取 `smtp_user`。

---

## Part A · 系统设计

### 1. 实现方案（Implementation Approach）

#### 1.1 核心技术难点

1. **定时汇总在 PM2 单实例下的"恰好一次"发送**：进程重启、误开多实例、同一时刻重复触发都可能导致同一批评论被发两次。需在**无 ALTER TABLE**前提下用 DB 唯一键做幂等。
2. **时区口径**：DB 存 UTC（`db.utcNow()`），调度按北京时间 08:00/20:00，邮件内展示时间也要北京时间。项目已有 `assets/js/timezone.js`（UMD，服务端用 `require('../../assets/js/timezone')`，见 `archiveService.js:5`），复用它，不另写换算。
3. **安全红线**：`config` 表被 `buildSite()` 全量解析进公开 `/api/site/config`；授权码入库后必须防止公开接口泄露、后台脱敏回显、保存时占位符不覆盖。
4. **失败不阻断**：所有发信路径必须 try/catch + logger，绝不把 SMTP 错误抛给评论 API。
5. **零新增前端框架、最少新增依赖**：只加 `nodemailer` 一个后端包。

#### 1.2 nodemailer 版本选型（已联网核实）

| 版本 | engines.node | 结论 |
| --- | --- | --- |
| `10.6.1`（latest） | `>=20.0.0` | ❌ 与 `engines.node >=16.9.0` 冲突，`scripts/verify-node16.js:232` 会直接 FAIL |
| `9.x` | README 声明面向较新运行时，2026 年用 Node 24 工具链发布 | ⚠️ 不建议赌兼容性 |
| **`6.9.16`** | `>=6.0.0`，零生产依赖，CommonJS 入口 `lib/nodemailer.js` | ✅ **选定**，Node 16.9 久经检验、可 `require()`、通过 verify-node16 |

- **落定：`"nodemailer": "6.9.16"`**（精确版本，与现有 8 个依赖的 pin 风格一致；备选 `6.10.1` 同为 `>=6.0.0`、零依赖，亦可）。
- QQ 邮箱：`host=smtp.qq.com`、`port=465`、`secure=true`（SSL）；若 `587` 则 `secure=false`（STARTTLS）。显式设置 `tls.minVersion='TLSv1.2'` + `connectionTimeout/socketTimeout/greetingTimeout=10000`，规避 Node 16 老证书链问题与 SMTP 挂死。
- 只用 SMTP 传输；`createTransport` 每次发信按当前 DB 配置新建（个人站低频，天然跟随配置变更，不做进程内缓存）。

#### 1.3 架构模式与分层

沿用现有 **Route → Service → db.query** 三层，新增**常驻后台调度器**作为第四类组件：

```
前台评论组件(comments.js)  ──POST /api/comments──▶  routes/comments.js
                                                      │
                                                      ▼
                                      commentService.create() ──(回复)──▶ mailService.sendReplyNotification()  [异步 fire-and-forget]
                                                      │
                                                      ▼ (顶层 pending 落库)
   [定时] mailScheduler ─每 12h─▶ claim 槽位(UNIQUE) → 查 pending → 推进水位 → mailService.sendDigest()
                                                      │
后台设置(manage.js) ─PUT /api/admin/config─▶ routes/admin.js (脱敏/跳过占位符) ─▶ config 表
                                                      │
                              mailService / mailScheduler 每次读 config 表（读库，无缓存）
```

- **配置来源**：全部走 `config` 表 KV（复用，无 ALTER TABLE），后台表单入口，`parseConfig()` 按 type 解析。
- **幂等来源**：`config.cfg_key` 的 `UNIQUE KEY uk_cfg_key` 当作分布式锁 + 水位存储。
- **定时来源**：进程内 `setTimeout` 自调度（不引入 node-cron），计算下一个 UTC 00:00/12:00（= 北京 08:00/20:00），最多 12h 一跳，远小于 Node `setTimeout` 上限。

---

### 2. 文件列表（File List）

**新增文件**

| 路径 | 说明 |
| --- | --- |
| `server/services/mailConstants.js` | 新增。集中配置键名、`SMTP_PASS_MASK`、`MAIL_SITE_NAME`、调度槽位/超时常量、内部状态 key 前缀。前后端唯一口径来源（后端 CJS 引用） |
| `server/services/mailTemplates.js` | 新增。两种邮件的主题/正文生成、`htmlToPlainText()`（纯文本化 sanitize 后的 HTML）、北京时间格式化 |
| `server/services/mailService.js` | 新增。`loadSmtpConfig()`、开关判定、`createTransport()`、单次重试发送、`sendReplyNotification()`、`sendDigest()`、`sendTest()`。**所有方法吞掉异常只记日志** |
| `server/services/replyPolicy.js` | 新增。纯函数 `isSameAuthor()` / `shouldNotifyReply()`（KR-2 / Q2），便于单测 |
| `server/services/mailScheduler.js` | 新增。`start()/stop()/runSlotOnce()`；槽位原子占位、水位推进、汇总编排；供 `server.js` 启停与 QA 手动触发 |
| `docs/ARCH-MAIL-NOTIFY.md` | 新增（本文） |
| `docs/mail-notify-class-diagram.mermaid` | 新增（类图副本） |
| `docs/mail-notify-sequence-diagram.mermaid` | 新增（三张时序图副本） |

**修改文件**

| 路径 | 改动 |
| --- | --- |
| `package.json` | `dependencies` 增加 `nodemailer: 6.9.16`（第 9 个生产依赖） |
| `package-lock.json` | `npm install nodemailer@6.9.16 --save-exact` 重新生成 |
| `server.js` | listen 回调里 `mailScheduler.start()`；`shutdown()` 里 `mailScheduler.stop()`（与 `ratelimit.startJanitor/stopJanitor` 对称） |
| `server/services/commentService.js` | `create()` 读 `parentId`→查父评论→定 status（回复 approved / 顶层 pending）；回复非阻塞触发 `mailService.sendReplyNotification`；approved 时 `recount()`；返回 `{id,status,isReply}`；`toDto()` 保持含 `parentId`；新增 `pendingForDigest(lastId)` 查询助手 |
| `server/routes/comments.js` | POST 响应透传 `isReply/status`（原样 `sendOk(result,201)`，无额外逻辑）；更新注释（回复免审核） |
| `server/routes/site.js` | `buildSite()` 后按白名单裁剪，`/config` 只返回 `DEFAULTS` 键 + `siteUrl`；`smtp_*`/`mail_*`（含 camel 别名）一律不下发 |
| `server/routes/admin.js` | `GET /config` 对 `smtp_pass` 脱敏为 `******` 并附 `masked/configured` 标志、过滤内部 `mail_state_*` 键；`PUT /config` 遇 `smtp_pass` 且值为掩码/空则跳过；新增 `POST /api/admin/mail/test` 发测试信（QA 用） |
| `assets/js/views/admin/manage.js` | `SETTINGS_FIELDS` 增加 9 个邮件配置项；`smtp_pass` 用 `type="password"` + 掩码提示；布尔项用勾选；保存时掩码值原样回传（服务端跳过） |
| `assets/js/components/comments.js` | 每条评论加「回复」按钮；按 `parentId` 渲染嵌套树；回复态 banner（「回复 XXX / 取消」）；payload 携带 `parentId`；`authorEmail` 改 `type=text`（避免非法邮箱阻断提交）；按 `isReply` 显示不同 tip |
| `assets/css/components.css` | 新增 `.cmt-reply`、`.comment--child`（缩进层级）、`.comment-replying` banner 样式；沿用现有 `--rose/--line/--ink-soft` 变量 |
| `docs/ARCHITECTURE.md` | 第 927 行 A4 由「本期不做邮件通知，列 v1.1」改为「已实现：SMTP 邮件通知 + 前台回复（见 ARCH-MAIL-NOTIFY.md）」 |

> **不改**：`sql/schema.sql`（`comment` 14 列已够用，`config` 表复用；不新增列/表）、`server/config.js`（邮件配置全在 DB，不进环境变量）、`assets/js/timezone.js`（唯一时区实现，直接复用）。

---

### 3. 数据结构与接口（Data Structures & Interfaces）

#### 3.1 配置键（`config` 表，全部 `cfg_key` ≤ 64）

| 键 | type | 默认 | 说明 |
| --- | --- | --- | --- |
| `smtp_host` | string | `''` | QQ 预填 `smtp.qq.com` |
| `smtp_port` | number | `465` | 465→SSL，587→STARTTLS |
| `smtp_secure` | boolean | `true` | 端口 465 时 true |
| `smtp_user` | string | `''` | QQ 邮箱完整地址 |
| `smtp_pass` | string | `''` | 授权码；**后台脱敏、公开接口绝不下发** |
| `mail_from_name` | string | `MAIL_SITE_NAME` | 发件昵称 |
| `mail_notify_to` | string | `smtp_user` | 博主收件邮箱；缺失→跳过新评论汇总 |
| `mail_comment_notify_enabled` | boolean | `true` | 新评论汇总开关 |
| `mail_reply_notify_enabled` | boolean | `true` | 回复通知开关 |
| `mail_state_last_id` | number | `0` | **内部**：已通知过的最大评论 id（水位） |
| `mail_state_claim_<YYYY_MM_DD_HH>` | string | — | **内部**：槽位占位（UNIQUE 冲突即代表已被领取）。用下划线而非连字符，兼容 `admin.js:458` 的键校验正则 `/^[A-Za-z0-9_]{1,64}$/` |

- 四项 `smtp_host/port/user/pass` 任一缺失 → `mailService.isEnabled()===false`，发信整体静默跳过（debug 日志），不报错不阻断。
- `mail_notify_to` 缺失 → 只跳过新评论汇总；回复通知（`to`=父评论邮箱）不受影响。
- 内部 `mail_state_*` 键由调度器直写 DB，后台 `GET /config` 过滤，不出现在设置表单。

#### 3.2 邮件文案常量（`mailTemplates.js`）

```
MAIL_SITE_NAME = 'ztgd的小窝'          // Q4：写死，不读 config.siteName
SMTP_PASS_MASK = '******'              // 后台掩码占位符
SUBJECT_DIGEST  = `【${MAIL_SITE_NAME}】站点有新的评论`            // 可附（N 条）
SUBJECT_REPLY   = `您在${MAIL_SITE_NAME}的评论有新的回复`
BODY_DIGEST     = '站点有新的评论\n' + 逐条(昵称 / 北京时间 / 目标 / 纯文本正文)
BODY_REPLY      = `您在${MAIL_SITE_NAME}《${targetTitle}》的评论有新的回复：'${replyText}'——${replyName}`
TARGET_TITLE    = article → article.title；note → note.label || '说说'
```

- `htmlToPlainText()`：把入库的 sanitize HTML 转纯文本（`<br>`→换行、去标签、解码 `&amp;/&lt;/&gt;/&quot;/&#39;/&nbsp;`），邮件不嵌 HTML（P2 不在本期）。

#### 3.3 DTO 变更

- `toDto()` **不变**（已含 `parentId`，前端据此建树；不含 email，仍不泄露）。
- `commentService.create()` 返回值由 `{id,status}` 扩为 `{id,status,isReply}`（顶层 `isReply=false`，回复 `true`）；前端据此切 tip。
- `adminToDto()` 不变（后台仍可见 `authorEmail`）。
- `GET /api/admin/config` 单条结构：`{key, value, type, updatedAt, masked?, configured?}`（`smtp_pass` 才有后两个字段）。

#### 3.4 类图（Mermaid）

```mermaid
classDiagram
    class MailConstants {
        +String MAIL_SITE_NAME
        +String SMTP_PASS_MASK
        +Object CONFIG_KEYS
        +Array SLOT_UTC_HOURS
        +String STATE_KEY_PREFIX
    }
    class MailTemplates {
        +digestSubject(count) String
        +digestBody(comments) String
        +replySubject() String
        +replyBody(replyName, replyHtml, targetTitle) String
        +htmlToPlainText(html) String
        +beijingTime(iso) String
    }
    class SmtpConfig {
        +String host
        +Number port
        +Boolean secure
        +String user
        +String pass
        +String fromName
        +String notifyTo
        +Boolean commentEnabled
        +Boolean replyEnabled
    }
    class MailService {
        +loadSmtpConfig() SmtpConfig
        +isEnabled() Boolean
        -buildTransport(cfg) Transporter
        -sendWithRetry(mailOptions) Promise
        +sendReplyNotification(ctx) Promise
        +sendDigest(comments) Promise
        +sendTest(to) Promise~Boolean~
    }
    class ReplyPolicy {
        +isSameAuthor(nameA, emailA, nameB, emailB) Boolean
        +shouldNotifyReply(parent, reply) Boolean
        -normName(s) String
        -normEmail(s) String
    }
    class MailScheduler {
        -Object timer
        -Boolean running
        +start() void
        +stop() void
        +runSlotOnce() Promise
        -nextSlotDelayMs(now) Number
        -claimSlot(slotKey) Boolean
        -readWatermark() Number
        -advanceWatermark(maxId) void
    }
    class CommentService {
        +create(payload, ipHash) Object
        +pendingForDigest(lastId) Array
        +recount(targetType, targetId) Number
        +list(targetType, targetId, page) Object
    }
    class Comment {
        +BigInt id
        +String targetType
        +BigInt targetId
        +BigInt parentId
        +String authorName
        +String authorEmail
        +String content
        +String status
        +Date createdAt
    }
    class ConfigStore {
        +get(key) String
        +set(key, value, type) void
        +insertIfAbsent(key, value) Boolean
    }
    class SiteRoute {
        +PUBLIC_SITE_KEYS Set
        +buildSite(rows) Object
        +publicSite(site) Object
    }
    class AdminRoute {
        +getConfig() Object
        +putConfig(items) Object
        +mailTest() Object
        -maskIfSecret(key, row) Object
    }
    class CommentsComponent {
        +mount(options) Object
        -itemHtml(comment) String
        -buildTree(list) Array
        -onReplyClick(id, name) void
        -onSubmit(event) void
    }

    MailService --> MailConstants : 读取键名/常量
    MailService --> MailTemplates : 生成主题与正文
    MailService --> SmtpConfig : 构建 transporter
    MailService --> ConfigStore : 读配置
    MailScheduler --> MailService : 触发发信
    MailScheduler --> ConfigStore : 槽位占位/水位
    MailScheduler --> CommentService : pendingForDigest()
    ReplyPolicy ..> Comment : 比较父子作者信息
    CommentService --> ReplyPolicy : shouldNotifyReply()
    CommentService --> MailService : 回复异步通知
    CommentService --> Comment : 读写
    SiteRoute --> MailConstants : 敏感键白名单排除
    AdminRoute --> MailService : sendTest()
    AdminRoute --> ConfigStore : 脱敏读写
    CommentsComponent --> Comment : 树渲染 + parentId
```

#### 3.5 API 变更清单

| 方法 | 路径 | 变更 |
| --- | --- | --- |
| GET | `/api/site/config` | **白名单裁剪**：`site` 只含 `DEFAULTS` 键 + `siteUrl`；验证响应无任何 `smtp*`/`mail*`/授权码 |
| GET | `/api/admin/config` | `smtp_pass` 脱敏为 `******`（+`masked:true,configured:bool`）；过滤 `mail_state_*` |
| PUT | `/api/admin/config` | `smtp_pass` 值为 `******` 或空 → 跳过该项，不覆盖原值；其余同原逻辑 |
| POST | `/api/admin/mail/test` | **新增**：向 `mail_notify_to`（或 body.to）发测试信，返回 `{ok,to,error?}`；失败返回 200 + error 字段，不 5xx |
| POST | `/api/comments` | 响应体新增 `isReply`；回复落 `approved` 并立即公开；新评论仍 `pending` |
| GET | `/api/comments` | 不变（树由前端按 `parentId` 组装，减少接口改动与回归面） |

---

### 4. 程序调用流程（Program Call Flow）

#### 4.1 评论提交（顶层 pending / 回复 approved）

```mermaid
sequenceDiagram
    autonumber
    participant U as 访客浏览器
    participant C as CommentsComponent
    participant R as routes/comments.js
    participant S as CommentService
    participant D as DB(config/comment)
    participant P as ReplyPolicy
    participant M as MailService

    U->>C: 点击「回复 XXX」/ 填写表单
    C->>C: 记录 replyTo={id,name}，payload.parentId=id
    C->>R: POST /api/comments (含 parentId?)
    R->>R: ratelimit.allowComment(ipHash)
    R->>S: create(payload, ipHash)
    S->>S: 校验 targetType/targetId/昵称/正文
    alt parentId 非空（回复）
        S->>D: SELECT 父评论(author_name,email,status,target)
        S->>S: status = 'approved'
    else 顶层评论
        S->>S: status = 'pending'
    end
    S->>D: INSERT comment (status=?, parent_id=?)
    S-->>R: {id,status,isReply}
    R-->>C: 200 {code:0,data:{id,status,isReply}}
    C->>C: tip = isReply ? '回复已发布' : '已提交，审核通过后显示'
    C->>R: GET /api/comments（reload，按 parentId 建树）
    opt 回复且父有效且非 spam
        S-->>M: fire-and-forget sendReplyNotification(...)（不 await）
        M->>D: 读 smtp_* 配置
        alt 配置齐全且开关开
            M->>P: shouldNotifyReply(parent, reply)
            alt 信息不一致且父邮箱非空
                P-->>M: true
                M->>M: 生成正文(纯文本/北京时间/站点名)
                M->>M: transporter.sendMail()（失败重试 1 次）
            else 追评/无邮箱
                P-->>M: false（跳过发信）
            end
        else 未配置/关闭
            M->>M: debug 日志，静默跳过
        end
        M->>M: 异常统一 catch -> logger.warn，绝不外抛
    end
```

#### 4.2 定时汇总（北京 08:00 / 20:00）

```mermaid
sequenceDiagram
    autonumber
    participant T as setTimer(自调度)
    participant SCH as MailScheduler
    participant D as DB(config/comment)
    participant M as MailService
    participant B as 博主邮箱

    Note over T,SCH: server.js listen 后 start()：计算下一 UTC 00:00/12:00（=北京 08/20 点）
    T->>SCH: 到点触发 runSlotOnce()
    SCH->>SCH: 计算 slotKey=北京YYYY_MM_DD_HH
    SCH->>D: BEGIN; INSERT config(mail_state_claim_<slotKey>)
    alt UNIQUE 冲突（已被领取/另一实例）
        D-->>SCH: ER_DUP_ENTRY
        SCH->>SCH: ROLLBACK，跳过本次（幂等：绝不重复发）
    else 领取成功
        SCH->>D: SELECT value FROM config WHERE key=mail_state_last_id
        D-->>SCH: lastId
        SCH->>D: SELECT pending 评论 WHERE id>lastId (JOIN article/note 取标题) ORDER BY id LIMIT 500
        D-->>SCH: comments[]
        SCH->>D: UPDATE mail_state_last_id = max(id)（先推进水位，at-most-once）
        SCH->>D: COMMIT
        alt comments 非空且开关开且配置齐全且 mail_notify_to 存在
            SCH->>M: sendDigest(comments)
            M->>M: digestBody()：北京时间/昵称/目标/纯文本正文
            M->>B: transporter.sendMail()（失败重试 1 次）
            B-->>M: 投递结果
        else 空/关闭/缺配置/缺收件人
            SCH->>SCH: debug 日志，跳过发信
        end
    end
    SCH->>T: 计算并注册下一个槽位（12h 后）
```

#### 4.3 回复发信（信息一致判定）

```mermaid
sequenceDiagram
    autonumber
    participant M as MailService
    participant D as DB(config)
    participant P as ReplyPolicy
    participant V as 被回复者邮箱

    M->>M: sendReplyNotification({parent, reply, targetTitle})
    M->>D: 读 smtp_* + mail_reply_notify_enabled
    alt 未配置 或 开关关闭 或 父评论 spam/不存在
        M->>M: 静默跳过（debug）
    else 可发
        M->>P: shouldNotifyReply(parent, reply)
        Note over P: 两边都有邮箱：trim+小写相同 且 昵称相同 → 追评(false)<br/>任一边无邮箱：只比昵称<br/>只与直接父评论比较
        alt 信息不一致（=回复）且 parent.author_email 非空
            P-->>M: true
            M->>M: replyBody()：固定文案+站点名+《标题》+纯文本+昵称
            M->>V: from=smtp_user，to=parent.author_email
            V-->>M: 结果
        else 追评 或 父无邮箱
            P-->>M: false → 跳过
        end
    end
    M->>M: 全程 try/catch，失败仅 logger.warn
```

---

### 5. 待明确事项（Anything UNCLEAR）

| # | 事项 | 默认假设（不阻塞开发，工程师按此实现） |
| --- | --- | --- |
| U1 | **说说页当前没有评论 UI**：`notes.js` 未挂载 `Comments` 组件，评论组件仅在 `articleDetail.js` 使用；但评论 API 支持 `targetType='note'` | 本期回复功能落在 `comments.js` 组件，覆盖文章页；说说页如需评论入口需另行挂载（超出 PRD 明确点，列为后续）；邮件模板已能处理 `note` 目标（标题→"说说"） |
| U2 | 槽位回补：进程在 08:00 恰好停机，重启后是否补发 | **不补发** missed slot，只调度下一个槽位；错过的评论按水位由下一槽位兜住（最长 12h 延迟，PRD 已接受） |
| U3 | 发送与推进水位的先后 | **先推进水位再发信**（at-most-once）：崩溃时宁可丢一封汇总，也不重复打扰博主；PRD 明确"避免同一批被发两次" |
| U4 | 汇总条数上限 | 单次 `LIMIT 500`；超出部分留下一槽位（个人站不会触发） |
| U5 | `smtp_pass` 用户真想设为 `******` | 视为占位符跳过；QQ 授权码为 16 位，实际不可能，可接受 |
| U6 | 测试信端点鉴权 | 挂在 `/api/admin/*` 下，沿用 `requireAuth`，仅登录博主可调用 |

---

## Part B · 任务分解

### 6. 所需依赖包（Required Packages）

```
- nodemailer@6.9.16: SMTP 发信（engines.node >=6.0.0，零生产依赖，CommonJS，兼容 Node 16.9）
```

> 不新增 node-cron / 前端框架 / 其他包；定时用原生 `setTimeout`，富文本用现有 `sanitize-html` 的输出做纯文本化。

### 7. 有序任务列表（Ordered Task List）

> 依赖图见第 9 节。原则：T01 基础设施先行；T02/T04 为纯后端可并行；T03/T05 分别依赖后端能力。

#### T01 · 项目基础设施与共享约定
- **源文件**：`package.json`、`package-lock.json`、`server/services/mailConstants.js`、`docs/ARCHITECTURE.md`
- **依赖**：无
- **优先级**：P0
- **要点**：安装并锁定 `nodemailer@6.9.16`；集中定义配置键名/掩码/站点名/槽位常量；更新 A4 文档描述；`verify-node16.js` 全绿（依赖树无 >16.9 下限的包）。

#### T02 · 邮件核心服务与公开接口安全
- **源文件**：`server/services/mailTemplates.js`、`server/services/mailService.js`、`server/routes/site.js`
- **依赖**：T01
- **优先级**：P0
- **要点**：模板/纯文本化/北京时间；`isEnabled()` 静默禁用；发送单次重试与全链路 try/catch；`/api/site/config` 白名单裁剪，验证无 `smtp*`/`mail*` 泄露（KR-7 红线 ①）。

#### T03 · 定时汇总调度器与后台配置接口
- **源文件**：`server/services/mailScheduler.js`、`server/routes/admin.js`、`server.js`
- **依赖**：T01、T02
- **优先级**：P0
- **要点**：`setTimeout` 自调度（UTC 00/12=北京 08/20）；DB UNIQUE 槽位占位 + 水位幂等（先推进后发信）；`server.js` 启停对称；`GET/PUT /config` 脱敏与占位符跳过（KR-7 红线 ②③）；新增 `POST /api/admin/mail/test`。

#### T04 · 评论服务改造与回复判定
- **源文件**：`server/services/replyPolicy.js`、`server/services/commentService.js`、`server/routes/comments.js`
- **依赖**：T01、T02
- **优先级**：P0
- **要点**：`parentId` 有效→回复 `approved`+`recount()`+异步发信，顶层仍 `pending`；`isSameAuthor` 昵称+邮箱联合判定（缺邮箱退化昵称、只比直接父）；返回 `isReply`；父 spam/不存在跳过发信但照常入库；发信异常绝不阻断。

#### T05 · 前台回复交互、后台表单与样式
- **源文件**：`assets/js/components/comments.js`、`assets/js/views/admin/manage.js`、`assets/css/components.css`
- **依赖**：T03、T04
- **优先级**：P0
- **要点**：回复按钮+树渲染+`parentId` payload+提示语；9 项邮件配置表单（`smtp_pass` 密码框+掩码提示、布尔开关）；邮箱改 `type=text`；回归 4 断点样式。

### 8. 跨文件共享约定（Shared Knowledge）

1. **配置键名**：一律用 `mailConstants.js` 导出的常量，禁止在业务代码里硬编码字符串字面量；内部状态键统一前缀 `mail_state_`。
2. **敏感信息**：`smtp_pass` 公开接口（`site.js`）**永不返回**；后台回显固定 `SMTP_PASS_MASK='******'`；保存时值等于掩码或空则跳过；备份接口 `admin.js:538 BACKUP_TABLES` 含 `config`（登录态，含授权码）——保持现状但知晓其存在，不在公开面暴露。
3. **站点名**：邮件相关一律 `MAIL_SITE_NAME='ztgd的小窝'`，与 `site.js:16 DEFAULTS.siteName`（`ZTGD 的小窝`）刻意不同，不得读配置。
4. **响应格式**：所有 API 维持 `{code,data,message}`（`response.sendOk`）；失败走 `errors.errorMiddleware`；测试信端点失败返回 200 + `{ok:false,error}` 而非 5xx。
5. **时间口径**：DB 存 UTC（`db.utcNow()`/`db.toIso()`）；邮件展示时间用 `timezone.beijingParts(iso)` 拼 `YYYY-MM-DD HH:mm`；调度槽位 UTC 00:00/12:00 ≡ 北京 08:00/20:00（北京固定 +8，无 DST）。
6. **错误码**：不新增业务错误码；邮件失败仅日志，不产生新的 HTTP/code。
7. **发信开关**：`mail_comment_notify_enabled` 只控汇总、`mail_reply_notify_enabled` 只控回复；缺省（配置不存在）视为 `true`。
8. **幂等语义**：槽位 claim 用 `INSERT` + 捕获 `ER_DUP_ENTRY`；水位 `mail_state_last_id` 单调递增；**先推进水位再发信**（at-most-once）。
9. **回复判定**：大小写/空格不敏感（`trim().toLocaleLowerCase()`）；邮箱比较含 `trim()+小写`；只比直接父；父不存在/spam 跳过发信但入库。
10. **非阻塞**：回复发信用 fire-and-forget（不 await），异常 `.catch()` + 内部 try/catch 双保险；SMTP 超时统一 10s。
11. **前端树**：`GET /api/comments` 返回扁平列表（含 `parentId`），前端 `buildTree()` 按 `parentId` 组织；孤儿 parent（父被删）降级为顶层展示，不丢评论。
12. **依赖约束**：生产依赖从 8 → 9（仅 nodemailer）；`verify-node16.js` 需全绿；不引入前端框架。

### 9. 任务依赖图（Mermaid）

```mermaid
graph LR
    T01["T01 基础设施与共享约定<br/>package/lock/constants/ARCH文档"]
    T02["T02 邮件服务 + 公开接口安全<br/>templates/service/site"]
    T03["T03 调度器 + 后台配置<br/>scheduler/admin/server"]
    T04["T04 评论服务 + 回复判定<br/>replyPolicy/commentService/routes"]
    T05["T05 前台回复 + 表单 + 样式<br/>comments/manage/components.css"]

    T01 --> T02
    T01 --> T03
    T01 --> T04
    T02 --> T03
    T02 --> T04
    T03 --> T05
    T04 --> T05
```

---

### 10. 回归风险点与验证策略（QA 输入）

| # | 风险点 | 验证策略 |
| --- | --- | --- |
| R1 | **KR-7 授权码泄露**（最高危） | `curl /api/site/config` 全文 `grep -iE 'smtp|mail|pass|授权'` 应为 0 命中（含驼峰 `smtpPass/mailNotifyTo`）；后台 `GET /api/admin/config` 中 `smtp_pass.value==='******'` 且 `masked===true` |
| R2 | 保存把掩码写回库 | 后台保存设置（不改授权码）后查 DB：`smtp_pass` 原值不变；重启服务后后台仍显示 `******`、发信仍成功 |
| R3 | 顶层评论仍 pending / 不受发信影响 | 提交顶层评论：DB `status=pending`、前台不自见、API 201；SMTP 故意填错时评论照常入库、前端无报错、日志有 fail |
| R4 | 回复直接 approved + 计数 | 对已 approved 评论回复：新行 `status=approved`、前台立即可见、目标 `comment_count` +1（`recount`） |
| R5 | Q2 判定正确性 | ①同名同邮箱→追评不发信；②同名不同邮箱→回复发信；③同名任一方空邮箱→追评；④不同名→回复；⑤多级回复只比直接父。用测试信/日志断言 |
| R6 | 被回复者无邮箱 | 父评论 `author_email=''`：回复入库成功、不发信、日志无异常 |
| R7 | 汇总定时与幂等 | 手动触发 `runSlotOnce()`（或临时把槽位调到下一分钟）：①有 pending 时发汇总；②连续触发两次第二次因 claim 冲突跳过（无重复邮件）；③`mail_state_last_id` 推进后同一批不再发；④空 pending 不发信 |
| R8 | 时区 | 邮件里的评论时间 = 北京时间（与前台显示一致）；调度在北京 08/20 触发（UTC 00/12）；DB `created_at` 仍 UTC |
| R9 | 站点名/模板 | 邮件主题/正文出现「ztgd的小窝」而非「ZTGD 的小窝」；回复正文符合 KR-4 模板；`《标题》` 文章取标题、说说取"说说" |
| R10 | 未配置/缺收件人静默 | 清空 `smtp_*`：发信静默、评论/回复不受影响；`mail_notify_to` 空：无汇总信但回复信正常 |
| R11 | 评论树渲染 | 回复按层级缩进显示；点击回复带出 banner 与 `parentId`；孤儿 parent（删父）不丢子评论；4 断点无溢出 |
| R12 | Node 16 兼容 | Node 16.9.x 下 `npm ci && npm start` 成功；`npm run verify:full` 全绿；依赖树恰 9 个生产依赖、无 18+ 包 |

> 建议 QA 直接复用 `docs/qa-e2e.js` 的浏览器驱动模式，增加上述 API/DB 断言；邮件以「测试信端点 + 日志 + 本地 SMTP 捕获（如临时把 smtp_host 指向测试桩）」组合验证，避免依赖真实 QQ 邮箱配额。

---

### 附：设计对 PRD 验收标准的覆盖

PRD 第 5 节全部勾选项均有对应任务（T01–T05）与验证项（R1–R12）。其中 P1-3「每日两次汇总」因 Q1 升为 P0（T03）；P1-5「端口推断加密」本设计以 `smtp_secure` 显式配置 + 文档引导实现（默认值贴合 465/587），未做自动推断以控制改动面；P2 富文本/日志页/退订不在本期。
