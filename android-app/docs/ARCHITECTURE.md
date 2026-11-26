# 说说安卓端 · 系统架构设计（ARCHITECTURE）

> 项目：`atblog_notes_android`（ZTGD 的小窝 · 说说 App）
> 版本：v1
> 作者：高见远（架构师）
> 语言：中文（注释解释「为什么」，与仓库现有代码风格对齐）
> 依据：`android-app/docs/PRD.md` + team-lead 对 Q1~Q6 的拍板结论 + 后端源码实测契约（`server/services/noteService.js`、`server/upload.js`、`server/routes/admin.js`、`server/app.js`、`assets/js/timezone.js`）
> 定位：**本文是工程师可直接照着写代码的设计**，文件路径、类/方法签名、参数、约定均具体到可落地；只给 data class 草图与接口签名，不含函数体实现。

---

## Part A · 系统设计

### 1. 实现方案与技术选型

#### 1.1 核心技术难点与对策总览

| # | 难点 | 对策（本文对应章节） |
| - | - | - |
| 1 | 登录 token 只在 `Set-Cookie`（HttpOnly）、响应体无 token，却要「重启免登录」 | 自实现 `PersistentCookieJar`（OkHttp `CookieJar` 两方法），SharedPreferences + `org.json` 序列化（§3、§6.5） |
| 2 | 服务端魔数校验 + 扩展名必须与真实格式一致 | 用 `Bitmap.compress(JPEG)` 输出真正 JPEG，文件名 `.jpg`；透明图先铺白底（§6.3、§5） |
| 3 | 手机竖拍 EXIF 方向被忽略会横过来；大图直接解码 OOM | 先 `inJustDecodeBounds` 测尺寸算 `inSampleSize`，再按 EXIF 矩阵旋转，方向烘焙进像素（§6.3） |
| 4 | 500 KB 目标 + <5 MB 硬约束 | 「先降质量、再降分辨率」两阶段迭代，每档写内存流看字节数（§6.3） |
| 5 | 上传要有事务性，不能留下「说说已建但图片缺失」的脏数据 | 全图上传成功才提交说说；失败整批阻断并可断点重试（§4.1、§6.3） |
| 6 | 内网 `http://192.168.x.x:3000` 要能测，又不能把生产 HTTPS 降级 | cleartext 只做「允许」不做「降级」，代码层禁止 scheme 回退（§5.1） |
| 7 | Base URL 可配置，换域名要立即全局生效且旧登录态失效 | `ApiClient` 每次请求动态读取 Base URL；换域名时清 Cookie + 登录态（§6.1、§5.4） |
| 8 | 时间统一北京时间，不用设备时区 | 与后端 `timezone.js` 同构：UTC 解析 → 加 8 小时 → 用 UTC 时区格式化（§6.2） |
| 9 | 列表展示不做 Markdown 渲染库 | 服务端 `toDto()` 已返回白名单清洗过的 `contentHtml`，用 Android 内置 `Html.fromHtml`（§1.3） |

#### 1.2 架构模式

- **单 Activity + Jetpack Compose Navigation**：`MainActivity` 只做宿主，四个屏（登录 / 列表 / 发布 / 设置）是可导航的 Composable，避免多 Activity 的跳转与状态传递成本。
- **MVVM**：每个屏一个 `ViewModel` 持有 `StateFlow<UiState>`，屏只负责渲染与发事件；ViewModel 通过 Repository 取数，不碰 OkHttp。
- **Repository 模式**：`AuthRepository` / `NoteRepository` / `ImageRepository` / `SettingsRepository` 屏蔽网络与本地存储细节，ViewModel 面对的是「领域语义」而非 JSON。
- **手动 ServiceLocator（零依赖 DI）**：一个 `object ServiceLocator` 持有全局单例（OkHttpClient、各 Repository）。**不引入 Hilt/Koin/Dagger**——用户极度在意依赖体积，这一点依赖注解处理器带来的 Dex 增长没有必要。
- **协程**：网络与压缩全部 `suspend` + `Dispatchers.IO`，Compose 侧用 `collectAsStateWithLifecycle`。

#### 1.3 技术栈与依赖清单（含逐项引入理由）

**运行时依赖白名单（只允许以下这些）：**

| 依赖 | 引入理由（为什么必须有） |
| - | - |
| Kotlin + 协程（`kotlinx-coroutines-android`） | 语言形态已确认；`suspend` 是网络/压缩异步编排的基础，Compose 与 lifecycle 已传递依赖，显式声明只为锁定版本 |
| Jetpack Compose（`androidx.activity:activity-compose` + Compose BOM：`ui` / `ui-tooling-preview` / `material3`） | UI 形态已确认；`activity-compose` 同时提供 `ActivityResultContracts`（拍照 / Photo Picker），一鱼两吃 |
| `androidx.navigation:navigation-compose` | 单 Activity 四屏导航 + 401 全局跳转的标准做法，属于 Jetpack 生态，无第三方体积 |
| `androidx.lifecycle:lifecycle-viewmodel-compose` / `lifecycle-runtime-ktx` | ViewModel 存活与 `StateFlow` 生命周期安全收集，Jetpack 标准件 |
| `androidx.core:core-ktx` | 提供 `FileProvider`（相机临时文件共享）、`Context` 扩展，Compose 的传递依赖 |
| OkHttp（`com.squareup.okhttp3:okhttp`） | 网络层事实标准；multipart 上传、`CookieJar` 接口、Interceptor（401 拦截）都直接满足需求，无需二次封装框架 |
| Coil（`io.coil-kt:coil-compose`） | Compose 原生图片加载；**底层复用同一个 OkHttpClient**（见 §6.6），不另起连接池，不做重复网络栈 |

**明确禁止引入（附「为什么不用」）：**

