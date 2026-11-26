package com.ztgd.atblognotes.network

import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl

/**
 * 自实现 OkHttp CookieJar（只有两个方法），不引额外库。
 * 按 host 匹配 Cookie.matches(url)：换域名后旧 Cookie 自然不会发到新域名，
 * 这正是 team-lead 拍板的「换域名登录态失效」底层机制。
 */
class PersistentCookieJar(private val storage: CookieStorage) : CookieJar {

    /** 同一 (name,domain,path) 视为同一 Cookie，新值覆盖旧值；过期者不落盘。 */
    @Synchronized
    override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
        val current = storage.load().toMutableList()
        val now = System.currentTimeMillis()
        cookies.forEach { incoming ->
            current.removeAll { old ->
                old.name == incoming.name && old.domain == incoming.domain && old.path == incoming.path
            }
            if (incoming.expiresAt > now) {
                current += incoming
            }
        }
        storage.save(current)
    }

    /** 只返回未过期且匹配当前 URL 的 Cookie；顺手把已过期的从存储中剔除。 */
    @Synchronized
    override fun loadForRequest(url: HttpUrl): List<Cookie> {
        val now = System.currentTimeMillis()
        val all = storage.load()
        val valid = all.filter { it.expiresAt > now && it.matches(url) }
        if (valid.size != all.size) {
            storage.save(valid)
        }
        return valid
    }

    /** 登出 / 401 / 换域名时主动清空。 */
    @Synchronized
    fun clearAll() {
        storage.clear()
    }
}
