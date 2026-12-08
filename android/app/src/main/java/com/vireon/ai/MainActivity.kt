package com.vireon.ai

import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Environment
import android.webkit.CookieManager
import android.webkit.URLUtil
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import com.getcapacitor.BridgeActivity

/**
 * Capacitor container for the VIERON web application.
 *
 * There is deliberately no native UI here: the product is the web editor and
 * the container only supplies system integration (media picker, gallery saves,
 * sharing, downloads, deep links and hardware back). Capacitor serves the
 * bundle from its own secure local origin, so Web Workers, WASM and IndexedDB
 * behave exactly as they do on the web.
 */
class MainActivity : BridgeActivity() {

    private var vireonBridge: VireonBridge? = null
    private var pendingPickerRequestId: Long = -1L

    private val singleDocumentPicker =
        registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
            finishPicker(if (uri != null) listOf(uri) else emptyList())
        }

    private val multipleDocumentPicker =
        registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
            finishPicker(uris)
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        // Must run before super.onCreate so Capacitor includes the plugin while
        // it builds the bridge; the plugin attaches VireonNative before the
        // first page load.
        registerPlugin(VireonBridgePlugin::class.java)
        super.onCreate(savedInstanceState)

        installDownloadHandler()
        installBackNavigation()
        handleIntent(intent)
    }

    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    override fun onDestroy() {
        // Release native MediaPipe task instances so the next launch starts clean.
        vireonBridge?.releaseNativeAI()
        vireonBridge = null
        super.onDestroy()
    }

    /** Called by [VireonBridgePlugin] during bridge construction. */
    fun attachVireonBridge(bridge: VireonBridge) {
        vireonBridge = bridge
    }

    /** Opens the system document picker for the media plugin. */
    fun launchMediaPicker(type: String, multiple: Boolean, requestId: Long) {
        pendingPickerRequestId = requestId
        val mimeTypes = when (type) {
            "image" -> arrayOf("image/*")
            "video" -> arrayOf("video/*")
            "audio" -> arrayOf("audio/*")
            else -> arrayOf("image/*", "video/*", "audio/*")
        }
        try {
            if (multiple) {
                multipleDocumentPicker.launch(mimeTypes)
            } else {
                singleDocumentPicker.launch(mimeTypes)
            }
        } catch (_: Exception) {
            pendingPickerRequestId = -1L
            vireonBridge?.completePicker(requestId, emptyList())
        }
    }

    private fun finishPicker(uris: List<Uri>) {
        val requestId = pendingPickerRequestId
        pendingPickerRequestId = -1L
        if (requestId >= 0) {
            vireonBridge?.completePicker(requestId, uris)
        }
    }

    private fun handleIntent(intent: Intent?) {
        val data = intent?.data ?: return
        if (data.scheme.equals("vireon", ignoreCase = true)) {
            vireonBridge?.notifyDeepLink(data.toString())
        }
    }

    private fun installBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val webView = bridge?.webView
                if (webView != null && webView.canGoBack()) {
                    webView.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })
    }

    /**
     * Blob/data exports are streamed to MediaStore through the JS bridge, so
     * those URLs must not be handed to DownloadManager. Plain http(s) files
     * (for example a shared SRT/JSON link) still work.
     */
    private fun installDownloadHandler() {
        bridge?.webView?.setDownloadListener { url, userAgent, contentDisposition, mimetype, _ ->
            if (url.startsWith("blob:") || url.startsWith("data:")) return@setDownloadListener
            try {
                val fileName = URLUtil.guessFileName(url, contentDisposition, mimetype)
                val request = DownloadManager.Request(Uri.parse(url)).apply {
                    setMimeType(mimetype)
                    addRequestHeader("User-Agent", userAgent)
                    addRequestHeader(
                        "Cookie",
                        CookieManager.getInstance().getCookie(url).orEmpty()
                    )
                    setTitle(fileName)
                    setNotificationVisibility(
                        DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED
                    )
                    setDestinationInExternalPublicDir(
                        Environment.DIRECTORY_DOWNLOADS,
                        "VireonAI/$fileName"
                    )
                }
                val manager = getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
                manager.enqueue(request)
                Toast.makeText(this, "بدء تنزيل الملف…", Toast.LENGTH_SHORT).show()
            } catch (error: Exception) {
                Toast.makeText(
                    this,
                    "تعذر بدء التنزيل: ${error.message}",
                    Toast.LENGTH_LONG
                ).show()
            }
        }
    }
}
