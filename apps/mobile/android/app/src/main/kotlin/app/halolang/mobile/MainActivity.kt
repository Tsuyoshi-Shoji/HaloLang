package app.halolang.mobile

import android.content.res.AssetManager
import android.util.Log
import io.flutter.FlutterInjector
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import io.flutter.plugin.common.StandardMethodCodec
import java.io.IOException
import java.io.InputStream

class MainActivity : FlutterActivity() {
    private val streams = mutableMapOf<Int, InputStream>()
    private var nextHandle = 0
    private var channel: MethodChannel? = null
    private var deviceChannel: DeviceChannelHandler? = null

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        val messenger = flutterEngine.dartExecutor.binaryMessenger
        deviceChannel = DeviceChannelHandler(applicationContext).also { it.attach(messenger) }
        val assetChannel = MethodChannel(
            messenger,
            "app.halolang.mobile/voice_assets",
            StandardMethodCodec.INSTANCE,
            messenger.makeBackgroundTaskQueue(),
        )
        channel = assetChannel
        assetChannel.setMethodCallHandler { call, result ->
            synchronized(streams) {
                try {
                    when (call.method) {
                        "open" -> {
                            val path = call.argument<String>("path")
                            if (path == null || !validAssetPath(path) || streams.size >= 4) {
                                result.error("invalid_asset", "音声アセットの指定が不正です。", null)
                            } else {
                                val key = FlutterInjector.instance().flutterLoader()
                                    .getLookupKeyForAsset(path)
                                val stream = assets.open(key, AssetManager.ACCESS_STREAMING)
                                val handle = nextHandle++
                                streams[handle] = stream
                                result.success(handle)
                            }
                        }
                        "read" -> {
                            val handle = call.argument<Int>("handle")
                            val stream = if (handle == null) null else streams[handle]
                            if (stream == null) {
                                result.error("invalid_handle", "音声アセットが開かれていません。", null)
                            } else {
                                val bytes = ByteArray(65536)
                                val length = stream.read(bytes)
                                result.success(if (length < 0) ByteArray(0) else bytes.copyOf(length))
                            }
                        }
                        "close" -> {
                            val handle = call.argument<Int>("handle")
                            val stream = if (handle == null) null else streams.remove(handle)
                            if (stream == null) {
                                result.error("invalid_handle", "音声アセットが開かれていません。", null)
                            } else {
                                stream.close()
                                result.success(null)
                            }
                        }
                        else -> result.notImplemented()
                    }
                } catch (_: IOException) {
                    result.error("asset_io", "音声アセットの読み込みに失敗しました。", null)
                }
            }
        }
    }

    override fun cleanUpFlutterEngine(flutterEngine: FlutterEngine) {
        channel?.setMethodCallHandler(null)
        channel = null
        deviceChannel?.detach()
        deviceChannel = null
        synchronized(streams) {
            for (stream in streams.values) {
                try {
                    stream.close()
                } catch (_: IOException) {
                    Log.e("HaloLang", "音声アセットを閉じられませんでした。")
                }
            }
            streams.clear()
        }
        super.cleanUpFlutterEngine(flutterEngine)
    }

    private fun validAssetPath(path: String): Boolean {
        val prefix = "assets/voice_models/"
        if (!path.startsWith(prefix) || path.length > 300) return false
        return path.removePrefix(prefix).split('/').all {
            it != "." && it != ".." && it.matches(Regex("[a-z0-9][a-z0-9_.-]{0,127}"))
        }
    }
}