| 禁止项 | 为什么不用 |
| - | - |
| Retrofit | 只有 4 个 endpoint，OkHttp 直接构造 `Request` + `org.json` 解析即可。Retrofit 会额外带入 OkHttp 之外的反射/注解/Converter 链，为 4 个接口不值 |
| Gson / Moshi | API 契约极简（`{code,data,message}` 三层），`org.json.JSONObject` 是 Android 内置、零 Dex 成本；引 JSON 库纯属体积浪费 |
| Markdown 渲染库（CommonMark / Markwon 等） | 服务端 `toDto()` 已返回 `contentHtml`（`markdown.render` 已做白名单清洗），Android 内置 `Html.fromHtml` 足够渲染其有限标签子集；图片走独立 `images` 数组，不依赖 HTML 里的 `<img>`。这是用户明确硬偏好 |
| Glide | 与 Coil 二选一，Coil 对 Compose 是一等公民且共享 OkHttp client |
| WorkManager | v1 无后台/延迟任务，发布是前台即时操作；引入它会带 Room/SQLite 依赖链 |
| Room | v1 不需要本地 DB；Base URL、登录态、Cookie 用 SharedPreferences 足够（P2 离线草稿不在 v1） |
| Hilt / Koin / Dagger | 见 §1.2，手动 ServiceLocator 即可 |
| 任何广告 / 分析 / 崩溃上报 SDK | 个人使用，不需要，且违反依赖纪律 |

> Gradle 版本起点（工程师可微调）：AGP 8.7.x、Kotlin 2.0.x（含 `kotlin.plugin.compose`）、Compose BOM 2024.12.x、OkHttp 4.12.x、Coil 2.6.x、`compileSdk/targetSdk 35`、`minSdk 24`。`minSdk 24` 的理由：`java.text`/`ExifInterface.getAttributeInt`/Photo Picker 向后兼容均在此版本以上成立。

---

### 2. 完整文件列表（相对 `android-app/`）

```
android-app/
├── settings.gradle.kts                          # 仓库与插件仓库声明
├── build.gradle.kts                              # root：插件版本统一声明
├── gradle.properties                             # JVM 参数 / Compose enabled
├── gradle/wrapper/gradle-wrapper.properties
├── app/
│   ├── build.gradle.kts                          # 应用级依赖白名单（§1.3）
│   ├── proguard-rules.pro                        # 仅保留 OkHttp/Coil 必要规则
│   └── src/main/
│       ├── AndroidManifest.xml                   # 权限 / cleartext / FileProvider / 单 Activity
│       ├── res/
│       │   ├── xml/network_security_config.xml   # cleartext 策略（§5.1）
│       │   ├── xml/file_paths.xml                # 相机临时文件共享路径
│       │   ├── values/strings.xml                # 全部中文提示文案（§6.4）
│       │   └── values/themes.xml                 # Material 3 主题（跟随系统，不做手动深色开关）
│       └── java/com/ztgd/atblognotes/
│           ├── AtBlogApp.kt                      # Application：初始化 ServiceLocator
│           ├── MainActivity.kt                   # 单 Activity 宿主，setContent { AppNavHost() }
│           ├── di/
│           │   └── ServiceLocator.kt             # 手动单例容器（零依赖 DI）
│           ├── network/
│           │   ├── ApiClient.kt                  # OkHttp 封装：get/postJson/uploadImage + 401 拦截
│           │   ├── PersistentCookieJar.kt        # 实现 okhttp3.CookieJar，按 host 存取
│           │   ├── CookieStorage.kt              # Cookie <-> JSON <-> SharedPreferences
│           │   ├── ApiException.kt               # sealed class 错误分类 + 用户可读中文文案（§6.4）
│           │   └── ApiResponseParser.kt          # 统一响应 {code,data,message} 解析（org.json）
│           ├── domain/
│           │   ├── model/
│           │   │   ├── Note.kt                   # Note / NotePage
│           │   │   ├── User.kt                   # User / LoginResult
│           │   │   ├── NoteInput.kt              # NoteInput / NoteCreateResult
│           │   │   └── UploadResult.kt           # UploadResult / CompressedImage
│           │   └── repository/
│           │       ├── SettingsRepository.kt     # Base URL / 登录态持久化 + 换域名失效（§6.1）
│           │       ├── AuthRepository.kt         # login / logout / 401 事件 / 测试连接
│           │       ├── NoteRepository.kt         # listNotes / createNote
│           │       └── ImageRepository.kt        # compress + uploadAll 编排（事务性，§4.1）
│           ├── util/
│           │   ├── BaseUrl.kt                    # 规范化 / API 全路径 / 图片 URL 解析（§6.1）
│           │   ├── TimeFormatter.kt              # UTC ISO -> 北京时间 yyyy-MM-dd HH:mm（§6.2）
│           │   ├── ImageCompressor.kt            # 解码 + EXIF 校正 + 迭代压缩（§6.3）
│           │   └── ImagePicker.kt                # TakePicture/FileProvider + PickMultipleVisualMedia 封装
│           └── ui/
│               ├── navigation/AppNavHost.kt      # NavHost + 401 全局跳转订阅
│               ├── theme/{Color,Theme,Type}.kt   # Material 3 主题三件套
│               ├── login/{LoginScreen,LoginViewModel}.kt
│               ├── home/{HomeScreen,HomeViewModel,NoteCard}.kt
│               ├── publish/{PublishScreen,PublishViewModel}.kt
│               └── settings/{SettingsScreen,SettingsViewModel}.kt
```

---

### 3. 关键数据结构与接口定义

#### 3.1 Kotlin data class 草图（只给字段，不写实现）

