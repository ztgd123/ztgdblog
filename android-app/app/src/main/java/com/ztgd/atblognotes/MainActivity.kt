package com.ztgd.atblognotes

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import com.ztgd.atblognotes.ui.navigation.AppNavHost
import com.ztgd.atblognotes.ui.theme.AtBlogNotesTheme

/**
 * 单 Activity 宿主：自身不承担业务，只把 Content 交给 AppNavHost。
 * 401 全局跳转、四屏导航都在 Compose 侧完成，避免多 Activity 状态传递成本。
 */
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // 边到边显示，状态栏由 Compose 主题接管，避免 TopAppBar 与状态栏重叠。
        enableEdgeToEdge()
        setContent {
            AtBlogNotesTheme {
                AppNavHost()
            }
        }
    }
}
