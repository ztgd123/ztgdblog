// 插件版本统一在 root 声明，app 模块只 apply。
// 版本起点依据架构文档 §1.3：AGP 8.7.x / Kotlin 2.0.x（含 compose 编译器插件）。
plugins {
    id("com.android.application") version "8.7.3" apply false
    id("org.jetbrains.kotlin.android") version "2.0.21" apply false
    id("org.jetbrains.kotlin.plugin.compose") version "2.0.21" apply false
}