```kotlin
// ---- domain/model/Note.kt ----
data class Note(
    val id: Long,
    val label: String,          // 单标签，可空串
    val content: String,        // Markdown 原文（摘要/trim 展示用）
    val contentHtml: String,    // 服务端已渲染且白名单清洗的 HTML（正文展示用）
    val images: List<String>,   // 服务端返回：可能为 /uploads/... 相对路径或 http(s) 外链
    val publishedAt: String,    // UTC ISO 带 Z，如 2024-06-01T01:30:00Z
    val year: String,           // 服务端按北京时间算的分组年份
    val viewCount: Int,
    val status: String          // "draft" | "published"（adminList 额外带回）
)

data class NotePage(
    val list: List<Note>,
    val total: Int,
    val page: Int,
    val pageSize: Int,
    val pages: Int
)

// ---- domain/model/User.kt ----
data class User(val id: Long, val username: String)
data class LoginResult(val user: User)

// ---- domain/model/NoteInput.kt ----
data class NoteInput(
    val content: String,
    val images: List<String>,        // 提交时 joinToString(",")（Q5）
    val label: String,
    val publishedAt: String = "",    // Q3：v1 留空，服务端 parseUtcDateTime 对空串取 utcNow()
    val status: String               // "published" | "draft"
)
data class NoteCreateResult(val id: Long, val status: String)

// ---- domain/model/UploadResult.kt ----
data class UploadResult(val url: String, val filename: String, val bytes: Long)

/** 一张待发布图片在端上的完整生命周期状态 */
data class CompressedImage(
    val sourceKey: String,           // 原始 Uri 字符串，用于失败重试去重
    val file: java.io.File,          // 压缩后的真 JPEG 临时文件
    val bytes: Long,
    var serverUrl: String? = null    // 上传成功后回填；整批失败重试时跳过已成功者
)

// ---- network/ApiException.kt（sealed class，非 data class）----
sealed class ApiException(message: String) : Exception(message) {
    class Network          : ApiException("网络连接失败，请检查网络后重试")
    class Timeout          : ApiException("连接超时，请稍后重试")
    class Server(val code: Int) : ApiException("服务暂时不可用，请稍后重试")
    class Unauthorized     : ApiException("登录已过期，请重新登录")
    class Business(msg: String) : ApiException(msg.ifBlank { "操作失败，请稍后重试" })
    class InvalidBaseUrl   : ApiException("请输入完整的服务器地址（如 https://blog.example.com）")
    class CompressFailed   : ApiException("图片处理失败，已跳过该图")
    class UploadTooLarge   : ApiException("图片过大，请删除或重新压缩")
}
```

#### 3.2 类关系图（Mermaid classDiagram）

```mermaid
classDiagram
    direction LR

    class Note {
        +Long id
        +String label
        +String content
        +String contentHtml
        +List~String~ images
        +String publishedAt
        +String year
        +Int viewCount
        +String status
    }
    class NotePage {
        +List~Note~ list
        +Int total
        +Int page
        +Int pageSize
        +Int pages
    }
    class NoteInput {
        +String content
        +List~String~ images
        +String label
        +String publishedAt
        +String status
    }
    class CompressedImage {
        +String sourceKey
        +File file
        +Long bytes
        +String serverUrl
    }
    class UploadResult {
        +String url
        +String filename
        +Long bytes
    }

    class ApiClient {
        -OkHttpClient client
        -SettingsRepository settings
        -MutableSharedFlow unauthorizedFlow
        +get(path, query) String suspend
        +postJson(path, body) String suspend
        +uploadImage(file) UploadResult suspend
        +currentBaseUrl() String
    }
    class PersistentCookieJar {
        -CookieStorage storage
        +saveFromResponse(url, cookies) Unit
        +loadForRequest(url) List~Cookie~
        +clearAll() Unit
    }
    class CookieStorage {
        +load() List~Cookie~
        +save(cookies) Unit
        +clear() Unit
    }
    class ApiResponseParser {
        +parse(json) JsonObject
        +dataOf(json) JsonElement
    }

    class SettingsRepository {
        +baseUrl() String
        +saveBaseUrl(url) Unit
        +isLoggedIn() Boolean
        +currentUser() User?
        +saveLogin(user) Unit
        +clearLogin() Unit
    }
    class AuthRepository {
        +login(username, password) LoginResult suspend
        +logout() Unit
        +testConnection() Boolean suspend
        +onUnauthorized() Unit
    }
    class NoteRepository {
        +listNotes(page, pageSize, status) NotePage suspend
        +createNote(input) NoteCreateResult suspend
    }
    class ImageRepository {
        +compress(uris) List~CompressedImage~ suspend
        +uploadAll(images, onProgress) List~String~ suspend
    }

    class ImageCompressor {
        +compress(uri) CompressedImage suspend
    }
    class BaseUrl {
        +normalize(raw) String
        +apiUrl(base, endpoint) String
        +resolveImageUrl(base, url) String
    }
    class TimeFormatter {
        +beijing(value) String
    }

    class LoginViewModel
    class HomeViewModel
    class PublishViewModel
    class SettingsViewModel
    class AppNavHost

    NotePage "1" *-- "*" Note
    ImageRepository ..> ImageCompressor : uses
    ImageRepository ..> ApiClient : uploadImage
    ImageRepository ..> CompressedImage : produces
    ImageRepository ..> UploadResult : consumes
    NoteRepository ..> NoteInput : consumes
    NoteRepository ..> NotePage : returns
    NoteRepository ..> ApiClient : uses
    AuthRepository ..> ApiClient : uses
    AuthRepository ..> SettingsRepository : uses
    ApiClient --> PersistentCookieJar : stores cookies
    PersistentCookieJar --> CookieStorage : persists
    ApiClient ..> ApiResponseParser : parses
    ApiClient ..> BaseUrl : resolves
    SettingsRepository ..> BaseUrl : normalizes
    ApiClient ..> SettingsRepository : reads baseUrl
    HomeViewModel --> NoteRepository : uses
    HomeViewModel ..> TimeFormatter : formats
    PublishViewModel --> NoteRepository : uses
    PublishViewModel --> ImageRepository : uses
    LoginViewModel --> AuthRepository : uses
    SettingsViewModel --> SettingsRepository : uses
    SettingsViewModel --> AuthRepository : uses
    AppNavHost ..> ApiClient : observes unauthorizedFlow
    AppNavHost --> LoginViewModel : navigates
    AppNavHost --> HomeViewModel : navigates
    AppNavHost --> PublishViewModel : navigates
    AppNavHost --> SettingsViewModel : navigates
```

