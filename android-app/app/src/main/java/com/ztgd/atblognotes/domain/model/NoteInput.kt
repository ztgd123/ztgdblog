package com.ztgd.atblognotes.domain.model

/**
 * 新建说说的入参。
 * images 提交时由 Repository joinToString(",")（Q5：服务端亦接受数组，默认逗号串）；
 * publishedAt 默认空串，服务端 parseUtcDateTime 对空串取 utcNow()（Q3：v1 不做定时发布）。
 */
data class NoteInput(
    val content: String,
    val images: List<String>,
    val label: String,
    val publishedAt: String = "",
    val status: String
)

data class NoteCreateResult(val id: Long, val status: String)
