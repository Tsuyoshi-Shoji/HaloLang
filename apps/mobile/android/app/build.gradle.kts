import java.net.URI
import javax.xml.parsers.DocumentBuilderFactory
import org.w3c.dom.Element
import com.android.build.api.artifact.SingleArtifact
import java.util.Base64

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

// SupportEmailScreen.isValid と同じ条件で配布前に窓口の表示可否を確認する。
fun validSupportEmail(email: String): Boolean {
    if (email.length > 254) return false
    val parts = email.split('@')
    if (parts.size != 2) return false
    val local = parts.first()
    if (local.length > 64 || local.startsWith('.') || local.endsWith('.') ||
        ".." in local || !local.matches(Regex("[A-Za-z0-9.!$'*+^_`{|}~-]+"))) return false
    val labels = parts.last().split('.')
    val label = Regex("[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?")
    return labels.size >= 2 && labels.all { it.length <= 63 && it.matches(label) }
}

fun validateConnection(encoded: String) {
    val values = mutableMapOf<String, String>()
    for (entry in encoded.split(',').filter { it.isNotEmpty() }) {
        val pair = try {
            Base64.getDecoder().decode(entry).toString(Charsets.UTF_8)
        } catch (_: IllegalArgumentException) {
            throw GradleException("dart-defines の形式が不正です。")
        }
        val key = pair.substringBefore('=')
        if (key in setOf(
                "API_LOCAL_CA_BASE64", "LOCAL_VALIDATION_DEVICE_ID", "QWEN_VALIDATION_WS_URL",
                "ENABLE_QWEN_VALIDATION_CALLS", "ENABLE_ALL_PLAN_VALIDATION", "ENABLE_ON_DEVICE_VALIDATION_CALLS",
            ) || key.startsWith("VOICE_EXPERIMENTAL_")
        ) {
            throw GradleException("開発用の定義を配布ビルドから除外してください。")
        }
        if (key in setOf("API_BASE_URL", "PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER", "CLOSED_TEST_BUILD",
                "ENABLE_CLOSED_TEST_CALLS", "CLOSED_TEST_WSS_URL", "ENABLE_STORE_BILLING",
                "ENABLE_PRIVACY_REQUESTS", "PUBLIC_SUPPORT_EMAIL", "PUBLIC_SUPPORT_EMAIL_VERIFIED")) {
            if (values.put(key, pair.substringAfter('=', "")) != null) {
                throw GradleException("$key が重複しています。")
            }
        }
    }
    val api = runCatching { URI(values["API_BASE_URL"].orEmpty()) }.getOrNull()
    val host = api?.host?.lowercase()?.trimEnd('.').orEmpty()
    if (api == null || !api.scheme.equals("https", true) || host.isBlank() ||
        api.rawUserInfo != null || api.rawQuery != null || api.rawFragment != null ||
        api.port == 0 || api.port > 65535 || api.rawAuthority.endsWith(":") ||
        !host.matches(Regex("([a-z0-9-]+[.])+[a-z]{2,}")) ||
        host.endsWith(".localhost") || host.endsWith(".local")
    ) {
        throw GradleException("API_BASE_URL に配布先から接続可能な HTTPS URL を指定してください。")
    }
    for ((key, value) in values) {
        if ((key.startsWith("ENABLE_") || key == "CLOSED_TEST_BUILD" || key == "PUBLIC_SUPPORT_EMAIL_VERIFIED") &&
            value !in setOf("true", "false")) {
            throw GradleException("$key は true または false で指定してください。")
        }
    }
    val calls = values["ENABLE_CLOSED_TEST_CALLS"] == "true"
    if ((calls || values["CLOSED_TEST_BUILD"] == "true") &&
        (values["ENABLE_STORE_BILLING"] == "true" || values["ENABLE_PRIVACY_REQUESTS"] == "true")) {
        throw GradleException("クローズドテストでは課金と問い合わせAPIを無効にしてください。")
    }
    if (calls || "CLOSED_TEST_WSS_URL" in values) {
        val ws = runCatching { URI(values["CLOSED_TEST_WSS_URL"].orEmpty()) }.getOrNull()
        val domain = ws?.host?.lowercase().orEmpty()
        if (!calls || ws == null ||
            ws.scheme != "wss" || ws.rawUserInfo != null || ws.rawQuery != null ||
            ws.rawFragment != null || ws.rawPath != "/v1/calls/qwen" ||
            ws.port !in setOf(-1, 443) || ws.rawAuthority.endsWith(":") ||
            !domain.matches(Regex("([a-z0-9-]+[.])+[a-z]{2,}")) ||
            domain.endsWith(".localhost") || domain.endsWith(".local")) {
            throw GradleException("配布用通話の設定が不正です。")
        }
    }
    if ("PUBLIC_SUPPORT_EMAIL" in values || values["PUBLIC_SUPPORT_EMAIL_VERIFIED"] == "true") {
        if (values["PUBLIC_SUPPORT_EMAIL_VERIFIED"] != "true" ||
            values["ENABLE_PRIVACY_REQUESTS"] == "true" ||
            !validSupportEmail(values["PUBLIC_SUPPORT_EMAIL"].orEmpty())) {
            throw GradleException("メール専用窓口の確認・設定が必要です。")
        }
    }
    val projectNumber = values["PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER"].orEmpty()
    if (!projectNumber.matches(Regex("[0-9]{1,19}")) ||
        (projectNumber.toLongOrNull() ?: 0L) <= 0L
    ) {
        throw GradleException("PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER に正のプロジェクト番号を指定してください。")
    }
}

