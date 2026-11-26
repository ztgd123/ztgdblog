package com.ztgd.atblognotes.network

import com.ztgd.atblognotes.domain.model.UploadResult
import com.ztgd.atblognotes.domain.repository.SettingsRepository
import com.ztgd.atblognotes.util.BaseUrl
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.asRequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.SocketTimeoutException
import java.util.concurrent.TimeUnit

/**
 * OkHttp 封装：每次请求动态读取 Base URL（不缓存），安装持久化 CookieJar，
 * 统一错误分类与 401 全局事件。
 */
class ApiClient(
    private val settings: SettingsRepository,
    cookieJar: PersistentCookieJar
) {

    /** 401 时 emit，AppNavHost 订阅后跳转登录页。 */
    val unauthorizedFlow = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

    val okHttpClient: OkHttpClient = OkHttpClient.Builder()
        .cookieJar(cookieJar)
        .connectTimeout(TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .readTimeout(TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .writeTimeout(TIMEOUT_SECONDS, TimeUnit.SECONDS)
        // 关键：不安装信任所有证书的 TrustManager，https 始终走系统默认 TLS 校验。
        .build()

    /** 每次现读，换域名立即全局生效（§5.4）。 */
    fun currentBaseUrl(): String = settings.baseUrl()

    suspend fun get(path: String, query: Map<String, String> = emptyMap()): String =
        withContext(Dispatchers.IO) {
            val base = requireBase()
            val url = HttpUrl.parse(BaseUrl.apiUrl(base, path))
                ?: throw ApiException.InvalidBaseUrl()
            val built = url.newBuilder().apply {
                query.forEach { (key, value) -> addQueryParameter(key, value) }
            }.build()
            execute(Request.Builder().url(built).get().build())
        }

    /**
     * POST JSON。isLogin 仅用于 /api/login：登录接口的 401 表示凭据错误而非会话过期，
     * 必须在 execute 中区别处理（见 execute 的 401 分支）。其余接口保持默认 false。
     */
    suspend fun postJson(path: String, body: String, isLogin: Boolean = false): String =
        withContext(Dispatchers.IO) {
            val url = BaseUrl.apiUrl(requireBase(), path)
            val requestBody = body.toRequestBody("application/json; charset=utf-8".toMediaType())
            execute(Request.Builder().url(url).post(requestBody).build(), isLogin)
        }

    /** multipart 字段名 file，MIME 固定 image/jpeg（与压缩输出、服务端魔数校验一致）。 */
    suspend fun uploadImage(file: File): UploadResult = withContext(Dispatchers.IO) {
        val url = BaseUrl.apiUrl(requireBase(), "admin/upload/image")
        val filePart = file.asRequestBody("image/jpeg".toMediaType())
        val multipart = MultipartBody.Builder()
            .setType(MultipartBody.FORM)
            .addFormDataPart("file", file.name, filePart)
            .build()
        val root = ApiResponseParser.parse(execute(Request.Builder().url(url).post(multipart).build()))
        val data = ApiResponseParser.dataOf(root)
        UploadResult(
            url = data.optString("url"),
            filename = data.optString("filename"),
            bytes = data.optLong("bytes")
        )
    }

    private fun requireBase(): String {
        val base = settings.baseUrl()
        if (base.isBlank()) throw ApiException.InvalidBaseUrl()
        return base
    }

    private suspend fun execute(request: Request, isLogin: Boolean = false): String {
        val response = try {
            okHttpClient.newCall(request).execute()
        } catch (e: SocketTimeoutException) {
            throw ApiException.Timeout()
        } catch (e: IOException) {
            throw ApiException.Network()
        } catch (e: Exception) {
            throw ApiException.Network()
        }

        response.use { resp ->
            val body = resp.body?.string().orEmpty()
            when {
                resp.code == HTTP_UNAUTHORIZED -> {
                    if (isLogin) {
                        // 登录接口的 401 是「账号或密码不正确」（后端 auth.js 用 errors.unauthorized），
                        // 不是会话过期。这里读服务端 message 抛 Business，绝不清登录态/不 emit，
                        // 否则输错密码会误显示「登录已过期」甚至触发无意义跳转（QA Bug1）。
                        val message = readServerMessage(body)
                        throw ApiException.Business(message)
                    }
                    // 业务接口 401：清登录态与 Cookie，并 emit 事件；登录后由 AppNavHost 回到被打断的页面。
                    settings.clearLogin()
                    unauthorizedFlow.emit(Unit)
                    throw ApiException.Unauthorized()
                }
                resp.code in 500..599 -> throw ApiException.Server(resp.code)
                !resp.isSuccessful -> {
                    // 其它非 2xx：优先用服务端中文 message（失败响应 body 不再是统一 {code:0,...}）。
                    throw ApiException.Business(readServerMessage(body))
                }
                else -> {
                    // HTTP 2xx：业务码 code!=0 由各 Repository 调 ApiResponseParser.parse 抛出。
                    return body
                }
            }
        }
    }

    /** 从失败响应体中提取服务端中文 message；解析失败返回空串交由 Business 回退默认文案。 */
    private fun readServerMessage(body: String): String =
        runCatching { JSONObject(body).optString("message", "") }.getOrDefault("")

    private companion object {
        const val TIMEOUT_SECONDS = 15L
        const val HTTP_UNAUTHORIZED = 401
    }
}
