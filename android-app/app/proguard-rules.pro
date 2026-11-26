# v1 release 未开启混淆，以下规则为将来开启 minify 预留：
# OkHttp/Okio 内部依赖反射，shrinker 可能误删；明确 keep 避免上线后才暴露。
-dontwarn okhttp3.**
-dontwarn okio.**
-keep class okhttp3.** { *; }

# Coil 使用 Kotlin 元数据与反射构造 ImageLoader。
-dontwarn coil.**
