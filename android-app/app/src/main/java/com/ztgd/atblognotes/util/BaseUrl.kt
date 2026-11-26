package com.ztgd.atblognotes.util

import com.ztgd.atblognotes.network.ApiException

/**
 * Base URL 规范化与拼接口径（§6.1）。
 * 关键约束：原样保留用户输入的 scheme，绝不自动补 http://、绝不「https 失败退回 http」，
 * 因为 cleartext 允许只是为了方便内网测试，不能成为生产降级的后门。
 */
object BaseUrl {

    // host 支持域名与 IPv6（[...]），端口可选，路径前缀可选；不允许 query/fragment。
    private val URL_PATTERN = Regex(
        "^(https?)://(\\[[0-9A-Fa-f:.]+\\]|[^/:?#\\s]+)(?::\\d+)?(?:/[^\\s?#]*)?$",
        RegexOption.IGNORE_CASE
    )

    /**
     * 去掉首尾空白与末尾所有 '/'；非法输入直接抛 InvalidBaseUrl，调用方不得发起请求。
     * 例：' https://example.com/blog/ ' → 'https://example.com/blog'
     */
    fun normalize(raw: String): String {
        val s = raw.trim()
        val match = URL_PATTERN.matchEntire(s) ?: throw ApiException.InvalidBaseUrl()
        val host = match.groupValues[2]
        if (host.isBlank()) throw ApiException.InvalidBaseUrl()
        return s.trimEnd('/')
    }

    /** endpoint 不带前导 '/'；返回 base + "/api/" + endpoint，天然支持路径前缀。 */
    fun apiUrl(base: String, endpoint: String): String =
        base.trimEnd('/') + "/api/" + endpoint.trimStart('/')

    /**
     * 展示缩略图时把服务端返回的路径转成绝对 URL：
     * 外链原样用；'/' 开头拼 base（保留 prefix）；其它相对路径补一个 '/'.
     */
    fun resolveImageUrl(base: String, url: String): String = when {
        url.startsWith("http://", ignoreCase = true) -> url
        url.startsWith("https://", ignoreCase = true) -> url
        url.startsWith("/") -> base.trimEnd('/') + url
        else -> base.trimEnd('/') + "/" + url
    }
}
