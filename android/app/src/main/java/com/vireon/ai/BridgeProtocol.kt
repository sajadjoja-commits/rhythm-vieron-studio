package com.vireon.ai

import android.app.Activity
import android.content.Context
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.os.StatFs
import androidx.core.view.WindowCompat
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap

/**
 * Vireon bridge protocol v2
 * =========================
 *
 * Shared constants and helpers for the JS <-> Kotlin contract. Kept in its own
 * file so the protocol can be versioned without touching media/export logic.
 */

const val BRIDGE_PROTOCOL_VERSION = 2
const val BRIDGE_IMPLEMENTATION_VERSION = "2.0"

/** Hard limit for one Base64 chunk sent from JS (2 MB raw ~= 2.7 MB base64). */
const val MAX_CHUNK_BASE64_CHARS = 8 * 1024 * 1024

/**
 * Structured bridge error. `code` is stable and machine-readable; `details`
 * is echoed back to JS as the error payload.
 */
class BridgeException(
    val code: String,
    message: String,
    val details: JSONObject? = null,
    val cancelled: Boolean = false
) : Exception(message)

/**
 * Builds the capability document consumed by
 * `src/core/platform/capabilities.ts`.
 *
 * Values are real device measurements; nothing is guessed. Features that are
 * not implemented (for example a native video encoder) are reported `false`.
 */
object CapabilityReporter {

    val PLUGINS: List<String> = listOf(
        "VireonNative",
        "VireonMedia",
        "VireonFilesystem",
        "VireonShare",
        "VireonBrowser",
        "VireonHaptics",
        "VireonApp",
        "VireonSystem",
        "VireonProjects",
        "VireonEditor",
        "VireonUpdate",
        "VireonAI"
    )

    fun describe(context: Context, freeStorageBytes: Long = freeBytes(context)): JSONObject {
        val activityManager =
            context.getSystemService(Context.ACTIVITY_SERVICE) as? android.app.ActivityManager
        val memoryInfo = android.app.ActivityManager.MemoryInfo()
        try {
            activityManager?.getMemoryInfo(memoryInfo)
        } catch (_: Exception) {
        }

        val stat = try {
            StatFs(context.filesDir.absolutePath)
        } catch (_: Exception) {
            null
        }

        val totalMb = memoryInfo.totalMem / (1024L * 1024L)
        val availableMb = memoryInfo.availMem / (1024L * 1024L)
        val memoryClassMb = activityManager?.memoryClass ?: 0

        val device = JSONObject()
            .put("abis", JSONArray(Build.SUPPORTED_ABIS.toList()))
            .put("cpuCores", Runtime.getRuntime().availableProcessors())
            .put("memoryClassMB", memoryClassMb)
            .put("totalMemoryMB", totalMb)
            .put("availableMemoryMB", availableMb)
            .put("performanceTier", performanceTier(totalMb, memoryClassMb))

        val storage = JSONObject()
            .put("freeBytes", freeStorageBytes)
            .put("totalBytes", stat?.totalBytes ?: 0L)
            .put("mediaStore", true)

        val media = JSONObject()
            .put("nativeMetadata", true)
            .put("nativeThumbnails", true)
            .put("nativeFastPathExport", true)
            // No native encoder/decoder pipeline is registered yet. Reporting
            // `false` keeps the shared engine on the proven web renderer.
            .put("nativeEncode", false)
            .put("webRender", true)

        // MediaPipe Tasks ships JNI libraries for ARM only. On an x86/x86_64
        // emulator the runtime cannot load, so the flag stays false and the
        // app falls back to the WebView pipeline instead of pretending.
        val armRuntime = Build.SUPPORTED_ABIS.any {
            it == "arm64-v8a" || it == "armeabi-v7a"
        }

        val ai = JSONObject()
            // VireonAI runs MediaPipe Tasks for Android (native, in-process).
            // Whisper and ONNX stay in the WebView workers and are not claimed
            // as native runtimes.
            .put("nativeRuntime", armRuntime && PLUGINS.contains("VireonAI"))
            .put("onnx", true)
            .put("mlkit", false)
            .put("mediapipe", armRuntime && PLUGINS.contains("VireonAI"))
            .put("whisperCpp", false)
            .put("webFallback", true)

        val system = JSONObject()
            .put("edgeToEdge", Build.VERSION.SDK_INT >= Build.VERSION_CODES.R)
            .put("systemBars", true)
            .put("deepLinks", true)
            .put("backgroundJobs", false)
            // Signed APK update through the system installer. This is not a
            // silent web-bundle swap: the user still confirms the install.
            .put("apkUpdater", PLUGINS.contains("VireonUpdate"))
            .put("notifications", true)
            .put("bundleOta", false)

        return JSONObject()
            .put("native", true)
            .put("platform", "android")
            .put("protocolVersion", BRIDGE_PROTOCOL_VERSION)
            .put("bridgeVersion", BRIDGE_IMPLEMENTATION_VERSION)
            .put("sdkInt", Build.VERSION.SDK_INT)
            .put("freeStorageBytes", freeStorageBytes)
            .put("plugins", JSONArray(PLUGINS))
            .put(
                "capabilities",
                JSONObject()
                    .put("device", device)
                    .put("storage", storage)
                    .put("media", media)
                    .put("ai", ai)
                    .put("system", system)
            )
    }

