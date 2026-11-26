package com.ztgd.atblognotes.ui.publish

import android.net.Uri
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ztgd.atblognotes.AtBlogApp
import com.ztgd.atblognotes.R
import com.ztgd.atblognotes.di.ServiceLocator
import com.ztgd.atblognotes.domain.model.CompressedImage
import com.ztgd.atblognotes.domain.model.NoteInput
import com.ztgd.atblognotes.network.ApiException
import com.ztgd.atblognotes.util.ImageCompressor
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.io.File

/**
 * 一张已选图片在发布页的状态：
 * sourceKey 保留原始 Uri 字符串（失败重试去重用），
 * previewUri 指向压缩产物文件（不是原始 Uri——相机原图压缩后会被删除，指向它会裂图，QA Bug2）。
 */
data class PublishImageUi(
    val sourceKey: String,
    val previewUri: String,
    val file: File,
    val serverUrl: String? = null
)

data class PublishUiState(
    val content: String = "",
    val label: String = "",
    val images: List<PublishImageUi> = emptyList(),
    val compressing: Boolean = false,
    val uploading: Boolean = false,
    val progressDone: Int = 0,
    val progressTotal: Int = 0,
    val error: String = "",
    val toast: String = "",
    val done: Boolean = false
)

/**
 * 发布页 ViewModel：编排「压缩 → 逐张上传(x/n) → 提交说说」全流程。
 * 失败时保留正文/标签/已选图，并把已成功上传的 serverUrl 回填，重试不重复上传。
 */
class PublishViewModel : ViewModel() {

    private val _uiState = MutableStateFlow(PublishUiState())
    val uiState: StateFlow<PublishUiState> = _uiState.asStateFlow()

    fun onContentChange(value: String) {
        _uiState.value = _uiState.value.copy(content = value, error = "")
    }

    fun onLabelChange(value: String) {
        _uiState.value = _uiState.value.copy(label = value)
    }

    fun clearToast() {
        _uiState.value = _uiState.value.copy(toast = "")
    }

    fun showMessage(message: String) {
        _uiState.value = _uiState.value.copy(toast = message)
    }

    /**
     * 加入 Uri 列表：限制 9 张；压缩失败跳过该图并给出明确提示。
     * onDone 在压缩流程结束（含张数超限、异常）后调用，供 UI 层清理相机原图临时文件——
     * 必须等压缩读完原图再删，否则压缩读不到文件必然失败（QA Bug2）。
     */
    fun addUris(uris: List<Uri>, onDone: () -> Unit = {}) {
        val current = _uiState.value.images
        val remaining = ImageCompressor.MAX_IMAGES - current.size
        val maxTip = AtBlogApp.appContext().getString(R.string.hint_max_images)
        if (remaining <= 0) {
            _uiState.value = _uiState.value.copy(toast = maxTip)
            onDone()
            return
        }
        val picked = uris.take(remaining)
        val overflowTip = if (uris.size > remaining) maxTip else ""

        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(compressing = true)
            var failureTip = ""
            try {
                val compressed = ServiceLocator.imageRepository.compress(picked) { _, reason ->
                    if (failureTip.isBlank()) failureTip = reason
                }
                val added = compressed.map {
                    // 预览指向压缩产物（真 JPEG 临时文件），不能指向原始 Uri：
                    // 拍照原 Uri 是相机临时文件，压缩后会被清理，指向它的缩略图必裂。
                    PublishImageUi(
                        it.sourceKey,
                        Uri.fromFile(it.file).toString(),
                        it.file,
                        it.serverUrl
                    )
                }
                val state = _uiState.value
                _uiState.value = state.copy(
                    images = state.images + added,
                    compressing = false,
                    toast = failureTip.ifBlank { overflowTip }
                )
            } finally {
                // 无论成功/失败/取消，压缩阶段都已结束，此时清理相机原图才安全。
                onDone()
            }
        }
    }

    /** 删除某张图并清理其压缩临时文件。 */
    fun removeImage(index: Int) {
        val current = _uiState.value.images
        if (index !in current.indices) return
        current[index].file.delete()
        _uiState.value = _uiState.value.copy(images = current.filterIndexed { i, _ -> i != index })
    }

    /** status: "published" 发布 / "draft" 存草稿；publishedAt 传空串由服务端取 UTC 当前时间。 */
    fun publish(status: String) {
        val state = _uiState.value
        if (state.content.isBlank() && state.images.isEmpty()) {
            _uiState.value = state.copy(
                error = AtBlogApp.appContext().getString(R.string.error_empty_input)
            )
            return
        }
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(
                uploading = true,
                error = "",
                progressDone = 0,
                progressTotal = state.images.size
            )
            // CompressedImage 是可变对象：uploadAll 会回填 serverUrl，失败后据此更新 UI 状态。
            val pending = state.images.map {
                CompressedImage(it.sourceKey, it.file, it.file.length(), it.serverUrl)
            }
            try {
                val urls = ServiceLocator.imageRepository.uploadAll(pending) { done, total ->
                    _uiState.value = _uiState.value.copy(progressDone = done, progressTotal = total)
                }
                ServiceLocator.noteRepository.createNote(
                    NoteInput(
                        content = state.content,
                        images = urls,
                        label = state.label,
                        publishedAt = "",
                        status = status
                    )
                )
                // 成功：清理所有压缩临时文件，清空输入并退回列表页刷新。
                pending.forEach { it.file.delete() }
                _uiState.value = _uiState.value.copy(
                    uploading = false,
                    done = true,
                    content = "",
                    label = "",
                    images = emptyList()
                )
            } catch (e: ApiException) {
                val updated = _uiState.value.images.mapIndexed { index, image ->
                    image.copy(serverUrl = pending.getOrNull(index)?.serverUrl)
                }
                _uiState.value = _uiState.value.copy(
                    uploading = false,
                    images = updated,
                    error = e.message ?: ""
                )
            } catch (e: Exception) {
                _uiState.value = _uiState.value.copy(
                    uploading = false,
                    error = AtBlogApp.appContext().getString(R.string.error_network)
                )
            }
        }
    }

    /** ViewModel 销毁时兜底清理尚未发布的压缩临时文件，避免长期残留。 */
    override fun onCleared() {
        _uiState.value.images.forEach { it.file.delete() }
        super.onCleared()
    }
}
