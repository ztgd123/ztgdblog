plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    // Compose 编译器随 Kotlin 插件发布，不再单独指定 composeCompilerVersion。
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "com.ztgd.atblognotes"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.ztgd.atblognotes"
        // minSdk 24：系统 ExifInterface.getAttributeInt 与 Photo Picker 向后兼容的起点。
        minSdk = 24
        targetSdk = 35
        versionCode = 1
        versionName = "1.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
        compose = true
    }
}

dependencies {
    // ── 严格遵循架构文档 §1.3 依赖白名单；禁止 Retrofit/Gson/Markdown库/Glide/WorkManager/Room/DI/广告SDK ──
    val composeBom = platform("androidx.compose:compose-bom:2024.12.01")
    implementation(composeBom)
    androidTestImplementation(composeBom)

    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")

    // activity-compose 同时提供 ActivityResultContracts（拍照 / Photo Picker）。
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    debugImplementation("androidx.compose.ui:ui-tooling")

    implementation("androidx.navigation:navigation-compose:2.8.5")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.7")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.core:core-ktx:1.15.1")

    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    // Coil 在 ServiceLocator 中注入同一个 OkHttpClient，避免重复连接池。
    implementation("io.coil-kt:coil-compose:2.6.0")
}
