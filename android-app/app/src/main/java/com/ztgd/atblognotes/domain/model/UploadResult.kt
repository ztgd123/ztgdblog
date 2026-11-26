package com.ztgd.atblognotes.domain.model

import java.io.File

data class UploadResult(val url: String, val filename: String, val bytes: Long)

/**
 * 一张待发布图片在端上的完整生命周期状态。
 * serverUrl 上传成功后回填，整批失败重试时跳过已成功者，避免服务端产生孤儿文件。
 */
data class CompressedImage(
    val sourceKey: String,
    val file: File,
    val bytes: Long,
    var serverUrl: String? = null
)
