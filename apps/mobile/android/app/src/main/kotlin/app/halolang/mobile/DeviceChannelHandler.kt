package app.halolang.mobile

import android.content.Context
import com.google.android.gms.auth.blockstore.Blockstore
import com.google.android.gms.auth.blockstore.RetrieveBytesRequest
import com.google.android.gms.auth.blockstore.StoreBytesData
import com.google.android.gms.common.api.ApiException
import com.google.android.play.core.integrity.IntegrityManagerFactory
import com.google.android.play.core.integrity.IntegrityServiceException
import com.google.android.play.core.integrity.IntegrityTokenRequest
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel

/**
 * 匿名端末 ID（Block Store）・Play Integrity・バックアップ対象外ディレクトリを提供するチャネル。
 *
 * 端末 ID やトークンはログに出さない。エラーはコードだけを Dart 側へ返す。
 */
class DeviceChannelHandler(private val context: Context) : MethodChannel.MethodCallHandler {
    private var channel: MethodChannel? = null

    fun attach(messenger: BinaryMessenger) {
        channel = MethodChannel(messenger, CHANNEL_NAME).also {
            it.setMethodCallHandler(this)
        }
    }

    fun detach() {
        channel?.setMethodCallHandler(null)
        channel = null
    }

    override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "blockStoreRead" -> readBlockStore(result)
            "blockStoreWrite" -> writeBlockStore(call, result)
            "integrityToken" -> requestIntegrityToken(call, result)
            "noBackupDirectory" -> result.success(context.noBackupFilesDir.absolutePath)
            else -> result.notImplemented()
        }
    }

    private fun readBlockStore(result: MethodChannel.Result) {
        val request = RetrieveBytesRequest.Builder()
            .setKeys(listOf(BLOCK_STORE_KEY))
            .build()
        Blockstore.getClient(context).retrieveBytes(request)
            .addOnSuccessListener { response ->
                val bytes = response.blockstoreDataMap[BLOCK_STORE_KEY]?.bytes
                result.success(bytes?.toString(Charsets.UTF_8))
            }
            .addOnFailureListener { error ->
                result.error("block_store_read_failed", apiErrorCode(error), null)
            }
    }

    private fun writeBlockStore(call: MethodCall, result: MethodChannel.Result) {
        val value = call.argument<String>("value")
        if (value == null || value.length > 64) {
            result.error("invalid_argument", null, null)
            return
        }
        // クラウドへバックアップしない（同一端末内の再インストールでのみ復元する）。
        val data = StoreBytesData.Builder()
            .setKey(BLOCK_STORE_KEY)
            .setBytes(value.toByteArray(Charsets.UTF_8))
            .setShouldBackupToCloud(false)
            .build()
        Blockstore.getClient(context).storeBytes(data)
            .addOnSuccessListener { result.success(null) }
            .addOnFailureListener { error ->
                result.error("block_store_write_failed", apiErrorCode(error), null)
            }
    }

    private fun requestIntegrityToken(call: MethodCall, result: MethodChannel.Result) {
        val nonce = call.argument<String>("nonce")
        val projectNumber = call.argument<String>("cloudProjectNumber")?.toLongOrNull()
        if (nonce == null || !nonce.matches(NONCE_PATTERN) || projectNumber == null) {
            result.error("invalid_argument", null, null)
            return
        }
        val request = IntegrityTokenRequest.builder()
            .setNonce(nonce)
            .setCloudProjectNumber(projectNumber)
            .build()
        IntegrityManagerFactory.create(context).requestIntegrityToken(request)
            .addOnSuccessListener { response -> result.success(response.token()) }
            .addOnFailureListener { error ->
                val code = (error as? IntegrityServiceException)?.errorCode?.toString()
                result.error("integrity_failed", code, null)
            }
    }

    private fun apiErrorCode(error: Exception): String? =
        (error as? ApiException)?.statusCode?.toString()

    companion object {
        const val CHANNEL_NAME = "app.halolang.mobile/device"
        private const val BLOCK_STORE_KEY = "app.halolang.mobile.device_id.v1"
        private val NONCE_PATTERN = Regex("^[A-Za-z0-9_-]{16,500}$")
    }
}
