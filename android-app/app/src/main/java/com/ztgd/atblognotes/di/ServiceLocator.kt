package com.ztgd.atblognotes.di

import android.content.Context
import com.ztgd.atblognotes.domain.repository.AuthRepository
import com.ztgd.atblognotes.domain.repository.ImageRepository
import com.ztgd.atblognotes.domain.repository.NoteRepository
import com.ztgd.atblognotes.domain.repository.SettingsRepository
import com.ztgd.atblognotes.network.ApiClient
import com.ztgd.atblognotes.network.CookieStorage
import com.ztgd.atblognotes.network.PersistentCookieJar
import coil.ImageLoader

/**
 * 手动 ServiceLocator（零依赖 DI）：不引入 Hilt/Koin/Dagger，避免注解处理器带来的 Dex 增长。
 * 全局单例在 AtBlogApp.onCreate 中初始化一次；ViewModel 从这里取 Repository。
 */
object ServiceLocator {

    private lateinit var appContext: Context

    lateinit var settingsRepository: SettingsRepository
        private set
    lateinit var authRepository: AuthRepository
        private set
    lateinit var noteRepository: NoteRepository
        private set
    lateinit var imageRepository: ImageRepository
        private set
    lateinit var apiClient: ApiClient
        private set
    lateinit var cookieJar: PersistentCookieJar
        private set
    lateinit var imageLoader: ImageLoader
        private set

    fun init(context: Context) {
        // Application.onCreate 在进程生命周期内只执行一次，但仍加幂等保护。
        if (::settingsRepository.isInitialized) return
        appContext = context.applicationContext

        cookieJar = PersistentCookieJar(CookieStorage(appContext))
        settingsRepository = SettingsRepository(appContext, cookieJar)
        apiClient = ApiClient(settingsRepository, cookieJar)
        authRepository = AuthRepository(apiClient, settingsRepository)
        noteRepository = NoteRepository(apiClient)
        imageRepository = ImageRepository(appContext, apiClient)
        // Coil 复用 ApiClient 的同一个 OkHttpClient，避免重复连接池与重复 cleartext 配置（§6.6）。
        imageLoader = ImageLoader.Builder(appContext)
            .okHttpClient(apiClient.okHttpClient)
            .build()
    }
}
