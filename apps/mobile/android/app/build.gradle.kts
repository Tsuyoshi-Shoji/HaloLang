plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

val uploadStorePath = providers.environmentVariable("HALOLANG_ANDROID_KEYSTORE").orNull
val uploadStorePassword = providers.environmentVariable("HALOLANG_ANDROID_STORE_PASSWORD").orNull
val uploadKeyAlias = providers.environmentVariable("HALOLANG_ANDROID_KEY_ALIAS").orNull
val uploadKeyPassword = providers.environmentVariable("HALOLANG_ANDROID_KEY_PASSWORD").orNull
val uploadStoreFile = uploadStorePath?.takeIf { it.isNotBlank() }?.let { rootProject.file(it) }
val missingUploadSettings = listOf(
    "HALOLANG_ANDROID_KEYSTORE" to uploadStorePath,
    "HALOLANG_ANDROID_STORE_PASSWORD" to uploadStorePassword,
    "HALOLANG_ANDROID_KEY_ALIAS" to uploadKeyAlias,
    "HALOLANG_ANDROID_KEY_PASSWORD" to uploadKeyPassword,
).filter { (_, value) -> value.isNullOrBlank() }.map { (name, _) -> name }

android {
    namespace = "com.halolang.halolang"
    compileSdk = 37
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        // TODO: Specify your own unique Application ID (https://developer.android.com/studio/build/application-id.html).
        applicationId = "com.halolang.halolang"
        // You can update the following values to match your application needs.
        // For more information, see: https://flutter.dev/to/review-gradle-config.
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    val debugStoreFile = signingConfigs.getByName("debug").storeFile
    val validateUploadSigning = tasks.register("validateReleaseUploadSigning") {
        doLast {
            if (missingUploadSettings.isNotEmpty()) {
                throw GradleException(
                    "Android リリース署名の環境変数を設定してください: ${missingUploadSettings.joinToString()}",
                )
            }
            if (uploadStoreFile?.isFile != true) {
                throw GradleException("Android リリース署名用のキーストアが見つかりません。")
            }
            if (uploadKeyAlias.equals("androiddebugkey", ignoreCase = true) ||
                uploadStoreFile.canonicalFile == debugStoreFile?.canonicalFile
            ) {
                throw GradleException("Android リリースにはデバッグ鍵を使用できません。")
            }
        }
    }

    tasks.matching { it.name == "preReleaseBuild" }.configureEach {
        dependsOn(validateUploadSigning)
    }

    signingConfigs {
        create("upload") {
            storeFile = uploadStoreFile
            storePassword = uploadStorePassword
            keyAlias = uploadKeyAlias
            keyPassword = uploadKeyPassword
        }
    }

    buildTypes {
        release {
            signingConfig = signingConfigs.getByName("upload")
            isMinifyEnabled = true
            isShrinkResources = true
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}

dependencies {
    // 匿名端末 ID を同一端末内の再インストール後も維持する（クラウドバックアップはしない）。
    implementation("com.google.android.gms:play-services-auth-blockstore:16.4.0")
    // 端末トークン発行時のアプリ真正性確認（classic リクエスト）。
    implementation("com.google.android.play:integrity:1.4.0")
}
