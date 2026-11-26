package com.ztgd.atblognotes.ui.publish

import android.Manifest
import android.content.pm.PackageManager
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Snackbar
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.viewmodel.compose.viewModel
import coil.compose.AsyncImage
import com.ztgd.atblognotes.R
import com.ztgd.atblognotes.di.ServiceLocator
import com.ztgd.atblognotes.util.ImagePicker

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PublishScreen(onBack: () -> Unit) {
    val viewModel: PublishViewModel = viewModel()
    val state by viewModel.uiState.collectAsState()
    val context = LocalContext.current
    val picker = remember { ImagePicker(context) }
    val snackbarHostState = remember { SnackbarHostState() }

    val cameraDenied = stringResource(R.string.permission_camera_denied)
    val noImageSelected = stringResource(R.string.hint_no_image_selected)

    val cameraLauncher = rememberLauncherForActivityResult(picker.takePictureContract()) { success ->
        val uri = picker.consumeCameraResult(success)
        if (uri != null) {
            // 关键：压缩在 ViewModel 协程里异步读原图，清理必须等压缩流程结束（onDone）后再做。
            // 之前在 addUris 后立即清理，会先删原图导致压缩必然失败（P0 Bug2）。
            // consumeCameraResult(false) 内部已清理取消/失败场景，这里无需再兜底调用。
            viewModel.addUris(listOf(uri), onDone = { picker.cleanupCameraFile() })
        }
    }
    val cameraPermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            cameraLauncher.launch(picker.createCameraUri())
        } else {
            viewModel.showMessage(cameraDenied)
        }
    }
    val galleryLauncher = rememberLauncherForActivityResult(picker.pickMultipleContract()) { uris ->
        if (uris.isNotEmpty()) {
            viewModel.addUris(uris)
        } else {
            // Photo Picker 取消与权限拒绝都返回空列表，无法区分，统一用中性文案，
            // 避免用户只是取消选择却看到「需要相册权限」的误导提示。
            viewModel.showMessage(noImageSelected)
        }
    }

    fun startCamera() {
        val granted = ContextCompat.checkSelfPermission(
            context, Manifest.permission.CAMERA
        ) == PackageManager.PERMISSION_GRANTED
        if (granted) {
            cameraLauncher.launch(picker.createCameraUri())
        } else {
            cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
        }
    }

    // 发布成功后退回列表页（列表页重新组合会自动拉第 1 页刷新）。
    LaunchedEffect(state.done) {
        if (state.done) onBack()
    }
    // 用 Snackbar 显示压缩失败/张数超限/权限提示，不阻断其余图片。
    LaunchedEffect(state.toast) {
        if (state.toast.isNotBlank()) {
            snackbarHostState.showSnackbar(state.toast)
            viewModel.clearToast()
        }
    }

    Scaffold(
        snackbarHost = { SnackbarHost(snackbarHostState) { Snackbar(it) } },
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.title_publish)) },
                navigationIcon = {
                    TextButton(onClick = onBack) { Text(stringResource(R.string.action_cancel)) }
                },
                actions = {
                    TextButton(onClick = { viewModel.publish("draft") }) {
                        Text(stringResource(R.string.action_save_draft))
                    }
                }
            )
        }
    ) { padding ->
        Column(
            Modifier
                .padding(padding)
                .fillMaxSize()
                .padding(16.dp)
        ) {
            OutlinedTextField(
                value = state.content,
                onValueChange = viewModel::onContentChange,
                label = { Text(stringResource(R.string.hint_content)) },
                modifier = Modifier
                    .fillMaxWidth()
                    .height(160.dp),
                maxLines = 12
            )
            Spacer(Modifier.height(12.dp))
            OutlinedTextField(
                value = state.label,
                onValueChange = viewModel::onLabelChange,
                label = { Text(stringResource(R.string.hint_label)) },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            Spacer(Modifier.height(12.dp))

            if (state.images.isNotEmpty()) {
                LazyVerticalGrid(
                    columns = GridCells.Fixed(4),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier.height(180.dp)
                ) {
                    itemsIndexed(state.images) { index, image ->
                        Box {
                            AsyncImage(
                                model = Uri.parse(image.previewUri),
                                contentDescription = null,
                                imageLoader = ServiceLocator.imageLoader,
                                contentScale = ContentScale.Crop,
                                modifier = Modifier.fillMaxWidth()
                            )
                            TextButton(
                                onClick = { viewModel.removeImage(index) },
                                modifier = Modifier.align(Alignment.TopEnd)
                            ) { Text("✕") }
                        }
                    }
                }
                Spacer(Modifier.height(8.dp))
            }

            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = { startCamera() }, enabled = !state.uploading) {
                    Text(stringResource(R.string.action_take_photo))
                }
                Button(onClick = { galleryLauncher.launch(Unit) }, enabled = !state.uploading) {
                    Text(stringResource(R.string.action_pick_images))
                }
            }
            Spacer(Modifier.height(8.dp))
            Text(
                stringResource(R.string.hint_compress_tip),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )

            if (state.compressing) {
                Spacer(Modifier.height(8.dp))
                Text(stringResource(R.string.label_compressing))
            }
            if (state.uploading) {
                Spacer(Modifier.height(8.dp))
                Text(
                    stringResource(
                        R.string.label_upload_progress,
                        state.progressDone,
                        state.progressTotal
                    )
                )
            }
            if (state.error.isNotBlank()) {
                Spacer(Modifier.height(8.dp))
                Text(state.error, color = MaterialTheme.colorScheme.error)
            }

            Spacer(Modifier.weight(1f))
            Button(
                onClick = { viewModel.publish("published") },
                enabled = !state.uploading && !state.compressing,
                modifier = Modifier.fillMaxWidth()
            ) {
                if (state.uploading) {
                    CircularProgressIndicator(modifier = Modifier.size(20.dp))
                } else {
                    Text(stringResource(R.string.action_publish))
                }
            }
        }
    }
}
