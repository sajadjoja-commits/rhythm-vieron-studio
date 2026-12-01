package com.vireon.ai

import android.content.Context
import android.webkit.MimeTypeMap
import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader
import java.io.File
import java.io.FileInputStream
import java.io.FileNotFoundException
import java.io.InputStream

/**
 * Serves the bundled web application (android/app/src/main/assets/public) from
 * the secure virtual origin https://appassets.androidplatform.net/.
 *
 * Using a real https origin (instead of file://) is required for:
 *  - Secure context APIs: WebCodecs, WebAssembly, OPFS, IndexedDB
 *  - Fetch() of local model / wasm files without CORS surprises
 *  - A stable origin for the PWA manifest and localStorage
 */
class VireonAssetHandler(private val context: Context) : WebViewAssetLoader.PathHandler {

    override fun handle(path: String): WebResourceResponse? {
        val clean = path.trimStart('/')
        if (clean.contains("..")) return null

        val direct = "public/$clean"
        if (assetExists(direct)) return openAsset(direct)

        // SPA fallback: any extension-less route gets index.html
        val lastSegment = clean.substringAfterLast('/', "")
        if (!lastSegment.contains('.')) return openAsset("public/index.html")

        return null
    }

    private fun assetExists(assetPath: String): Boolean = try {
        context.assets.open(assetPath).close()
        true
    } catch (_: Exception) {
        false
    }

    private fun openAsset(assetPath: String): WebResourceResponse? = try {
        val stream: InputStream = context.assets.open(assetPath)
        val headers = HashMap<String, String>()
        headers["Cache-Control"] = "no-cache"
        headers["X-Content-Type-Options"] = "nosniff"
        WebResourceResponse(mimeTypeFor(assetPath), "UTF-8", 200, "OK", headers, stream)
    } catch (_: FileNotFoundException) {
        null
    } catch (_: Exception) {
        null
    }

    companion object {
        private val mimeOverrides = mapOf(
            "js" to "text/javascript",
            "mjs" to "text/javascript",
            "wasm" to "application/wasm",
            "onnx" to "application/octet-stream",
            "task" to "application/octet-stream",
            "tflite" to "application/octet-stream",
            "json" to "application/json",
            "webmanifest" to "application/manifest+json",
            "css" to "text/css",
            "html" to "text/html",
            "svg" to "image/svg+xml",
            "woff2" to "font/woff2",
            "woff" to "font/woff",
            "ttf" to "font/ttf",
            "map" to "application/json"
        )

        fun mimeTypeFor(path: String): String {
            val ext = path.substringAfterLast('.', "").lowercase()
            mimeOverrides[ext]?.let { return it }
            return MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext)
                ?: "application/octet-stream"
        }
    }
}

/**
 * Serves a directory from the app's private storage so that the WebView can
 * fetch() native files (picked media, AI outputs, thumbnails) over https.
 */
class VireonDirectoryHandler(private val baseDir: File) : WebViewAssetLoader.PathHandler {

    override fun handle(path: String): WebResourceResponse? {
        val clean = path.trimStart('/')
        if (clean.isEmpty() || clean.contains("..")) return null

        val target = File(baseDir, clean)
        if (!target.exists() || !target.isFile) return null

        // Guard against directory traversal after canonicalisation.
        val canonicalBase = baseDir.canonicalPath + File.separator
        if (!target.canonicalPath.startsWith(canonicalBase)) return null

        return try {
            val stream = FileInputStream(target)
            val length = target.length()
            val headers = HashMap<String, String>()
            headers["Content-Length"] = length.toString()
            headers["Cache-Control"] = "no-cache"
            headers["Accept-Ranges"] = "bytes"
            WebResourceResponse(VireonAssetHandler.mimeTypeFor(target.name), null, 200, "OK", headers, stream)
        } catch (_: Exception) {
            null
        }
    }
}