tasks.register("testReleaseConnection") {
    doLast {
        val url = "API_BASE_URL=https://api.example.org"
        val id = "PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER=123"
        fun encode(vararg args: String) = args.joinToString(",") {
            Base64.getEncoder().encodeToString(it.toByteArray())
        }
        validateConnection(encode(url, id))
        val calls = "ENABLE_CLOSED_TEST_CALLS=true"
        val ws = "CLOSED_TEST_WSS_URL=wss://calls.example.org/v1/calls/qwen"
        val email = "PUBLIC_SUPPORT_EMAIL=help@example.org"
        val verified = "PUBLIC_SUPPORT_EMAIL_VERIFIED=true"
        val closed = "CLOSED_TEST_BUILD=true"
        validateConnection(encode(url, id, closed, "ENABLE_STORE_BILLING=false", "ENABLE_PRIVACY_REQUESTS=false"))
        validateConnection(encode(url, id, calls, ws, email, verified))
        val longest = "a".repeat(64) + "@" + "b".repeat(63) + "." + "c".repeat(63) + "." + "d".repeat(61)
        validateConnection(encode(url, id, "PUBLIC_SUPPORT_EMAIL=$longest", verified))
        validateConnection(encode(url, id, "PUBLIC_SUPPORT_EMAIL=help.test+tag@sub-domain.example.org", verified))
        val invalidEmails = listOf(
            ".help@example.org", "help.@example.org", "he..lp@example.org", "help?x@example.org",
            "help@example..org", "help@-example.org", "help@example-.org", "help@ex_ample.org",
            "a".repeat(65) + "@example.org", "help@" + "b".repeat(64) + ".org", longest + "e",
        )
        val invalid = listOf(
            encode(url, id, closed, "ENABLE_STORE_BILLING=true"),
            encode(url, id, closed, "ENABLE_PRIVACY_REQUESTS=true"),
            encode(url, id, calls, ws, "ENABLE_PRIVACY_REQUESTS=true"),
            encode(url, id, closed, closed),
            encode(url, id, "CLOSED_TEST_BUILD=True"),
            encode(url, id, "ENABLE_ON_DEVICE_VALIDATION_CALLS=true"),
            encode(url, id, "ENABLE_CLOSED_TEST_CALLS=1"),
            encode(url, id, calls), encode(url, id, ws), encode(url, id, calls, ws, ws),
            encode(url, id, calls, ws.replace("wss:", "ws:")),
            encode(url, id, calls, ws.replace("calls.example.org", "api.localhost")),
            encode(url, id, calls, ws + "?token=x"), encode(url, id, calls, ws + "/"),
            encode(url, id, calls, ws, "ENABLE_STORE_BILLING=true"),
            encode(url, id, email), encode(url, id, verified),
            encode(url, id, email, verified, "ENABLE_PRIVACY_REQUESTS=true"),
            "", "!", encode(url), encode(id), encode(url, id, url), encode(url, id, id),
            encode(url, id + "00000000000000000000"), encode(url, id.replace("123", "0")),
            encode(url, id, "API_LOCAL_CA_BASE64=example"),
            encode(url, id, "ENABLE_QWEN_VALIDATION_CALLS=true"),
        ) + listOf("http://api.example.org", "https://localhost", "https://127.0.0.1",
            "https://10.0.2.2", "https://[::1]", "https://user@api.example.org",
            "https://api.example.org?q", "https://api.example.org#f",
            "https://api.example.org:", "https://api.example.org:65536",
            "https://api.localhost.", "https://development.local", "https://192.168.1.1",
            "https://[0:0:0:0:0:0:0:1]", "https://2130706433",
        ).map { encode("API_BASE_URL=$it", id) } +
            invalidEmails.map { encode(url, id, "PUBLIC_SUPPORT_EMAIL=$it", verified) }
        invalid.forEachIndexed { index, value ->
            check(runCatching { validateConnection(value) }.exceptionOrNull() is GradleException) {
                "接続設定の異常系 $index が失敗しました。"
            }
        }
        logger.lifecycle("接続設定の正常系5件・異常系${invalid.size}件成功")
    }
}

