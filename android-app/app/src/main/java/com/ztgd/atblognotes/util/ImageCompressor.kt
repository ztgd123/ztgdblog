package com.ztgd.atblognotes.util

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import com.ztgd.atblognotes.domain.model.CompressedImage
import com.ztgd.atblognotes.network.ApiException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.util.UUID
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * 端上图片压缩（REQ-07 / §6.3）。
 *
 * 为什么要压缩：用户明确在意服务器空间，且服务端单文件上限 5MB；
 * 手机原图常见 4000px+、3~8MB，直传既超限又会快速占满空间，必须端上先压。
 * 输出必须是「真 JPEG」（FF D8 FF 魔数）+ .jpg 后缀，否则服务端魔数/扩展名一致性校验会拒绝。
 */
class ImageCompressor(private val context: Context) {

    suspend fun compress(uri: Uri): CompressedImage = withContext(Dispatchers.IO) {
        // 1. 只解码边界，避免一次性把 4000px+ 原图载入内存导致 OOM。
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        context.contentResolver.openInputStream(uri).use { stream ->
            BitmapFactory.decodeStream(stream, null, bounds)
        }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
            throw ApiException.CompressFailed()
        }

        // 2. inSampleSize 取 2 的幂，使长边 <= MAX_EDGE。
        var sample = 1
        while (max(bounds.outWidth, bounds.outHeight) / sample > MAX_EDGE) {
            sample *= 2
        }

        // 3. 正式解码为 ARGB_8888（保留 alpha，下一步铺白底处理）。
        val decodeOptions = BitmapFactory.Options().apply {
            inSampleSize = sample
            inPreferredConfig = Bitmap.Config.ARGB_8888
        }
        val decoded = context.contentResolver.openInputStream(uri).use { stream ->
            BitmapFactory.decodeStream(stream, null, decodeOptions)
        } ?: throw ApiException.CompressFailed()

        // 4. 读 EXIF 方向 → 旋转矩阵 → 把方向烘焙进像素。
        //    竖拍照片像素本身常是「横躺」的，靠 EXIF 标签告知查看者旋转；
        //    JPEG 压缩会丢弃 EXIF，不处理就会横过来，所以必须在压缩前转正。
        val orientation = readOrientation(uri)
        val oriented = applyOrientation(decoded, orientation)

        // 5. 透明 PNG/WebP 转 JPEG 时透明区域会变黑，先铺白底再绘制。
        val flattened = Bitmap.createBitmap(oriented.width, oriented.height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(flattened)
        canvas.drawColor(Color.WHITE)
        canvas.drawBitmap(oriented, 0f, 0f, null)

        // 6. 阶段一：固定长边 1920，降质量 0.75→0.70→0.65→0.60。
        var best: ByteArray? = null
        for (quality in QUALITY_LADDER) {
            val bytes = compressToBytes(flattened, (quality * 100).roundToInt())
            if (bytes.size <= TARGET_BYTES) {
                best = bytes
                break
            }
        }

        // 7. 阶段二：固定质量 0.60，降分辨率 1440→1080→720。
        //    先降质量对画质损伤小、收益快；到下限再降分辨率兜底。
        if (best == null) {
            for (edge in EDGE_LADDER) {
                val scaled = scaleToEdge(flattened, edge)
                val bytes = compressToBytes(scaled, (QUALITY_MIN * 100).roundToInt())
                if (bytes.size <= TARGET_BYTES) {
                    best = bytes
                    break
                }
                if (edge == EDGE_LADDER.last()) {
                    best = bytes // 到下限仍超标也以此为准（通常已远小于 500KB）
                }
            }
        }

        val finalBytes = best ?: throw ApiException.CompressFailed()
        // 8. 硬约束：任何情况下 < 5MB，超限则跳过该图，绝不静默上传。
        if (finalBytes.size >= HARD_LIMIT) throw ApiException.UploadTooLarge()

        // 9. 写入 cacheDir 临时文件，真 .jpg；调用方在用完/发布成功后清理。
        val dir = File(context.cacheDir, DIR_COMPRESSED).apply { mkdirs() }
        val file = File(dir, "${UUID.randomUUID()}.jpg")
        FileOutputStream(file).use { it.write(finalBytes) }
        CompressedImage(uri.toString(), file, finalBytes.size.toLong())
    }

    private fun readOrientation(uri: Uri): Int = try {
        context.contentResolver.openInputStream(uri).use { stream ->
            if (stream == null) {
                ExifInterface.ORIENTATION_NORMAL
            } else {
                val exif = ExifInterface(stream)
                exif.getAttributeInt(
                    ExifInterface.TAG_ORIENTATION,
                    ExifInterface.ORIENTATION_NORMAL
                )
            }
        }
    } catch (e: Exception) {
        // 读不到 EXIF 就按正常方向处理，不因此阻断发布。
        ExifInterface.ORIENTATION_NORMAL
    }

    private fun applyOrientation(source: Bitmap, orientation: Int): Bitmap {
        val matrix = Matrix()
        when (orientation) {
            ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
            ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
            ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.postScale(-1f, 1f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.postScale(1f, -1f)
            ExifInterface.ORIENTATION_TRANSPOSE -> {
                matrix.postRotate(90f)
                matrix.postScale(-1f, 1f)
            }
            ExifInterface.ORIENTATION_TRANSVERSE -> {
                matrix.postRotate(270f)
                matrix.postScale(-1f, 1f)
            }
            else -> return source // NORMAL / UNDEFINED：无需变换，直接复用
        }
        // 旋转/镜像后的画布尺寸可能与原图不同，createBitmap 会按矩阵重算边界。
        return Bitmap.createBitmap(source, 0, 0, source.width, source.height, matrix, true)
    }

    private fun scaleToEdge(source: Bitmap, maxEdge: Int): Bitmap {
        val longest = max(source.width, source.height)
        if (longest <= maxEdge) return source
        val ratio = maxEdge.toFloat() / longest
        val width = (source.width * ratio).roundToInt().coerceAtLeast(1)
        val height = (source.height * ratio).roundToInt().coerceAtLeast(1)
        return Bitmap.createScaledBitmap(source, width, height, true)
    }

    private fun compressToBytes(bitmap: Bitmap, quality: Int): ByteArray {
        val output = ByteArrayOutputStream()
        // JPEG 是唯一允许的输出格式：保证魔数与 .jpg 扩展名一致，通过服务端校验。
        val ok = bitmap.compress(Bitmap.CompressFormat.JPEG, quality, output)
        if (!ok) throw ApiException.CompressFailed()
        return output.toByteArray()
    }

    companion object {
        const val MAX_EDGE = 1920
        const val QUALITY_START = 0.75f
        const val QUALITY_MIN = 0.60f
        const val TARGET_BYTES = 500 * 1024
        const val HARD_LIMIT = 5 * 1024 * 1024
        const val MAX_IMAGES = 9

        private const val DIR_COMPRESSED = "compressed"
        private val QUALITY_LADDER = listOf(0.75f, 0.70f, 0.65f, 0.60f)
        private val EDGE_LADDER = listOf(1440, 1080, 720)
    }
}