#### 3.3 Repository 方法签名（工程师照此实现）

```kotlin
interface SettingsRepositoryContract {
    fun baseUrl(): String                       // 已规范化；未配置返回 ""
    fun saveBaseUrl(raw: String)                // 换域名时触发失效（§6.1）
    fun isLoggedIn(): Boolean                   // 登录态标记 && CookieJar 有未过期 Cookie
    fun currentUser(): User?
    fun saveLogin(user: User)
    fun clearLogin()                            // 同时清 CookieJar（§6.5）
}

interface AuthRepositoryContract {
    suspend fun login(username: String, password: String): LoginResult
    suspend fun testConnection(): Boolean       // GET /api/health，验证 Base URL 是否可用
    fun logout()
    fun onUnauthorized()                        // 清登录态 + Cookie，emit 全局跳转事件
}

interface NoteRepositoryContract {
    suspend fun listNotes(page: Int, pageSize: Int = 20, status: String = ""): NotePage
    suspend fun createNote(input: NoteInput): NoteCreateResult
}

interface ImageRepositoryContract {
    /** 逐张压缩；解码失败/输出异常者跳过并通过 onItemFailed 回报，不阻断其余 */
    suspend fun compress(
        uris: List<android.net.Uri>,
        onItemFailed: (index: Int, reason: String) -> Unit
    ): List<CompressedImage>

    /**
     * 事务性上传：全部成功返回 url 列表；任一失败抛 ApiException 且不提交说说。
     * 已成功者的 serverUrl 会回填到入参对象，重试时跳过，避免重复产生孤儿文件。
     */
    suspend fun uploadAll(
        images: List<CompressedImage>,
        onProgress: (done: Int, total: Int) -> Unit
    ): List<String>
}
```

#### 3.4 网络层关键签名

```kotlin
class ApiClient(
    private val settings: SettingsRepository,
    cookieJar: PersistentCookieJar
) {
    val unauthorizedFlow: MutableSharedFlow<Unit>  // 401 时 emit，AppNavHost 订阅跳登录

    /** 每次请求动态读 settings.baseUrl()，不缓存 —— 换域名立即生效（§5.4） */
    fun currentBaseUrl(): String

    suspend fun get(path: String, query: Map<String, String> = emptyMap()): String
    suspend fun postJson(path: String, body: String): String
    suspend fun uploadImage(file: java.io.File): UploadResult  // multipart 字段 "file"，MIME image/jpeg
}
```

---

### 4. 程序调用流程（Mermaid 时序图）

#### 4.1 发布说说（拍照 → 压缩 → 逐张上传 → 提交）

```mermaid
sequenceDiagram
    autonumber
    actor U as 用户
    participant PS as PublishScreen
    participant PVM as PublishViewModel
    participant IP as ImagePicker
    participant IC as ImageCompressor
    participant IR as ImageRepository
    participant AC as ApiClient
    participant S as 服务端

    U->>PS: 点「拍照」或「相册选图」
    alt 拍照
        PS->>IP: takePicture()
        IP->>S: (无网络) 系统相机写 FileProvider 授权临时文件
        IP-->>PVM: 返回临时 Uri
    else 相册多选（≤9）
        PS->>IP: pickImages(remaining = 9 - 已选数)
        IP-->>PVM: 返回 Uri 列表
    end
    PVM->>IR: compress(uris, onItemFailed)
    loop 每张图
        IR->>IC: compress(uri)
        Note over IC: inJustDecodeBounds 测尺寸→算 inSampleSize→<br/>读 EXIF 旋转矩阵→画白底→Bitmap.compress(JPEG,0.75)<br/>超 500KB 则降质量/降分辨率迭代（§6.3）
        alt 压缩成功
            IC-->>IR: CompressedImage(file=.jpg, bytes<5MB)
        else 解码失败/仍≥5MB
            IC-->>IR: 抛 CompressFailed
            IR->>PVM: onItemFailed(index, "图片处理失败，已跳过该图")
        end
    end
    IR-->>PVM: List~CompressedImage~
    PVM-->>PS: 更新图片网格与提示

    U->>PS: 点「发布」/「存草稿」
    PS->>PVM: publish(status)
    PVM->>PVM: 校验 content 与 images 至少其一非空
    PVM->>IR: uploadAll(images, onProgress)
    loop 每张压缩图
        IR->>AC: uploadImage(file)
        AC->>S: POST /api/admin/upload/image (multipart: file, image/jpeg)
        S-->>AC: 201 {code:0, data:{url,filename,bytes}}
        AC-->>IR: UploadResult → 回填 image.serverUrl
        IR->>PVM: onProgress(done, total) 显示 x/n
    end
    alt 全部上传成功
        IR-->>PVM: urls
        PVM->>AC: postJson("/notes", {content, images:urls.joinToString(","), label, publishedAt:"", status})
        AC->>S: POST /api/admin/notes
        S-->>AC: 201 {code:0, data:{id,status}}
        AC-->>PVM: NoteCreateResult
        PVM->>PS: 清空输入 + 返回列表页刷新
    else 任一上传失败
        IR-->>PVM: 抛 ApiException（不调用 createNote）
        PVM->>PS: 提示具体第几张失败，保留正文/标签/已选图；重试只传未成功者
    end
    Note over AC,S: 任意一步返回 401 → AC 清 Cookie+登录态，<br/>unauthorizedFlow.emit() → AppNavHost 跳登录页，登录后回本页恢复草稿
```

#### 4.2 启动 → 鉴权 → 列表（含 401 跳转）