    private fun freeBytes(context: Context): Long = try {
        StatFs(context.filesDir.absolutePath).availableBytes
    } catch (_: Exception) {
        0L
    }

    private fun performanceTier(totalMb: Long, memoryClassMb: Int): String {
        val cores = Runtime.getRuntime().availableProcessors()
        // Some emulators report 0 for totalMem; fall back to the app heap class.
        val effectiveMb = if (totalMb > 0) totalMb else memoryClassMb.toLong() * 4
        return when {
            effectiveMb >= 10_000 && cores >= 8 -> "flagship"
            effectiveMb >= 6_000 && cores >= 6 -> "high"
            effectiveMb >= 3_000 && cores >= 4 -> "medium"
            effectiveMb > 0 -> "low"
            else -> "unknown"
        }
    }
}

/**
 * Tracks cancellable long-running work and emits `operationProgress` events.
 *
 * JS passes an `operationId`; the registry guarantees that:
 *  - cancellation is only acknowledged for work that is actually running,
 *  - progress events are dropped for finished/cancelled operations,
 *  - a cancelled operation stays flagged until it stops itself.
 */
class OperationRegistry(private val emit: (JSONObject) -> Unit) {

    private val active = ConcurrentHashMap<String, Boolean>()
    private val cancelled = ConcurrentHashMap.newKeySet<String>()
    private val lastEmitAt = ConcurrentHashMap<String, Long>()

    fun begin(operationId: String) {
        if (operationId.isBlank()) return
        cancelled.remove(operationId)
        active[operationId] = true
        lastEmitAt.remove(operationId)
    }

    fun isActive(operationId: String): Boolean = active.containsKey(operationId)

    fun isCancelled(operationId: String): Boolean =
        operationId.isNotBlank() && cancelled.contains(operationId)

    /** Returns true only when a live operation was actually cancelled. */
    fun cancel(operationId: String): Boolean {
        if (operationId.isBlank() || active.remove(operationId) == null) return false
        cancelled.add(operationId)
        return true
    }

    fun finish(operationId: String) {
        if (operationId.isBlank()) return
        active.remove(operationId)
        cancelled.remove(operationId)
        lastEmitAt.remove(operationId)
    }

    fun throwIfCancelled(operationId: String) {
        if (isCancelled(operationId)) {
            throw BridgeException(
                "CANCELLED",
                "Operation cancelled by the user",
                JSONObject().put("cancelled", true),
                cancelled = true
            )
        }
    }

    /**
     * Emit progress at a bounded rate (default 10 Hz) so a fast remux does not
     * flood the WebView main thread.
     */
    fun progress(
        operationId: String,
        processed: Long,
        total: Long,
        stage: String,
        minIntervalMs: Long = 100L
    ) {
        if (operationId.isBlank() || !isActive(operationId)) return
        val now = System.currentTimeMillis()
        val last = lastEmitAt[operationId] ?: 0L
        if (now - last < minIntervalMs) return
        lastEmitAt[operationId] = now
        val ratio = if (total > 0) (processed.toDouble() / total.toDouble()).coerceIn(0.0, 1.0) else -1.0
        emit(
            JSONObject()
                .put("operationId", operationId)
                .put("processed", processed)
                .put("total", total)
                .put("ratio", if (ratio >= 0) ratio else JSONObject.NULL)
                .put("stage", stage)
        )
    }
}

/**
 * Applies native system-bar styling requested by the shared UI layer.
 * Runs on the main thread (callers post it there).
 */
object SystemBarController {
    fun apply(activity: Activity, args: JSONObject) {
        try {
            val window = activity.window
            val statusColor = parseColor(args.optString("statusBarColor", ""), null)
            val navColor = parseColor(args.optString("navigationBarColor", ""), null)
            if (statusColor != null) window.statusBarColor = statusColor
            if (navColor != null) window.navigationBarColor = navColor
            val lightIcons = args.optBoolean("lightIcons", false)
            val controller = WindowCompat.getInsetsController(window, window.decorView)
            controller.isAppearanceLightStatusBars = lightIcons
            controller.isAppearanceLightNavigationBars = lightIcons
        } catch (_: Exception) {
        }
    }

    private fun parseColor(value: String, fallback: Int?): Int? {
        if (value.isBlank()) return fallback
        return try {
            Color.parseColor(value)
        } catch (_: Exception) {
            fallback
        }
    }
}

/** Live network state used by AI runtime / download decisions. */
object NetworkReporter {
    fun describe(context: Context): JSONObject {
        return try {
            val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                ?: return JSONObject().put("connected", false).put("type", "unknown")
            val network = cm.activeNetwork ?: return JSONObject().put("connected", false).put("type", "none")
            val caps = cm.getNetworkCapabilities(network)
                ?: return JSONObject().put("connected", false).put("type", "none")
            val type = when {
                caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
                caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
                caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
                else -> "other"
            }
            JSONObject()
                .put("connected", true)
                .put("type", type)
                .put("metered", !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED))
                .put("unmetered", caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED))
        } catch (e: Exception) {
            JSONObject().put("connected", false).put("type", "unknown").put("error", e.message)
        }
    }
}
