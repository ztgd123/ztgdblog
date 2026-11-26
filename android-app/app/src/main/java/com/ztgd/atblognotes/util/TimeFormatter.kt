package com.ztgd.atblognotes.util

import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * 与后端 assets/js/timezone.js 严格同构的时间口径（§6.2）。
 * 关键反直觉点：先手动 +8 小时，再用 UTC 时区格式化；
 * 若用设备默认时区，在中国大陆设备会二次 +8，出国或改系统时区就会错。
 */
object TimeFormatter {

    private const val BEIJING_OFFSET_MS = 8L * 60L * 60L * 1000L

    private val ISO_PATTERNS = arrayOf(
        "yyyy-MM-dd'T'HH:mm:ss.SSSXXX", // 带毫秒带 Z 或 +08:00
        "yyyy-MM-dd'T'HH:mm:ssXXX",     // 带 Z 或 +08:00，无毫秒
        "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", // 兜底：部分实现 XXX 不认 Z
        "yyyy-MM-dd'T'HH:mm:ss'Z'",
        "yyyy-MM-dd HH:mm:ss"           // 无 Z 也按 UTC 解释，与后端 parseMs 一致
    )

    /** UTC ISO → 北京时间 'yyyy-MM-dd HH:mm'；解析失败返回空串，UI 占位且不崩溃。 */
    fun beijing(value: String): String {
        if (value.isBlank()) return ""
        val ms = parseIso(value) ?: return ""
        val shifted = ms + BEIJING_OFFSET_MS
        val formatter = SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.CHINA)
        // 关键：已经手动 +8，这里必须固定 UTC，绝不能用设备本地时区。
        formatter.timeZone = TimeZone.getTimeZone("UTC")
        return try {
            formatter.format(Date(shifted))
        } catch (e: Exception) {
            ""
        }
    }

    private fun parseIso(value: String): Long? {
        for (pattern in ISO_PATTERNS) {
            val formatter = SimpleDateFormat(pattern, Locale.US)
            formatter.timeZone = TimeZone.getTimeZone("UTC")
            formatter.isLenient = false
            try {
                return formatter.parse(value)?.time
            } catch (e: Exception) {
                // 尝试下一个 pattern
            }
        }
        return null
    }
}
