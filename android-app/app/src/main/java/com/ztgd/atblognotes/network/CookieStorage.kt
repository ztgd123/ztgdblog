package com.ztgd.atblognotes.network

import android.content.Context
import okhttp3.Cookie
import org.json.JSONArray
import org.json.JSONObject

/**
 * Cookie 的 SharedPreferences + org.json 持久化（§6.5）。
 * 登录响应体不含 token，token 只在 Set-Cookie 里；HttpOnly 只限制浏览器 JS，
 * OkHttp 可正常读写，所以这里原样保存 Cookie.name/value，严禁试图从响应体解析 token。
 */
class CookieStorage(context: Context) {

    private val prefs = context.applicationContext.getSharedPreferences(
        PREFS_NAME, Context.MODE_PRIVATE
    )

    fun load(): List<Cookie> {
        val raw = prefs.getString(KEY_COOKIES, null) ?: return emptyList()
        return try {
            val array = JSONArray(raw)
            val result = mutableListOf<Cookie>()
            for (i in 0 until array.length()) {
                val item = array.getJSONObject(i)
                result += Cookie.Builder()
                    .name(item.getString("name"))
                    .value(item.getString("value"))
                    // 服务端不绑 domain，实测 domain 就是请求 host。
                    .domain(item.getString("domain"))
                    .path(if (item.has("path")) item.getString("path") else "/")
                    .expiresAt(if (item.has("expiresAt")) item.getLong("expiresAt") else Long.MAX_VALUE)
                    .apply { if (item.optBoolean("secure", false)) secure() }
                    .apply { if (item.optBoolean("httpOnly", false)) httpOnly() }
                    .build()
            }
            result
        } catch (e: Exception) {
            // 数据损坏时清空，避免每次请求都重复抛错；绝不让原始异常暴露给用户。
            clear()
            emptyList()
        }
    }

    fun save(cookies: List<Cookie>) {
        val array = JSONArray()
        cookies.forEach { cookie ->
            val item = JSONObject()
            item.put("name", cookie.name)
            item.put("value", cookie.value)
            item.put("domain", cookie.domain)
            item.put("path", cookie.path)
            item.put("expiresAt", cookie.expiresAt)
            item.put("secure", cookie.secure)
            item.put("httpOnly", cookie.httpOnly)
            array.put(item)
        }
        prefs.edit().putString(KEY_COOKIES, array.toString()).apply()
    }

    fun clear() {
        prefs.edit().remove(KEY_COOKIES).apply()
    }

    private companion object {
        const val PREFS_NAME = "auth_prefs"
        const val KEY_COOKIES = "cookiejar_json"
    }
}
