package com.ztgd.atblognotes.domain.model

/**
 * 一条说说。字段与后端 adminList/toDto 返回严格对应。
 * contentHtml 是服务端白名单清洗后的 HTML，仅用于正文展示；
 * content 是 Markdown 原文，用于摘要截断，端上不引入 Markdown 渲染库。
 */
data class Note(
    val id: Long,
    val label: String,
    val content: String,
    val contentHtml: String,
    val images: List<String>,
    val publishedAt: String,
    val year: String,
    val viewCount: Int,
    val status: String
)

data class NotePage(
    val list: List<Note>,
    val total: Int,
    val page: Int,
    val pageSize: Int,
    val pages: Int
)
