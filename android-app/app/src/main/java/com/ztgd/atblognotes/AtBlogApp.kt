package com.ztgd.atblognotes

import android.app.Application
import android.content.Context
import com.ztgd.atblognotes.di.ServiceLocator

/**
 * 全局 Application：为「无 Context 的领域层读取 strings.xml」提供稳定的 appContext，
 * 并在进程启动时初始化手动 DI 容器（OkHttp + CookieJar + 各 Repository）。
 */
class AtBlogApp : Application() {

    companion object {
        @Volatile
        private lateinit var appContextInternal: Context

        /** 供 ApiException 等纯 Kotlin 层读取中文文案，避免硬编码中文散落在代码里。 */
        fun appContext(): Context = appContextInternal
    }

    override fun onCreate() {
        super.onCreate()
        appContextInternal = applicationContext
        ServiceLocator.init(this)
    }
}
