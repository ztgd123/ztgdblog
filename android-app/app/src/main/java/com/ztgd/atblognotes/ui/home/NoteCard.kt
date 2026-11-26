package com.ztgd.atblognotes.ui.home

import android.text.Html
import android.text.TextUtils
import android.widget.TextView
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Card
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import coil.compose.AsyncImage
import com.ztgd.atblognotes.R
import com.ztgd.atblognotes.di.ServiceLocator
import com.ztgd.atblognotes.domain.model.Note
import com.ztgd.atblognotes.util.BaseUrl
import com.ztgd.atblognotes.util.TimeFormatter

/**
 * 一条说说卡片。
 * 正文用 AndroidView + Html.fromHtml 渲染服务端已清洗的 contentHtml（Compose Text 不消费 Spanned）；
 * 时间统一走 TimeFormatter.beijing，绝不用设备本地时区。
 */
@Composable
fun NoteCard(note: Note) {
    val base = ServiceLocator.apiClient.currentBaseUrl()
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 6.dp)
    ) {
        Column(Modifier.padding(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    text = TimeFormatter.beijing(note.publishedAt),
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                Spacer(Modifier.weight(1f))
                if (note.status == "draft") {
                    AssistChip(
                        onClick = {},
                        enabled = false,
                        label = { Text(stringResource(R.string.label_draft)) }
                    )
                }
            }
            Spacer(Modifier.height(6.dp))
            AndroidView(
                modifier = Modifier.fillMaxWidth(),
                factory = { context ->
                    TextView(context).apply {
                        textSize = 15f
                        maxLines = 8
                        ellipsize = TextUtils.TruncateAt.END
                        setTextColor(android.graphics.Color.DKGRAY)
                    }
                },
                update = { textView ->
                    textView.text = if (note.contentHtml.isNotBlank()) {
                        Html.fromHtml(note.contentHtml, Html.FROM_HTML_MODE_COMPACT)
                    } else {
                        note.content
                    }
                }
            )
            if (note.images.isNotEmpty()) {
                Spacer(Modifier.height(8.dp))
                LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    items(note.images) { image ->
                        AsyncImage(
                            model = BaseUrl.resolveImageUrl(base, image),
                            contentDescription = null,
                            imageLoader = ServiceLocator.imageLoader,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier
                                .size(72.dp)
                                .clip(RoundedCornerShape(6.dp))
                        )
                    }
                }
            }
            Spacer(Modifier.height(8.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (note.label.isNotBlank()) {
                    Text(
                        text = "#${note.label}",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.primary
                    )
                }
                Spacer(Modifier.weight(1f))
                Text(
                    text = "${stringResource(R.string.label_views)} ${note.viewCount}",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
    }
}