android {
    namespace = "app.halolang.mobile"
    compileSdk = 37
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        applicationId = "app.halolang.mobile"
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

    // 署名鍵なしでも配布用の接続設定だけを検査できるようにする。
    val dartDefines = providers.gradleProperty("dart-defines").orElse("")
    val validateReleaseConnection = tasks.register("validateReleaseConnection") {
        doLast {
            validateConnection(dartDefines.get())
        }
    }
    tasks.matching { it.name == "preReleaseBuild" }.configureEach {
        dependsOn(validateReleaseConnection, validateUploadSigning)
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

// AGPの統合結果を検査する。debugでも同じ権限と公開範囲を照合できる。
androidComponents.onVariants { variant ->
    val manifest = variant.artifacts.get(SingleArtifact.MERGED_MANIFEST)
    val name = variant.name.replaceFirstChar { it.uppercase() }
    val backupRules = file("src/main/res/xml/backup_rules.xml")
    val extractionRules = file("src/main/res/xml/data_extraction_rules.xml")
    val audit = tasks.register("audit${name}Manifest") {
        inputs.file(manifest)
        inputs.files(backupRules, extractionRules)
        doLast {
            val factory = DocumentBuilderFactory.newInstance().apply {
                isNamespaceAware = true
                setFeature("http://apache.org/xml/features/disallow-doctype-decl", true)
            }
            val root = factory.newDocumentBuilder().parse(manifest.get().asFile).documentElement
            fun Element.android(key: String) = getAttributeNS("http://schemas.android.com/apk/res/android", key)
            fun Element.children() = (0 until childNodes.length).mapNotNull { childNodes.item(it) as? Element }
            val pkg = "app.halolang.mobile"
            check(root.getAttribute("package") == pkg)
            val versionCode = root.android("versionCode").toInt()
            check(versionCode > 0)
            val permissions = root.children().filter { it.tagName.startsWith("uses-permission") }
                .map { it.android("name") }.toSet()
            val allowed = setOf("INTERNET", "ACCESS_NETWORK_STATE", "CHANGE_NETWORK_STATE",
                "MODIFY_AUDIO_SETTINGS", "RECORD_AUDIO", "BLUETOOTH", "WAKE_LOCK")
                .map { "android.permission.$it" } + listOf("com.android.vending.BILLING",
                    "$pkg.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION")
            check((permissions - allowed.toSet()).isEmpty()) { "未確認の権限: ${permissions - allowed.toSet()}" }
            check("android.permission.INTERNET" in permissions && "android.permission.RECORD_AUDIO" in permissions)
            val app = root.children().single { it.tagName == "application" }
            check(app.android("allowBackup") == "true" && app.android("fullBackupContent") == "@xml/backup_rules" &&
                app.android("dataExtractionRules") == "@xml/data_extraction_rules")
            fun Element.checkExclusion() {
                check(children().any {
                    it.tagName == "exclude" && it.getAttribute("domain") == "sharedpref" &&
                        it.getAttribute("path") == "."
                }) { "$tagName で sharedpref のバックアップ除外が必要です。" }
            }
            val legacy = factory.newDocumentBuilder().parse(backupRules).documentElement
            check(legacy.tagName == "full-backup-content")
            legacy.checkExclusion()
            val rules = factory.newDocumentBuilder().parse(extractionRules).documentElement
            check(rules.tagName == "data-extraction-rules")
            for (mode in listOf("cloud-backup", "device-transfer")) {
                rules.children().single { it.tagName == mode }.checkExclusion()
            }
            if (name == "Release") {
                check(app.android("debuggable") in setOf("", "false") &&
                    app.android("usesCleartextTraffic") in setOf("", "false") &&
                    app.android("networkSecurityConfig").isEmpty()) {
                    "release のデバッグ設定・平文通信・独自CA設定を確認してください。"
                }
            }
            val exposed = app.children().filter { it.android("exported") == "true" }
            val launcher = exposed.single { it.tagName == "activity" && it.android("name") == "$pkg.MainActivity" }
            check(launcher.children().any { filter ->
                filter.tagName == "intent-filter" && filter.children().any {
                    it.tagName == "action" && it.android("name") == "android.intent.action.MAIN"
                } && filter.children().any {
                    it.tagName == "category" && it.android("name") == "android.intent.category.LAUNCHER"
                }
            }) { "MainActivity が起動入口になっていません。" }
            for (component in exposed) {
                val id = component.android("name")
                check((component.tagName == "activity" && id == "$pkg.MainActivity") ||
                    (component.tagName == "receiver" && id == "androidx.profileinstaller.ProfileInstallReceiver" &&
                        component.android("permission") == "android.permission.DUMP")) { "未確認の公開先: $id" }
            }
            logger.lifecycle("$name versionCode=$versionCode 公開先: ${exposed.map { it.android("name") }}")
            logger.lifecycle("統合Manifest権限: ${permissions.sorted()}")
        }
    }
    if (variant.name == "release") {
        tasks.matching { it.name == "bundleRelease" }.configureEach { dependsOn(audit) }
    }
}

flutter {
    source = "../.."
}

dependencies {
    // 匿名端末 ID を同一端末内の再インストール後も維持する（クラウドバックアップはしない）。
    implementation("com.google.android.gms:play-services-auth-blockstore:16.4.0")
    // 端末トークン発行時のアプリ真正性確認（classic リクエスト）。
    implementation("com.google.android.play:integrity:1.7.0")
}
