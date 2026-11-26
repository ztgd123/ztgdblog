package com.ztgd.atblognotes.network

import org.json.JSONObject

/**
 * 统一响应 {code, data, message} 的解析（org.json 为 Android 内置，零 Dex 成本）。
 * HTTP 2xx 由 ApiClient 判定后再调用本对象；这里只判业务码 code。
 */
object ApiResponseParser {

    /**
     * 校验业务码：code==0 返回根对象；否则抛 Business(message)。
     * 服务端 message 已是中文可读，为空由 ApiException.Business 回退默认文案。
     */
    fun parse(json: String): JSONObject {
        val root = try {
            JSONObject(json)
        } catch (e: Exception) {
            throw ApiException.Business("")
        }
        val code = root.optInt("code", -1)
        if (code != 0) {
            throw ApiException.Business(root.optString("message", ""))
        }
        return root
    }

    /** data 缺失或为 null 时返回空 JSONObject，避免各 Repository 到处判空。 */
    fun dataOf(json: JSONObject): JSONObject = json.optJSONObject("data") ?: JSONObject()
}
