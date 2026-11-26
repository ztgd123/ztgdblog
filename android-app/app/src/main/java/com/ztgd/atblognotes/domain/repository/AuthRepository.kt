package com.ztgd.atblognotes.domain.repository

import com.ztgd.atblognotes.domain.model.LoginResult
import com.ztgd.atblognotes.domain.model.User
import com.ztgd.atblognotes.network.ApiClient
import com.ztgd.atblognotes.network.ApiResponseParser
import org.json.JSONObject

/**
 * 鉴权：登录 / 登出 / 测试连接 / 401 失效处理。
 * token 只在 Set-Cookie 中，由 ApiClient 的 CookieJar 自动保存与携带，这里不碰 token 明文。
 */
class AuthRepository(
    private val api: ApiClient,
    private val settings: SettingsRepository
) {

    /** POST /api/login，成功判定 code==0，data.user 落本地。 */
    suspend fun login(username: String, password: String): LoginResult {
        val body = JSONObject()
            .put("username", username)
            .put("password", password)
            .toString()
        // isLogin=true：登录接口的 401 是凭据错误（服务端中文 message），
        // 不是会话过期，ApiClient 据此避免误清登录态/误跳登录页（QA Bug1）。
        val root = ApiResponseParser.parse(api.postJson("/login", body, isLogin = true))
        val data = ApiResponseParser.dataOf(root)
        val userJson = data.optJSONObject("user") ?: JSONObject()
        val user = User(userJson.optLong("id"), userJson.optString("username"))
        settings.saveLogin(user)
        return LoginResult(user)
    }

    /** GET /api/health；能连通即 true，任何 ApiException 都视为连接失败。 */
    suspend fun testConnection(): Boolean = try {
        api.get("/health")
        true
    } catch (e: Exception) {
        false
    }

    fun logout() {
        settings.clearLogin()
    }

    /**
     * 401 统一失效入口：清登录态 + Cookie。
     * 全局跳转事件由 ApiClient 在拦截到 401 时 emit，AppNavHost 订阅。
     */
    fun onUnauthorized() {
        settings.clearLogin()
    }
}
