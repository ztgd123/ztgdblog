package com.ztgd.atblognotes.domain.repository

import com.ztgd.atblognotes.domain.model.Note
import com.ztgd.atblognotes.domain.model.NoteCreateResult
import com.ztgd.atblognotes.domain.model.NoteInput
import com.ztgd.atblognotes.domain.model.NotePage
import com.ztgd.atblognotes.network.ApiClient
import com.ztgd.atblognotes.network.ApiResponseParser

/**
 * 说说列表与新建。
 * 列表用 GET /api/admin/notes?page&pageSize&status；
 * 新建用 POST /api/admin/notes，images 逗号拼接、publishedAt 留空由服务端取 UTC 当前时间。
 */
class NoteRepository(private val api: ApiClient) {

    suspend fun listNotes(page: Int, pageSize: Int = 20, status: String = ""): NotePage {
        val query = mutableMapOf(
            "page" to page.toString(),
            "pageSize" to pageSize.toString()
        )
        // 空 status 表示全部，不带上该参数。
        if (status.isNotBlank()) query["status"] = status

        val root = ApiResponseParser.parse(api.get("/admin/notes", query))
        val data = ApiResponseParser.dataOf(root)
        val list = mutableListOf<Note>()
        data.optJSONArray("list")?.let { array ->
            for (i in 0 until array.length()) {
                val item = array.optJSONObject(i) ?: continue
                val images = mutableListOf<String>()
                item.optJSONArray("images")?.let { imageArray ->
                    for (j in 0 until imageArray.length()) {
                        images += imageArray.optString(j)
                    }
                }
                list += Note(
                    id = item.optLong("id"),
                    label = item.optString("label"),
                    content = item.optString("content"),
                    contentHtml = item.optString("contentHtml"),
                    images = images,
                    publishedAt = item.optString("publishedAt"),
                    year = item.optString("year"),
                    viewCount = item.optInt("viewCount"),
                    status = item.optString("status")
                )
            }
        }
        return NotePage(
            list = list,
            total = data.optInt("total"),
            page = data.optInt("page", page),
            pageSize = data.optInt("pageSize", pageSize),
            pages = data.optInt("pages")
        )
    }

    suspend fun createNote(input: NoteInput): NoteCreateResult {
        val body = org.json.JSONObject()
            .put("content", input.content)
            .put("images", input.images.joinToString(","))
            .put("label", input.label)
            .put("publishedAt", input.publishedAt)
            .put("status", input.status)
            .toString()
        val root = ApiResponseParser.parse(api.postJson("/admin/notes", body))
        val data = ApiResponseParser.dataOf(root)
        return NoteCreateResult(data.optLong("id"), data.optString("status"))
    }
}
