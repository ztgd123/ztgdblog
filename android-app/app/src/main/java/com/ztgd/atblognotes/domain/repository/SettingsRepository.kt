package com.ztgd.atblognotes.domain.repository

import android.content.Context
import com.ztgd.atblognotes.domain.model.User
import com.ztgd.atblognotes.network.PersistentCookieJar
import com.ztgd.atblognotes.util.BaseUrl
import okhttp3.HttpUrl
import org.json.JSONObject

/**
 * Base URL / 登录态的本地持久化（§6.1、§5.4）。
 * 换域名时除更新地址外，必须同时清 CookieJar 与登录态：
 * 虽然旧 Cookie 因 host 不匹配不会发到新域名，但本地不能残留旧域名的凭据。
 */
class SettingsRepository(
    context: Context,
    private val cookieJar: PersistentCookieJar
) {

    private val settingsPrefs = context.applicationContext.getSharedPreferences(
        SETTINGS_PREFS, Context.MODE_PRIVATE
    )
    private val authPrefs = context.applicationContext.getSharedPreferences(
        AUTH_PREFS, Context.MODE_PRIVATE
    )

    /** 已规范化的 Base URL；未配置返回空串。 */
    fun baseUrl(): String = settingsPrefs.getString(KEY_BASE_URL, "") ?: ""

    /**
     * 保存并规范化 Base URL；非法输入抛 InvalidBaseUrl，UI 显示错误且不发请求。
     * 与旧值不同时触发换域名失效。
     */
    fun saveBaseUrl(raw: String) {
        val normalized = BaseUrl.normalize(raw)
        val previous = baseUrl()
        settingsPrefs.edit().putString(KEY_BASE_URL, normalized).apply()
        if (normalized != previous) {
            cookieJar.clearAll()
            clearLogin()
        }
    }

    /** 登录态标记为真，且 CookieJar 中仍有未过期 Cookie 才视为已登录。 */
    fun isLoggedIn(): Boolean {
        if (!authPrefs.getBoolean(KEY_LOGGED_IN, false)) return false
        val base = baseUrl()
        if (base.isBlank()) return false
        val probeUrl = HttpUrl.parse(base + "/") ?: return false
        return cookieJar.loadForRequest(probeUrl).isNotEmpty()
    }

    fun currentUser(): User? {
        val raw = authPrefs.getString(KEY_USER, null) ?: return null
        return try {
            val json = JSONObject(raw)
            User(json.optLong("id"), json.optString("username"))
        } catch (e: Exception) {
            null
        }
    }

    fun saveLogin(user: User) {
        val json = JSONObject().put("id", user.id).put("username", user.username)
        authPrefs.edit()
            .putBoolean(KEY_LOGGED_IN, true)
            .putString(KEY_USER, json.toString())
            .apply()
    }

    /** 同时清登录态标记与 CookieJar。 */
    fun clearLogin() {
        authPrefs.edit()
            .putBoolean(KEY_LOGGED_IN, false)
            .remove(KEY_USER)
            .apply()
        cookieJar.clearAll()
    }

    private companion object {
        const val SETTINGS_PREFS = "settings_prefs"
        const val AUTH_PREFS = "auth_prefs"
        const val KEY_BASE_URL = "base_url"
        const val KEY_LOGGED_IN = "logged_in"
        const val KEY_USER = "user"
    }
}
