package com.ztgd.atblognotes.util

import android.content.Context
import android.net.Uri
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.FileProvider
import java.io.File

/**
 * 拍照与相册选图的封装（REQ-05 / REQ-06）。
 * ActivityResultContracts 由 activity-compose 提供；Photo Picker 在 Android 13+ 无需存储权限，
 * 旧版本由系统 Photo Picker 兼容库处理，端上不额外申请 READ_EXTERNAL_STORAGE。
 */
class ImagePicker(private val context: Context) {

    private var cameraFile: File? = null

    /** 系统相机写入的临时文件 Uri；FileProvider 授权，避免暴露 file:// URI。 */
    fun createCameraUri(): Uri {
        val dir = File(context.cacheDir, DIR_CAMERA).apply { mkdirs() }
        val file = File(dir, "capture_${System.currentTimeMillis()}.jpg")
        cameraFile = file
        return FileProvider.getUriForFile(
            context,
            "${context.packageName}.fileprovider",
            file
        )
    }

    /** 拍照成功返回该 Uri；失败/取消则清理临时文件，不留垃圾（REQ-05⑤）。 */
    fun consumeCameraResult(success: Boolean): Uri? {
        if (success) return cameraFile?.let { Uri.fromFile(it) }
        cleanupCameraFile()
        return null
    }

    /** 相机临时文件在压缩完成后即可删除，压缩产物在 cacheDir/compressed 下独立存在。 */
    fun cleanupCameraFile() {
        cameraFile?.delete()
        cameraFile = null
    }

    fun takePictureContract(): ActivityResultContracts.TakePicture =
        ActivityResultContracts.TakePicture()

    /** 单次最多 9 张，与压缩张数上限一致。 */
    fun pickMultipleContract(): ActivityResultContracts.PickMultipleVisualMedia =
        ActivityResultContracts.PickMultipleVisualMedia(ImageCompressor.MAX_IMAGES)

    private companion object {
        const val DIR_CAMERA = "camera"
    }
}
