package com.ztgd.atblognotes.domain.repository

import android.content.Context
import android.net.Uri
import com.ztgd.atblognotes.AtBlogApp
import com.ztgd.atblognotes.R
import com.ztgd.atblognotes.domain.model.CompressedImage
import com.ztgd.atblognotes.network.ApiClient
import com.ztgd.atblognotes.network.ApiException
import com.ztgd.atblognotes.util.ImageCompressor
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * 图片链路编排：压缩 → 事务性上传（§4.1 / §5.3）。
 * 严格「全部图片上传成功才提交说说」，杜绝「说说已建但图片缺失」的脏数据。
 */
class ImageRepository(
    context: Context,
    private val api: ApiClient
) {

    private val compressor = ImageCompressor(context.applicationContext)

    /**
     * 逐张压缩；解码失败/超限者跳过并通过 onItemFailed 回报，不阻断其余图片。
     * 最多取前 MAX_IMAGES 张，多余的直接忽略（UI 侧也会提示）。
     */
    suspend fun compress(
        uris: List<Uri>,
        onItemFailed: (index: Int, reason: String) -> Unit
    ): List<CompressedImage> = withContext(Dispatchers.IO) {
        val result = mutableListOf<CompressedImage>()
        val reason = AtBlogApp.appContext().getString(R.string.error_compress_failed)
        uris.take(ImageCompressor.MAX_IMAGES).forEachIndexed { index, uri ->
            try {
                result += compressor.compress(uri)
            } catch (e: ApiException.UploadTooLarge) {
                onItemFailed(index, e.message ?: reason)
            } catch (e: ApiException) {
                onItemFailed(index, e.message ?: reason)
            } catch (e: Exception) {
                onItemFailed(index, reason)
            }
        }
        result
    }

    /**
     * 事务性上传：全部成功返回 url 列表；任一失败抛 ApiException 且不提交说说。
     * 已成功者的 serverUrl 回填到入参对象，重试时跳过，避免重复上传产生服务端孤儿文件。
     */
    suspend fun uploadAll(
        images: List<CompressedImage>,
        onProgress: (done: Int, total: Int) -> Unit
    ): List<String> = withContext(Dispatchers.IO) {
        val total = images.size
        var done = 0
        val urls = mutableListOf<String>()
        images.forEach { image ->
            val url = image.serverUrl ?: api.uploadImage(image.file).url.also {
                image.serverUrl = it
            }
            urls += url
            done++
            onProgress(done, total)
        }
        urls
    }
}
