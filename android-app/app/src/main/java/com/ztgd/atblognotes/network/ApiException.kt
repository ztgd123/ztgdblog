package com.ztgd.atblognotes.network

import com.ztgd.atblognotes.AtBlogApp
import com.ztgd.atblognotes.R

/** 从 Application 上下文取 strings.xml，保证中文文案集中管理，不在代码里散落硬编码。 */
private fun s(resId: Int): String = AtBlogApp.appContext().getString(resId)

/**
 * 错误分类（sealed class 防止穷举遗漏）。
 * 注意：所有文案来自 strings.xml；Business 优先用服务端 message（已是中文可读），
 * 为空才回退默认文案。任何情况下都不拼接异常堆栈或原始异常文本。
 */
sealed class ApiException(message: String) : Exception(message) {
    class Network : ApiException(s(R.string.error_network))
    class Timeout : ApiException(s(R.string.error_timeout))
    class Server(val code: Int) : ApiException(s(R.string.error_server))
    class Unauthorized : ApiException(s(R.string.error_unauthorized))

    class Business(msg: String) : ApiException(
        msg.ifBlank { s(R.string.error_business_default) }
    )

    class InvalidBaseUrl : ApiException(s(R.string.error_invalid_base_url))
    class CompressFailed : ApiException(s(R.string.error_compress_failed))
    class UploadTooLarge : ApiException(s(R.string.error_upload_too_large))
}