```mermaid
sequenceDiagram
    autonumber
    actor U as 用户
    participant MA as MainActivity
    participant NH as AppNavHost
    participant SR as SettingsRepository
    participant AR as AuthRepository
    participant AC as ApiClient
    participant CJ as PersistentCookieJar
    participant HVM as HomeViewModel
    participant NR as NoteRepository
    participant S as 服务端

    U->>MA: 打开 App
    MA->>MA: AtBlogApp 初始化 ServiceLocator（建 OkHttp + CookieJar）
    MA->>NH: setContent { AppNavHost() }
    NH->>SR: baseUrl()
    alt 未配置 Base URL
        SR-->>NH: ""
        NH->>NH: 导航设置页
        U->>NH: 填写 Base URL 并「保存并测试连接」
        NH->>SR: saveBaseUrl(raw)
        Note over SR: normalize(raw)→与旧值不同则<br/>清 Cookie+登录态+列表状态（§5.4）
        NH->>AR: testConnection()
        AR->>AC: get("/health")
        AC->>S: GET {Base}/api/health
        S-->>AC: 200 {code:0,...}
        AC-->>NH: 连接成功
    end
    NH->>SR: isLoggedIn()
    alt 未登录
        SR-->>NH: false
        NH->>NH: 导航登录页
        U->>NH: 输入账号密码
        NH->>AR: login(username, password)
        AR->>AC: postJson("/login", {username,password})
        AC->>S: POST {Base}/api/login
        S-->>AC: 200 + Set-Cookie: atblog_token (7天, path=/, HttpOnly)
        AC->>CJ: saveFromResponse(...) 持久化 Cookie
        S-->>AC: {code:0, data:{user:{id,username}}, message:"ok"}
        AC-->>AR: LoginResult
        AR->>SR: saveLogin(user)
        AR-->>NH: 成功 → 导航列表页
    else 已登录（Cookie 未过期）
        SR-->>NH: true
        NH->>NH: 直接进入列表页
    end
    NH->>HVM: 进入列表页触发 loadFirstPage()
    HVM->>NR: listNotes(page=1, status=当前过滤)
    NR->>AC: get("/admin/notes", {page,pageSize,status})
    AC->>CJ: loadForRequest(url) 自动带 Cookie
    AC->>S: GET {Base}/api/admin/notes
    S-->>AC: 200 {code:0, data:{list,total,page,pageSize,pages}}
    AC-->>NR: NotePage
    NR-->>HVM: 渲染（contentHtml→Html.fromHtml；publishedAt→北京时间）
    HVM-->>NH: StateFlow<ListState>
    Note over HVM,S: 上拉 → page+1 追加；下拉 → 回到 page=1 覆盖
    Note over AC,S: 任意 admin 请求返回 401：<br/>AC 清 Cookie → AR.onUnauthorized() 清登录态<br/>→ unauthorizedFlow.emit() → NH 跳登录页<br/>→ 登录后回到被打断的原操作
```

---

### 5. 技术风险与对策（重点）

#### 5.1 明文 HTTP（内网测试）与「不降级 HTTPS」

- **Android 9+ 默认禁止明文**，而用户会用 `http://192.168.x.x:3000` 做内网测试。
- **约束现实**：Android `network_security_config` 的 `<domain>` **不支持 IP 网段通配**（只能精确域名/IP），无法只放行整个 `192.168.0.0/16`。因此只能在 base-config 层放开 cleartext。
- **明确方案（三层）**：
  1. `AndroidManifest.xml` 设 `android:usesCleartextTraffic="true"`，并指向 `res/xml/network_security_config.xml`；后者 base-config 设 `<base-config cleartextTrafficPermitted="true">`。
  2. **「不降级」的真正保证在代码层，不在网络配置层**：`cleartextTrafficPermitted=true` 只是「允许 http 请求」，绝不会把 `https://` 降级成 http。因此：
     - `BaseUrl.normalize()` **原样保留用户输入的 scheme**，绝不自动补 `http://`、绝不做「https 失败自动退回 http」的逻辑；
     - `ApiClient` **不安装信任所有证书的 TrustManager**，https 请求始终走系统默认 TLS 校验；
     - 设置页对 `http://` 的 Base URL 显示提示文案「明文传输仅建议内网测试使用」，引导生产用 https。
  3. 如日后要收紧，可在 network_security_config 增加 `<domain-config cleartextTrafficPermitted="false">` 针对已知生产域名强制禁止明文，base-config 仍为 true 以兼容任意内网 IP。

#### 5.2 真 JPEG + EXIF 方向 + 内存

- 输出必须是真 JPEG（`Bitmap.compress(Bitmap.CompressFormat.JPEG, ...)` 产生 `FF D8 FF` 魔数），文件名 `.jpg`，MIME `image/jpeg`——**严禁把 PNG 改后缀冒充**，否则服务端 `detectImageExt` + 扩展名一致性校验（`server/upload.js`）会拒绝。
- PNG/GIF/WebP 等带 alpha 的源图：JPEG 无 alpha 通道，直接压缩会把透明区域变黑。**对策**：先建 `ARGB_8888` 的 Canvas，`drawColor(Color.WHITE)` 铺底，再 `drawBitmap`，然后压缩。
- EXIF 方向：竖拍照片的像素本身可能是「横躺」的，靠 EXIF `Orientation` 标签告诉查看者旋转。压缩会丢弃 EXIF，若不处理就会横过来。**对策**：`ExifInterface#getAttributeInt(TAG_ORIENTATION)` 读取方向（minSdk 24 可用系统实现；若遇厂商差异再回退 `androidx.exifinterface:exifinterface`，体积极小），构造 `Matrix` 做 90/180/270 度旋转与镜像，把方向**烘焙进像素**后再压缩；输出文件不再写方向标签，避免二次旋转。
- OOM：**先 `BitmapFactory.Options(inJustDecodeBounds=true)` 只解码尺寸**，按长边 1920 算 `inSampleSize`（2 的幂），再正式解码，避免一次性解码 4000px+ 原图。

