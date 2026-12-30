package com.vireon.ai

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/**
 * Free, self-hosted APK updater.
 *
 * Hosting is a plain HTTPS JSON manifest + the signed APK, both attached to a
 * public GitHub Release (no account plan, no OTA service, no signing server).
 *
 * Safety rules enforced here, not in the web layer:
 *  - the manifest must be HTTPS and carry a 64-char SHA-256 and an apkUrl;
 *  - the download is re-hashed while streaming and rejected on mismatch;
 *  - the archive must be the same package id as the installed app;
 *  - the archive signer must match the installed signer, otherwise Android
 *    would refuse the update anyway and we fail with a readable reason;
 *  - installation is handed to the system installer, so a broken download can
 *    never brick or replace the running app.
 */
class ApkUpdateManager(
    private val context: Context,
    private val operations: OperationRegistry
) {

    private val updateDir: File = File(context.cacheDir, "vireon-updates").apply { mkdirs() }
    private val userAgent = "VIERON-Updater/${BuildConfig.VERSION_NAME} (Android ${Build.VERSION.SDK_INT})"

    /**
     * SHA-256 of the currently installed base APK. Used for in-place ("minor")
     * updates: the publisher keeps the same versionCode and replaces the APK
     * on the existing release, so the manifest hash differs from what is
     * installed and the app can offer the refreshed build honestly.
     */
    private val installedApkSha256: String? by lazy {
        try {
            val sourcePath = context.applicationInfo.sourceDir ?: return@lazy null
            val apkFile = File(sourcePath)
            if (!apkFile.isFile) return@lazy null
            val digest = MessageDigest.getInstance("SHA-256")
            apkFile.inputStream().use { input ->
                val buffer = ByteArray(64 * 1024)
                while (true) {
                    val read = input.read(buffer)
                    if (read <= 0) break
                    digest.update(buffer, 0, read)
                }
            }
            digest.digest().joinToString("") { "%02x".format(it) }
        } catch (_: Exception) {
            null
        }
    }

    fun describe(): JSONObject {
        val pending = JSONArray()
        updateDir.listFiles()?.forEach { file ->
            if (file.isFile && file.name.endsWith(".apk")) {
                pending.put(
                    JSONObject()
                        .put("name", file.name)
                        .put("path", file.absolutePath)
                        .put("bytes", file.length())
                )
            }
        }
        return JSONObject()
            .put("supported", true)
            .put("packageName", context.packageName)
            .put("versionName", BuildConfig.VERSION_NAME)
            .put("versionCode", BuildConfig.VERSION_CODE)
            .put("canInstallPackages", canInstallPackages())
            .put("needsInstallPermission", needsInstallPermission())
            .put("notificationsAllowed", notificationsAllowed())
            .put("sdkInt", Build.VERSION.SDK_INT)
            .put("pending", pending)
    }

    /**
     * Fetch and validate an update manifest, then compare it with this build.
     *
     * Returns `available=false` for a well-formed manifest that is not newer,
     * and throws a coded [BridgeException] for a malformed or unreachable one,
     * so the UI can explain the difference between "up to date" and "broken".
     */
    fun check(manifestUrl: String): JSONObject {
        val url = manifestUrl.trim()
        if (url.isBlank()) {
            throw BridgeException("UPDATE_BAD_MANIFEST", "Manifest URL is empty")
        }
        if (!url.startsWith("https://")) {
            throw BridgeException("UPDATE_INSECURE_MANIFEST", "Update manifest must use HTTPS")
        }

        val body = httpGet(url)
        val manifest = try {
            JSONObject(body)
        } catch (_: Exception) {
            throw BridgeException("UPDATE_BAD_MANIFEST", "Update manifest is not valid JSON")
        }

        val versionCode = manifest.optLong("versionCode", 0L)
        if (versionCode <= 0L) {
            throw BridgeException("UPDATE_BAD_MANIFEST", "Update manifest is missing versionCode")
        }
        val versionName = manifest.optString("versionName").ifBlank { versionCode.toString() }
        val apkUrl = manifest.optString("apkUrl")
        if (apkUrl.isBlank() || !apkUrl.startsWith("https://")) {
            throw BridgeException("UPDATE_BAD_MANIFEST", "Update manifest is missing an HTTPS apkUrl")
        }
        val checksum = manifest.optString("sha256").trim().lowercase()
        if (!checksum.matches(Regex("^[0-9a-f]{64}$"))) {
            throw BridgeException("UPDATE_BAD_MANIFEST", "Update manifest sha256 must be 64 hex characters")
        }

        val minSdk = manifest.optInt("minSdk", 0)
        val supportedSdk = minSdk <= 0 || Build.VERSION.SDK_INT >= minSdk
        val releaseKind = manifest.optString("releaseKind", "major").trim().lowercase().let {
            if (it == "minor" || it == "in-place" || it == "inplace") "minor" else "major"
        }
        val newer = versionCode > BuildConfig.VERSION_CODE
        // Policy: big changes ship as a new version (versionCode > installed).
        // Small changes update the existing version in place: same versionCode,
        // releaseKind "minor" and a different APK hash than the installed one.
        val inPlace = !newer &&
            releaseKind == "minor" &&
            versionCode == BuildConfig.VERSION_CODE.toLong() &&
            installedApkSha256 != null &&
            installedApkSha256 != checksum

        return JSONObject()
            .put("available", (newer || inPlace) && supportedSdk)
            .put("releaseKind", releaseKind)
            .put("inPlace", inPlace)
            .put("supportedSdk", supportedSdk)
            .put("currentVersionName", BuildConfig.VERSION_NAME)
            .put("currentVersionCode", BuildConfig.VERSION_CODE)
            .put("versionName", versionName)
            .put("versionCode", versionCode)
            .put("apkUrl", apkUrl)
            .put("sha256", checksum)
            .put("sizeBytes", manifest.optLong("sizeBytes", 0L))
            .put("minSdk", minSdk)
            .put("critical", manifest.optBoolean("critical", false))
            .put("publishedAt", manifest.optString("publishedAt"))
            .put("notesAr", manifest.optString("notesAr"))
            .put("notesEn", manifest.optString("notesEn"))
            .put("packageName", context.packageName)
    }

    /**
     * Stream the APK into the app cache, hashing as it goes.
     *
     * No whole file is held in memory, so a 200 MB APK costs the same as a
     * 20 MB one, and the operation is cancellable through the shared registry.
     */
    fun download(args: JSONObject, operationId: String): JSONObject {
        val url = args.optString("apkUrl").trim()
        val expected = args.optString("sha256").trim().lowercase()
        val versionName = args.optString("versionName").ifBlank { "update" }
        val expectedBytes = args.optLong("sizeBytes", 0L)

        if (!url.startsWith("https://")) {
            throw BridgeException("UPDATE_INSECURE_BUNDLE", "APK URL must use HTTPS")
        }
        if (!expected.matches(Regex("^[0-9a-f]{64}$"))) {
            throw BridgeException("UPDATE_BAD_ARGS", "A 64-character sha256 is required")
        }

        val safeName = versionName.replace(Regex("[^A-Za-z0-9._-]"), "_")
        val target = File(updateDir, "VIERON-$safeName.apk")
        if (target.exists() && !target.delete()) {
            throw BridgeException("UPDATE_STAGING_FAILED", "Could not replace a previous download")
        }

        val freeBytes = updateDir.usableSpace
        if (expectedBytes > 0 && freeBytes in 1 until expectedBytes) {
            throw BridgeException(
                "UPDATE_NO_SPACE",
                "Not enough free storage for the update",
                JSONObject().put("requiredBytes", expectedBytes).put("freeBytes", freeBytes)
            )
        }

        val connection = (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 20_000
            readTimeout = 60_000
            instanceFollowRedirects = true
            useCaches = false
            setRequestProperty("User-Agent", userAgent)
            setRequestProperty("Accept", "application/vnd.android.package-archive,application/octet-stream")
        }

        try {
            val status = connection.responseCode
            if (status !in 200..299) {
                throw BridgeException("UPDATE_DOWNLOAD_FAILED", "APK download failed with HTTP $status")
            }
            val total = if (connection.contentLengthLong > 0) connection.contentLengthLong else expectedBytes
            val digest = MessageDigest.getInstance("SHA-256")
            var written = 0L

            BufferedInputStream(connection.inputStream, 64 * 1024).use { input ->
                FileOutputStream(target).use { output ->
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        operations.throwIfCancelled(operationId)
                        val read = input.read(buffer)
                        if (read <= 0) break
                        output.write(buffer, 0, read)
                        digest.update(buffer, 0, read)
                        written += read
                        operations.progress(operationId, written, total, "download")
                    }
                    output.flush()
                }
            }

            operations.throwIfCancelled(operationId)

            if (written == 0L) {
                target.delete()
                throw BridgeException("UPDATE_DOWNLOAD_FAILED", "The update download was empty")
            }

            val actual = digest.digest().joinToString("") { "%02x".format(it) }
            if (actual != expected) {
                target.delete()
                throw BridgeException(
                    "UPDATE_CHECKSUM_MISMATCH",
                    "Downloaded APK does not match the published checksum",
                    JSONObject().put("expected", expected).put("actual", actual)
                )
            }

            verifyArchive(target)

            operations.progress(operationId, written, written, "verified")
            return JSONObject()
                .put("success", true)
                .put("path", target.absolutePath)
                .put("bytes", written)
                .put("sha256", actual)
                .put("versionName", versionName)
        } catch (e: BridgeException) {
            throw e
        } catch (e: Exception) {
            target.delete()
            throw BridgeException("UPDATE_DOWNLOAD_FAILED", e.message ?: "APK download failed")
        } finally {
            try {
                connection.disconnect()
            } catch (_: Exception) {
            }
        }
    }

    /**
     * Hand a verified APK to the system installer.
     *
     * `needsPermission=true` means the user must allow "install unknown apps"
     * for VIERON first; the web layer then calls [openInstallSettings].
     */
    fun install(path: String): JSONObject {
        val file = resolveUpdateFile(path)
        if (!file.exists()) {
            throw BridgeException("UPDATE_NOT_DOWNLOADED", "The downloaded update is no longer on disk")
        }
        if (!canInstallPackages()) {
            return JSONObject().put("started", false).put("needsPermission", true)
        }

        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }

        return try {
            context.startActivity(intent)
            JSONObject().put("started", true).put("needsPermission", false)
        } catch (_: Exception) {
            throw BridgeException(
                "UPDATE_INSTALL_UNAVAILABLE",
                "No system installer accepted the update package"
            )
        }
    }

    /** Opens the per-app "install unknown apps" switch (Android 8+). */
    fun openInstallSettings(): JSONObject {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return JSONObject().put("opened", false)
        }
        val intent = Intent(
            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
            Uri.parse("package:${context.packageName}")
        ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        return try {
            context.startActivity(intent)
            JSONObject().put("opened", true)
        } catch (_: Exception) {
            JSONObject().put("opened", false)
        }
    }

    /**
     * Posts a local system notification in the dedicated update channel.
     *
     * Used for "update available / ready to install / app updated" notices.
     * Nothing is scheduled or pushed remotely. On Android 13+ the permission
     * check happens before posting so we can honestly report it to the UI.
     */
    fun notify(args: JSONObject): JSONObject {
        val title = args.optString("title").ifBlank { "VIERON" }
        val body = args.optString("body")
        val tag = args.optString("tag").ifBlank { "vireon-update" }
        if (!notificationsAllowed()) {
            return JSONObject().put("shown", false).put("needsPermission", true)
        }
        return try {
            ensureNotificationChannel()
            val intent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            val pendingFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            } else {
                PendingIntent.FLAG_UPDATE_CURRENT
            }
            val pendingIntent = PendingIntent.getActivity(context, tag.hashCode(), intent, pendingFlags)
            val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Notification.Builder(context, UPDATE_CHANNEL_ID)
            } else {
                Notification.Builder(context)
            }
            val icon = if (context.applicationInfo.icon != 0) {
                context.applicationInfo.icon
            } else {
                android.R.drawable.ic_dialog_info
            }
            val notification = builder
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(Notification.BigTextStyle().bigText(body))
                .setSmallIcon(icon)
                .setContentIntent(pendingIntent)
                .setAutoCancel(true)
                .build()
            val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            manager.notify(tag, UPDATE_NOTIFICATION_ID, notification)
            JSONObject().put("shown", true).put("needsPermission", false)
        } catch (_: Exception) {
            JSONObject().put("shown", false).put("needsPermission", false)
        }
    }

    /** Creates the local notification channel idempotently (safe to call at startup). */
    fun ensureChannel(): JSONObject {
        return try {
            ensureNotificationChannel()
            JSONObject().put("success", true).put("created", true)
        } catch (_: Exception) {
            JSONObject().put("success", false).put("created", false)
        }
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val channel = NotificationChannel(
                UPDATE_CHANNEL_ID,
                "VIERON updates",
                NotificationManager.IMPORTANCE_DEFAULT
            ).apply {
                description = "Update availability and download status"
            }
            manager.createNotificationChannel(channel)
        }
    }

    /** Deletes staged downloads. Called after a successful install or by the user. */
    fun clear(): JSONObject {
        var removed = 0
        updateDir.listFiles()?.forEach { file ->
            if (file.isFile && file.delete()) removed++
        }
        return JSONObject().put("removed", removed)
    }

    private fun resolveUpdateFile(path: String): File {
        val file = File(path)
        val canonical = try {
            file.canonicalFile
        } catch (_: Exception) {
            file
        }
        val root = try {
            updateDir.canonicalPath
        } catch (_: Exception) {
            updateDir.absolutePath
        }
        if (!canonical.path.startsWith(root)) {
            throw BridgeException("UPDATE_BAD_ARGS", "Update path is outside the staging directory")
        }
        if (!canonical.name.endsWith(".apk")) {
            throw BridgeException("UPDATE_BAD_ARGS", "Update file must be an .apk")
        }
        return canonical
    }

    /**
     * Confirms the staged archive is really ours before the system installer
     * ever sees it: same package id, same signing certificate.
     */
    private fun verifyArchive(file: File) {
        val manager = context.packageManager

        @Suppress("DEPRECATION")
        val archive = manager.getPackageArchiveInfo(file.absolutePath, PackageManager.GET_SIGNATURES)
            ?: throw failAndDelete(file, "UPDATE_NOT_AN_APK", "Downloaded file is not a readable APK")

        if (archive.packageName != context.packageName) {
            throw failAndDelete(
                file,
                "UPDATE_PACKAGE_MISMATCH",
                "Downloaded APK belongs to ${archive.packageName}, not ${context.packageName}"
            )
        }

        @Suppress("DEPRECATION")
        val installed = manager.getPackageInfo(context.packageName, PackageManager.GET_SIGNATURES)

        @Suppress("DEPRECATION")
        val archiveSigner = archive.signatures?.firstOrNull()?.toByteArray()
        @Suppress("DEPRECATION")
        val installedSigner = installed.signatures?.firstOrNull()?.toByteArray()

        if (archiveSigner == null || installedSigner == null) {
            throw failAndDelete(file, "UPDATE_UNSIGNED_APK", "Update APK has no verifiable signing certificate")
        }
        if (!archiveSigner.contentEquals(installedSigner)) {
            throw failAndDelete(
                file,
                "UPDATE_SIGNATURE_MISMATCH",
                "Update APK is signed with a different key than the installed app"
            )
        }
    }

    private fun failAndDelete(file: File, code: String, message: String): BridgeException {
        file.delete()
        return BridgeException(code, message)
    }

    private fun canInstallPackages(): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.O || context.packageManager.canRequestPackageInstalls()

    private fun needsInstallPermission(): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()

    private fun notificationsAllowed(): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED

    companion object {
        private const val UPDATE_CHANNEL_ID = "vireon_updates"
        private const val UPDATE_NOTIFICATION_ID = 4107
    }

    private fun httpGet(url: String): String {
        val connection = (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 15_000
            readTimeout = 20_000
            instanceFollowRedirects = true
            useCaches = false
            setRequestProperty("User-Agent", userAgent)
            setRequestProperty("Accept", "application/json")
            setRequestProperty("Cache-Control", "no-cache")
        }
        try {
            val status = connection.responseCode
            if (status !in 200..299) {
                throw BridgeException("UPDATE_MANIFEST_UNAVAILABLE", "Update manifest returned HTTP $status")
            }
            val body = connection.inputStream.bufferedReader().use { it.readText() }
            if (body.length > 64 * 1024) {
                throw BridgeException("UPDATE_BAD_MANIFEST", "Update manifest is unexpectedly large")
            }
            return body
        } catch (e: BridgeException) {
            throw e
        } catch (e: Exception) {
            throw BridgeException("UPDATE_MANIFEST_UNAVAILABLE", e.message ?: "Update manifest is unreachable")
        } finally {
            try {
                connection.disconnect()
            } catch (_: Exception) {
            }
        }
    }
}