#### 5.3 上传事务性

- 严格顺序：**压缩 → 全部图片上传成功 → 才提交说说**。任一上传失败绝不调用 `/notes`，杜绝「说说已建但图片缺失」。
- 重试优化：已成功上传的图片把 `data.url` 回填到 `CompressedImage.serverUrl`，重试时跳过，避免重复上传产生服务端孤儿文件（服务端没有清理接口，只能从源头减少）。
- 进度：用 `onProgress(done,total)` 显示 `x/n`（REQ-11）。

#### 5.4 换域名后的失效

- `SettingsRepository.saveBaseUrl(raw)`：与旧值不同时，除更新 Base URL 外，**同时清 CookieJar、清登录态、清列表状态**——旧域名 Cookie 虽因 host 不匹配不会发到新域名（§6.5），但本地不能残留。
- `ApiClient` **不缓存 baseUrl**，每次请求从 `SettingsRepository` 现读，因此 OkHttpClient 无需重建，改一处即全局生效（REQ-01⑦）。
- 列表页在返回时下拉刷新即可用新地址重新拉取。

#### 5.5 图片 URL 的相对路径拼接（易踩坑）

- 后端上传返回的 `data.url` 是**站点根相对路径**（实测形如 `/uploads/images/xxx.jpg`，见 `server/upload.js`），而 `toDto().images` 原样带回该值。
- 提交说说时：直接把这些相对路径 `joinToString(",")` 提交，满足 `normalizeImages` 的「以 `/uploads/` 或 `http(s)://` 开头」校验。
- **展示缩略图时**必须转成可加载的绝对 URL，规则见 §6.1 的 `resolveImageUrl()`：外链原样用；`/` 开头则 `Base URL + 该路径`。这样带 prefix（如 `https://example.com/blog`）时也能得到 `https://example.com/blog/uploads/...`，与 API 拼接口径一致。

---

### 6. 共享知识 / 跨文件约定（工程师必须遵守）

#### 6.1 Base URL 规范化规则（`util/BaseUrl.kt`）

```
normalize(raw):
  1. s = raw.trim()
  2. 必须匹配 ^https?:// （只允许 http/https，其它 scheme → InvalidBaseUrl）
  3. 取 authority（scheme:// 之后到第一个 / 之前），host 部分（去掉 :port）非空，否则 InvalidBaseUrl
  4. 去掉 s 末尾所有 '/'（防重复拼接）
  5. 返回 s（形如 scheme://host[:port][/prefix]）

apiUrl(base, endpoint):
  endpoint 不带前导 '/'；返回 base + "/api/" + endpoint
  例：base=https://example.com/blog, endpoint=admin/notes → https://example.com/blog/api/admin/notes

resolveImageUrl(base, url):
  url 以 http:// 或 https:// 开头 → 原样
  url 以 '/' 开头 → base + url            // base 已无末尾 /
  其它 → base + "/" + url
```

- 非法输入：**不发起任何请求**，UI 显示 `error_invalid_base_url`（§6.4）。
- App 内**不硬编码任何域名**；默认值由设置页引导用户输入。

#### 6.2 时间格式化口径（`util/TimeFormatter.kt`）

与后端 `assets/js/timezone.js` **严格同构**（固定 +8 算术，不用设备时区、不用 `SimpleDateFormat` 的默认时区）：

```
beijing(iso):
  1. 解析 ISO 到毫秒 ms：兼容 "yyyy-MM-dd'T'HH:mm:ss'Z'" 与 ".SSS'Z'"，TimeZone 固定 UTC
     （无 Z 后缀也按 UTC 解释，与后端 parseMs 一致）
  2. shifted = ms + 8 * 3600 * 1000
  3. 用 TimeZone=UTC 的 SimpleDateFormat("yyyy-MM-dd HH:mm") 格式化 shifted
     —— 关键：因为已手动 +8，格式化必须用 UTC 时区，否则在东八区设备上会再加一次 8 小时
  4. 解析失败 → 返回 ""，UI 隐藏或占位，绝不崩溃
```

- 展示口径：`yyyy-MM-dd HH:mm`，固定北京时间（REQ-03④）。`Note.year` 直接用服务端算好的北京时间年份，端上不重算。

#### 6.3 压缩算法参数与迭代策略（`util/ImageCompressor.kt`）

```
常量：MAX_EDGE=1920, QUALITY_START=0.75, TARGET_BYTES=500*1024,
      QUALITY_MIN=0.6, MIN_EDGE=720, HARD_LIMIT=5*1024*1024, MAX_IMAGES=9

compress(uri):
  1. inJustDecodeBounds=true 取原宽高 w,h
  2. inSampleSize = 最大 2 的幂，使 max(w,h)/inSampleSize <= MAX_EDGE
  3. 正式解码（inSampleSize, ARGB_8888）
  4. 读 EXIF orientation → Matrix 旋转/镜像 → 绘制到新 Bitmap（方向烘焙进像素）
     同时白底铺底处理 alpha
  5. 阶段一（固定长边1920，降质量）：quality ∈ {0.75, 0.70, 0.65, 0.60}
       每档 compress 到 ByteArrayOutputStream，取 size；<=TARGET_BYTES 即返回
  6. 阶段二（固定 quality=0.60，降分辨率）：长边 ∈ {1440, 1080, 720}
       等比缩小后重压缩；<=TARGET_BYTES 即返回
  7. 到下限（720/0.60）仍 >TARGET_BYTES → 以该结果为准（通常远小于 500KB）
  8. 若最终 >= HARD_LIMIT(5MB) → 抛 CompressFailed，跳过该图（REQ-07⑦）
  9. 写入缓存目录临时文件，文件名 {uuid}.jpg，MIME image/jpeg，用完由调用方清理（REQ-05⑤）
```

- **为什么这样迭代**：先降质量对画质损伤小、收益快；到下限再降分辨率兜底；全程在内存流中判大小，避免反复写盘。
- 硬约束：任何情况下输出 `< 5MB`（服务端 `UPLOAD_MAX_MB=5`），500KB 只是目标，预留充足余量。

#### 6.4 错误分类与中文提示文案（`network/ApiException.kt` + `res/values/strings.xml`）

| 场景 | 分类 | 中文提示（不暴露堆栈/原始异常） |
| - | - | - |
| 无网络 | `Network` | 网络连接失败，请检查网络后重试 |
| 连接/读超时 | `Timeout` | 连接超时，请稍后重试 |
| HTTP 5xx | `Server` | 服务暂时不可用，请稍后重试 |
| HTTP 401 | `Unauthorized` | 登录已过期，请重新登录（并自动跳登录） |
| 业务错误 `code!=0` | `Business` | 优先用响应 `message`（服务端已是中文可读）；为空则「操作失败，请稍后重试」 |
| Base URL 非法 | `InvalidBaseUrl` | 请输入完整的服务器地址（如 https://blog.example.com） |
| 压缩失败 | `CompressFailed` | 图片处理失败，已跳过该图 |
| 上传超限 | `UploadTooLarge` | 图片过大，请删除或重新压缩 |
| 账号密码错误 | `Business` | 用服务端 message（如「用户名或密码错误」） |
| 相机/相册权限被拒 | UI 层直接提示 | 需要相机/相册权限，请在系统设置中开启 |

- 统一响应解析（`ApiResponseParser`）：HTTP 2xx 且 `code==0` 取 `data`；`code!=0` 抛 `Business(message)`；401 抛 `Unauthorized`；非 2xx 按状态码映射。**所有异常文本都来自上表常亮，不拼接异常堆栈**。

#### 6.5 Cookie 持久化格式（`network/CookieStorage.kt`）

- OkHttp `CookieJar` 仅两方法：`saveFromResponse(url, cookies)` / `loadForRequest(url)`；自己实现，不引额外库。
- 存储：SharedPreferences 文件名 `auth_prefs`，key `cookiejar_json`，值为 JSON 数组（`org.json.JSONArray`），每个元素字段：

| 字段 | 来源 | 说明 |
| - | - | - |
| `name` / `value` | `Cookie.name/value` | token 值原样保存（HttpOnly 只限制浏览器 JS，OkHttp 可正常读写） |
| `domain` | `Cookie.domain` | 服务端不绑 domain，实测为请求 host，`hostOnly=true` |
| `path` | `Cookie.path` | 实测 `/` |
| `expiresAt` | `Cookie.expiresAt` | 毫秒时间戳；session cookie 为 `Long.MAX_VALUE` |
| `secure` / `httpOnly` | 同名属性 | 原样保存 |

- `loadForRequest(url)`：过滤 `expiresAt > now` 且 `url.host == cookie.domain`（或满足 OkHttp `Cookie.matches(url)`）；**按 host 匹配意味着换域名后旧 Cookie 自然不会发到新域名**——这正是 team-lead 拍板的失效机制。
- `maxAge=7天`、`sameSite=lax`、`path=/` 均由 OkHttp 解析后原样持久化；`sameSite` 对原生客户端请求无额外影响，无需特殊处理。
- **严禁试图从响应体解析 token**——后端响应体不含 token（Q1）。
- 登出 / 401 / 换域名 → `cookieStorage.clear()`。

#### 6.6 其它跨文件约定

- **Coil 复用 OkHttp**：`ImageLoader` 用 `Coil(imageLoader = ImageLoader.Builder(context).okHttpClient(serviceLocator.okHttpClient).build())` 注入同一个 client，避免重复连接池与重复 cleartext 配置。
- **contentHtml 展示**：用 `AndroidView` 承载 `TextView`，`text = Html.fromHtml(note.contentHtml, Html.FROM_HTML_MODE_COMPACT)`（Compose `Text` 不直接消费 `Spanned`）；列表摘要用 `content` 纯文本截断（去掉常见 Markdown 符号），避免逐条解析 HTML。
- **网络超时**：OkHttp `connectTimeout/readTimeout/writeTimeout` 统一 15s，超时映射 `Timeout`。
- **命名**：包名 `com.ztgd.atblognotes`；一切中文提示集中在 `strings.xml`，不在代码里散落硬编码中文。
- **单 Activity**：`MainActivity` 只做宿主，`AndroidManifest` 中 `exported=true`（入口），`AppNavHost` 管四屏。

---

### 7. 待明确事项

**无。** Q1~Q6 已由 team-lead 全部拍板；后端接口口径（路径、字段、状态码、Cookie 名、5MB 上限、UTC 输出、北京时间展示、`/uploads/` 相对路径、魔数校验）已通过阅读服务端源码逐项核实，无遗留阻塞项。

---

## Part B · 任务分解

### 8. 运行时依赖清单（汇总，供 `app/build.gradle.kts` 落地）

```
- Kotlin + kotlinx-coroutines-android       : 协程异步编排（Compose/lifecycle 已传递，显式锁版本）
- androidx.activity:activity-compose        : Compose 宿主 + ActivityResultContracts（拍照/选图）
- androidx.compose (BOM: ui / ui-tooling-preview / material3) : UI 形态（已确认）
- androidx.navigation:navigation-compose    : 单 Activity 四屏导航 + 401 全局跳转
- androidx.lifecycle:viewmodel-compose / runtime-ktx : ViewModel 与 StateFlow 生命周期安全
- androidx.core:core-ktx                    : FileProvider + Context 扩展
- com.squareup.okhttp3:okhttp               : 网络层 / multipart / CookieJar / Interceptor
- io.coil-kt:coil-compose                   : Compose 图片加载（复用同一 OkHttp client）
```

禁止项见 §1.3（Retrofit / Gson / Moshi / Markdown 库 / Glide / WorkManager / Room / DI 框架 / 广告分析 SDK）。

### 9. 有序任务列表（按依赖顺序，共 5 个任务）

> 分组原则：按 layer 分组，每个任务≥3 个相关文件；T01 为项目基础设施（配置 + 入口 + 依赖声明 + 权限/网络配置），一次性建齐。

#### T01 · 项目基础设施（P0，依赖：无）

- **涉及文件**：`settings.gradle.kts`、`build.gradle.kts`、`gradle.properties`、`gradle/wrapper/gradle-wrapper.properties`、`app/build.gradle.kts`、`app/proguard-rules.pro`、`app/src/main/AndroidManifest.xml`、`res/xml/network_security_config.xml`、`res/xml/file_paths.xml`、`res/values/strings.xml`、`res/values/themes.xml`、`AtBlogApp.kt`、`MainActivity.kt`、`ui/theme/{Color,Theme,Type}.kt`
- **要点**：按 §1.3 依赖白名单配置 Gradle；Manifest 配 `usesCleartextTraffic` + network_security_config + FileProvider + 相机权限 + 单 Activity；strings.xml 落 §6.4 全部中文文案；`AtBlogApp` 初始化 ServiceLocator（此时可先留空壳）。
- **验收点**：`./gradlew assembleDebug` 通过、App 能启动显示 Material 3 空壳；网络配置允许内网 http；FileProvider 路径配置可被相机引用。

#### T02 · 网络与数据层（P0，依赖：T01）

- **涉及文件**：`network/{ApiClient,PersistentCookieJar,CookieStorage,ApiException,ApiResponseParser}.kt`、`domain/model/{Note,User,NoteInput,UploadResult}.kt`、`domain/repository/{SettingsRepository,AuthRepository,NoteRepository}.kt`、`util/{BaseUrl,TimeFormatter}.kt`、`di/ServiceLocator.kt`
- **要点**：按 §3 实现 data class 与 Repository 签名；`BaseUrl.normalize` / `resolveImageUrl`（§6.1）、`TimeFormatter.beijing`（§6.2）、`ApiResponseParser`（§6.4）、`CookieStorage` JSON 序列化（§6.5）、`ApiClient` 动态 baseUrl + 401 拦截 + 15s 超时（§6.6）。
- **验收点**：可用 OkHttp 手动打 `/api/health`、`/api/login`、`/api/admin/notes` 并正确解析；登录 Cookie 持久化到 SP、重启仍在；401 能 emit 事件；换域名后 Cookie/登录态被清。

#### T03 · 图片链路：压缩与上传编排（P0，依赖：T01、T02）

- **涉及文件**：`util/ImageCompressor.kt`、`util/ImagePicker.kt`、`domain/repository/ImageRepository.kt`
- **要点**：按 §6.3 实现压缩（inSampleSize + EXIF + 白底 + 两阶段迭代 + 真 JPEG）；`ImagePicker` 用 `TakePicture`+FileProvider 与 `PickMultipleVisualMedia(9)`（选图张数上限 9）；`ImageRepository.uploadAll` 实现事务性与断点重试（§5.3）。
- **验收点**：竖拍照片压缩后方向正确、输出 `.jpg` 真 JPEG 且魔数通过服务端校验、单张 <500KB（目标）且必 <5MB；9 张上限生效；一张上传失败不提交说说、重试不重复上传已成功者。

#### T04 · UI：登录 / 列表 / 设置 + 导航（P0，依赖：T01、T02）

- **涉及文件**：`ui/navigation/AppNavHost.kt`、`ui/login/{LoginScreen,LoginViewModel}.kt`、`ui/home/{HomeScreen,HomeViewModel,NoteCard}.kt`、`ui/settings/{SettingsScreen,SettingsViewModel}.kt`
- **要点**：四屏中的三屏 + 导航；列表用 `LazyColumn` + 下拉刷新/上拉分页（page/pageSize/status）；`contentHtml` 经 `AndroidView`+`Html.fromHtml` 展示；时间走 `TimeFormatter.beijing`；草稿标识、空/加载/失败重试/无更多状态齐备；设置页「保存并测试连接」调用 `testConnection`；`AppNavHost` 订阅 `unauthorizedFlow` 做 401 跳登录并携带被打断操作。
- **验收点**：未配置→设置页→登录页→列表页流程通畅；列表北京时间正确；草稿可过滤；401 自动跳登录且登录后回到原操作；换域名保存后列表用新地址刷新。

#### T05 · UI：发布页 + 全局集成联调（P0，依赖：T02、T03、T04）

- **涉及文件**：`ui/publish/{PublishScreen,PublishViewModel}.kt` + （集成接线）`ui/navigation/AppNavHost.kt`、`MainActivity.kt`
- **要点**：发布页正文/标签输入、拍照/选图入口、图片网格（预览/删除/≤9）、`x/n` 上传进度、发布与存草稿双动作、`publishedAt` 传空串；失败保留输入与已选图；接通 §4.1 全流程；临时文件清理。
- **验收点**：拍照/选图→压缩→逐张上传→提交全链路跑通；失败保留输入；压缩失败跳过该图；401 打断后登录后恢复发布草稿；发布成功返回列表并刷新。

### 10. 任务依赖图

```mermaid
graph LR
    T01["T01 项目基础设施<br/>配置/入口/Manifest/主题"] --> T02["T02 网络与数据层<br/>ApiClient/Cookie/Repository/BaseUrl/时间"]
    T01 --> T03["T03 图片链路<br/>压缩/选图/上传编排"]
    T02 --> T03
    T01 --> T04["T04 UI 登录/列表/设置<br/>+ 导航 + 401 跳转"]
    T02 --> T04
    T02 --> T05["T05 UI 发布页<br/>+ 全局集成联调"]
    T03 --> T05
    T04 --> T05
```

> 依赖说明：T03 与 T04 在 T01/T02 完成后可并行推进；T05 负责收口联调。全程无超过 5 个任务，符合硬上限。
