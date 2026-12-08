package com.vireon.ai

import android.app.ActivityManager
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.framework.image.ByteBufferExtractor
import com.google.mediapipe.framework.image.MPImage
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.facedetector.FaceDetector
import com.google.mediapipe.tasks.vision.imagesegmenter.ImageSegmenter
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.nio.ByteOrder

/**
 * VireonAI — native on-device vision runtime
 * ==========================================
 *
 * Runs the exact models that the WebView used to run through
 * `@mediapipe/tasks-vision` (WASM), but inside the app process with Google
 * MediaPipe Tasks for Android. The models ship in the APK under
 * `assets/public/models/mediapipe`, so nothing is downloaded and
 * nothing leaves the device.
 *
 * What is real here:
 *  - `removeBackground` decodes the user's image, runs ImageSegmenter
 *    (selfie → DeepLabV3 fallback for non-portrait subjects), extracts the
 *    float32 confidence mask, refines it, composites real alpha and writes a
 *    transparent PNG.
 *  - `detectFaces` runs BlazeFace and returns pixel-space boxes.
 *  - `getCapabilities` measures the device and reports which runtimes are
 *    actually loadable. It never claims a runtime that is not present.
 *
 * Not implemented here (and therefore reported false): native Whisper STT and
 * native ONNX Runtime. Those keep running in the WebView workers.
 */
class NativeVisionEngine(
    private val context: Context,
    private val operations: OperationRegistry
) {

    private val outDir = File(context.cacheDir, "vireon-ai").apply { mkdirs() }

    private val selfieModel = "public/models/mediapipe/selfie_segmenter.tflite"
    private val deeplabModel = "public/models/mediapipe/deeplab_v3.tflite"
    private val faceModel = "public/models/mediapipe/blaze_face_short_range.tflite"

    // MediaPipe task instances are expensive to build and are not thread-safe.
    @Volatile
    private var selfieSegmenter: ImageSegmenter? = null

    @Volatile
    private var deeplabSegmenter: ImageSegmenter? = null

    @Volatile
    private var faceDetector: FaceDetector? = null

    private val inferenceLock = Any()

    /** Cached ABI/runtime probe so capabilities are cheap to read. */
    private val runtimeLoadable: Boolean by lazy { probeRuntime() }

    /* ------------------------------------------------------------------ */
    /* Capabilities                                                        */
    /* ------------------------------------------------------------------ */

    fun capabilities(): JSONObject {
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
        val memInfo = ActivityManager.MemoryInfo()
        try {
            am?.getMemoryInfo(memInfo)
        } catch (_: Exception) {
        }
        val totalMb = memInfo.totalMem / (1024L * 1024L)
        val availableMb = memInfo.availMem / (1024L * 1024L)
        val memoryClass = am?.memoryClass ?: 0
        val arm64 = Build.SUPPORTED_64_BIT_ABIS.any { it == "arm64-v8a" }
        val mediapipe = runtimeLoadable && assetExists(selfieModel)

        val runtimes = JSONObject()
            .put("whisperCpp", false)
            // This runtime is MediaPipe, not ML Kit. Reporting mlkit=true here
            // would be a lie; the UI reads `mediapipe` instead.
            .put("mlkitSubjectSegmentation", false)
            .put("mlkitFaceDetection", false)
            .put("mediapipe", mediapipe)
            .put("onnx", false)

        val backends = JSONArray()
        if (mediapipe) {
            backends.put("mediapipe_image_segmenter")
            if (assetExists(faceModel)) backends.put("mediapipe_face_detector")
        }

        return JSONObject()
            .put("nativeAI", mediapipe)
            .put("platform", "android")
            .put("arm64", arm64)
            .put("sdkInt", Build.VERSION.SDK_INT)
            .put("abis", JSONArray(Build.SUPPORTED_ABIS.toList()))
            .put("availableMemoryMB", availableMb)
            .put("totalMemoryMB", totalMb)
            .put("memoryClassMB", memoryClass)
            .put("performanceTier", performanceTier(totalMb, memoryClass))
            .put("runtimes", runtimes)
            .put(
                "accelerators",
                JSONObject()
                    // MediaPipe Tasks loads the XNNPACK CPU delegate here; it
                    // does not expose an NNAPI delegate in this build.
                    .put("nnapiApiAvailable", Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1)
                    .put("gpuUsable", false)
                    .put("xnnpackUsable", mediapipe)
            )
            .put("backends", backends)
            .put("models", modelInventory())
    }

    fun modelStatus(modelId: String): JSONObject {
        val asset = when {
            modelId.contains("deeplab") -> deeplabModel
            modelId.contains("selfie") || modelId.contains("segment") -> selfieModel
            modelId.contains("face") -> faceModel
            else -> null
        } ?: return JSONObject()
            .put("status", "NOT_SUPPORTED")
            .put("available", false)
            .put("framework", "unknown")

        val present = runtimeLoadable && assetExists(asset)
        return JSONObject()
            .put("status", if (present) "AVAILABLE" else "NOT_DOWNLOADED")
            .put("available", present)
            .put("framework", "mediapipe")
            .put("path", asset)
    }

    /* ------------------------------------------------------------------ */
    /* Background removal                                                  */
    /* ------------------------------------------------------------------ */

    fun removeBackground(args: JSONObject, operationId: String): JSONObject {
        ensureRuntime()
        val started = SystemClock.elapsedRealtime()
        operations.begin(operationId)
        var source: Bitmap? = null
        var output: Bitmap? = null
        try {
            val maxDimension = args.optInt("maxDimension", 2048).coerceIn(512, 4096)
            source = decodeBitmap(args, maxDimension)
            operations.throwIfCancelled(operationId)

            val requested = args.optString("model", "auto").lowercase()
            val useDeepLabFirst = requested.contains("deeplab") || requested == "general" || requested == "object"
            val initialModel = if (useDeepLabFirst) deeplabModel else selfieModel

            var best = runSegmentation(initialModel, source, args, operationId)
            var engineId = initialModel

            // The selfie model only knows people. When it finds no subject, retry
            // with the bundled general-object model instead of returning an empty
            // cutout. This mirrors the WebView pipeline exactly.
            if (requested == "auto" && initialModel == selfieModel &&
                (best.coverage < 0.005f || best.coverage > 0.985f)
            ) {
                operations.throwIfCancelled(operationId)
                if (assetExists(deeplabModel) && runtimeLoadable) {
                    try {
                        val general = runSegmentation(deeplabModel, source, args, operationId)
                        if (general.coverage > best.coverage + 0.002f) {
                            best = general
                            engineId = deeplabModel
                        }
                    } catch (e: BridgeException) {
                        if (e.code == "CANCELLED") throw e
                        // Keep the selfie result rather than failing the whole job.
                    }
                }
            }

            if (best.coverage < 0.0005f) {
                throw BridgeException(
                    "AI_NO_SUBJECT",
                    "No foreground subject was detected in this image",
                    JSONObject().put("coverage", best.coverage)
                )
            }

            output = compositeAlpha(source, best)

            val file = uniqueFile(outDir, "cutout_${System.currentTimeMillis()}.png")
            FileOutputStream(file).use { out ->
                output.compress(Bitmap.CompressFormat.PNG, 100, out)
            }

            var maskFile: File? = null
            if (args.optBoolean("returnMask", false)) {
                maskFile = uniqueFile(outDir, "mask_${System.currentTimeMillis()}.png")
                FileOutputStream(maskFile).use { out ->
                    best.maskBitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
                }
            }
            best.maskBitmap.recycle()

            val result = JSONObject()
                .put("success", true)
                .put("outputUri", "file://${file.absolutePath}")
                .put("filePath", file.absolutePath)
                .put("width", output.width)
                .put("height", output.height)
                .put("processingTime", SystemClock.elapsedRealtime() - started)
                .put("engine", if (engineId == deeplabModel)
                    "MediaPipe DeepLabV3 ImageSegmenter (native)"
                else
                    "MediaPipe Selfie ImageSegmenter (native)")
                .put("model", if (engineId == deeplabModel) "deeplab_v3" else "selfie_segmenter")
                .put("coverage", best.coverage.toDouble())
                .put("maskWidth", best.width)
                .put("maskHeight", best.height)

            if (maskFile != null) {
                result.put("maskPath", maskFile.absolutePath)
                result.put("maskUri", "file://${maskFile.absolutePath}")
            }

            return result
        } catch (oom: OutOfMemoryError) {
            throw BridgeException("AI_OUT_OF_MEMORY", "Not enough memory to segment this image")
        } finally {
            operations.finish(operationId)
            source?.recycle()
            output?.recycle()
        }
    }

    /* ------------------------------------------------------------------ */
    /* Face detection                                                      */
    /* ------------------------------------------------------------------ */

    fun detectFaces(args: JSONObject, operationId: String): JSONObject {
        ensureRuntime()
        val started = SystemClock.elapsedRealtime()
        operations.begin(operationId)
        var source: Bitmap? = null
        try {
            if (!assetExists(faceModel)) {
                throw BridgeException("AI_MODEL_NOT_FOUND", "Face detector model is missing from the APK")
            }
            source = decodeBitmap(args, args.optInt("maxDimension", 2048).coerceIn(256, 4096))
            operations.throwIfCancelled(operationId)

            val detector = obtainFaceDetector(args.optDouble("minConfidence", 0.4).toFloat())
            val image = BitmapImageBuilder(source).build()
            val result = try {
                detector.detect(image)
            } finally {
                safeClose(image)
            }

            val faces = JSONArray()
            val detections = result.detections()
            for (detection in detections) {
                val box = detection.boundingBox()
                val category = detection.categories().maxByOrNull { it.score() }
                val face = JSONObject()
                    .put(
                        "box",
                        JSONObject()
                            .put("x", box.left.toDouble())
                            .put("y", box.top.toDouble())
                            .put("width", box.width().toDouble())
                            .put("height", box.height().toDouble())
                    )
                    .put("confidence", (category?.score() ?: 0f).toDouble())
                val keypoints = detection.keypoints()
                if (keypoints.isPresent) {
                    val points = JSONArray()
                    keypoints.get().forEach { kp ->
                        points.put(
                            JSONObject()
                                .put("x", kp.x().toDouble())
                                .put("y", kp.y().toDouble())
                        )
                    }
                    face.put("landmarks", points)
                }
                faces.put(face)
            }

            return JSONObject()
                .put("success", true)
                .put("facesCount", faces.length())
                .put("faces", faces)
                .put("width", source.width)
                .put("height", source.height)
                .put("processingTime", SystemClock.elapsedRealtime() - started)
                .put("engine", "MediaPipe BlazeFace FaceDetector (native)")
        } catch (oom: OutOfMemoryError) {
            throw BridgeException("AI_OUT_OF_MEMORY", "Not enough memory to detect faces")
        } finally {
            operations.finish(operationId)
            source?.recycle()
        }
    }

    fun cancel(operationId: String): Boolean = operations.cancel(operationId)

    fun close() {
        synchronized(inferenceLock) {
            try { selfieSegmenter?.close() } catch (_: Exception) {}
            try { deeplabSegmenter?.close() } catch (_: Exception) {}
            try { faceDetector?.close() } catch (_: Exception) {}
            selfieSegmenter = null
            deeplabSegmenter = null
            faceDetector = null
        }
    }

    /* ------------------------------------------------------------------ */
    /* Segmentation internals                                              */
    /* ------------------------------------------------------------------ */

    private class MaskResult(
        val alpha: FloatArray,
        val width: Int,
        val height: Int,
        val coverage: Float,
        val maskBitmap: Bitmap
    )

    private fun runSegmentation(
        model: String,
        bitmap: Bitmap,
        args: JSONObject,
        operationId: String
    ): MaskResult {
        if (!assetExists(model)) {
            throw BridgeException("AI_MODEL_NOT_FOUND", "Segmentation model is missing: $model")
        }
        val segmenter = obtainSegmenter(model)
        val image = BitmapImageBuilder(bitmap).build()
        val result = try {
            synchronized(inferenceLock) { segmenter.segment(image) }
        } finally {
            safeClose(image)
        }
        operations.throwIfCancelled(operationId)

        val masks = result.confidenceMasks().orElse(null)
        if (masks.isNullOrEmpty()) {
            throw BridgeException(
                "AI_INFERENCE_FAILED",
                "Segmentation model produced no confidence mask"
            )
        }

        // The selfie model exposes 1-2 masks (background/person). DeepLabV3
        // exposes one mask per class with class 0 = background. Build a single
        // foreground alpha exactly like the WebView pipeline does.
        val first = masks[0]
        val width = first.width
        val height = first.height
        val pixels = width * height
        if (pixels <= 0) {
            throw BridgeException("AI_INFERENCE_FAILED", "Invalid segmentation mask size")
        }
        val alpha = FloatArray(pixels)

        if (masks.size == 1) {
            val floats = maskFloats(first)
            val channels = if (pixels > 0) floats.size / pixels else 1
            if (channels >= 2) {
                // VEC32F2: channel 0 = background, channel 1 = foreground.
                for (i in 0 until pixels) {
                    val value = floats[i * channels + 1]
                    alpha[i] = value.coerceIn(0f, 1f)
                }
            } else {
                for (i in 0 until pixels) {
                    alpha[i] = floats.getOrElse(i) { 0f }.coerceIn(0f, 1f)
                }
            }
        } else {
            for (classIndex in 1 until masks.size) {
                val floats = maskFloats(masks[classIndex])
                val channels = if (pixels > 0) floats.size / pixels else 1
                for (i in 0 until pixels) {
                    val sum = alpha[i] + floats[i * channels]
                    alpha[i] = if (sum > 1f) 1f else sum
                }
            }
        }

        var foreground = 0
        for (i in 0 until pixels) {
            if (alpha[i] > 0.5f) foreground++
        }
        val coverage = foreground.toFloat() / pixels.toFloat()

        // Post-processing: drop sensor haze, then feather if requested.
        if (args.optBoolean("refineEdges", true)) {
            for (i in 0 until pixels) {
                val a = alpha[i]
                alpha[i] = if (a < 0.05f) 0f else ((a - 0.05f) / 0.92f).coerceIn(0f, 1f)
            }
        }
        val feather = args.optInt("edgeFeather", 0).coerceIn(0, 6)
        if (feather > 0) {
            blurAlpha(alpha, width, height, feather)
        }

        return MaskResult(alpha, width, height, coverage, alphaToBitmap(alpha, width, height))
    }

    /** Reads a MediaPipe float mask (VEC32F1/VEC32F2) into a FloatArray. */
    private fun maskFloats(image: MPImage): FloatArray {
        val buffer = ByteBufferExtractor.extract(image)
        buffer.order(ByteOrder.nativeOrder())
        val floats = FloatArray(buffer.remaining() / 4)
        buffer.asFloatBuffer().get(floats)
        return floats
    }

    private fun alphaToBitmap(alpha: FloatArray, width: Int, height: Int): Bitmap {
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val pixels = IntArray(alpha.size)
        for (i in alpha.indices) {
            val a = (alpha[i] * 255f).toInt().coerceIn(0, 255)
            pixels[i] = (a shl 24) or 0x00FFFFFF
        }
        bitmap.setPixels(pixels, 0, width, 0, 0, width, height)
        return bitmap
    }

    private fun compositeAlpha(source: Bitmap, mask: MaskResult): Bitmap {
        val output = source.copy(Bitmap.Config.ARGB_8888, true)
            ?: throw BridgeException("AI_INFERENCE_FAILED", "Unable to allocate the output bitmap")
        val scaled = if (mask.width == source.width && mask.height == source.height) {
            mask.maskBitmap
        } else {
            Bitmap.createScaledBitmap(mask.maskBitmap, source.width, source.height, true)
        }
        val canvas = Canvas(output)
        val paint = Paint().apply {
            isAntiAlias = true
            isFilterBitmap = true
            xfermode = PorterDuffXfermode(PorterDuff.Mode.DST_IN)
        }
        canvas.drawBitmap(scaled, 0f, 0f, paint)
        if (scaled !== mask.maskBitmap) scaled.recycle()
        return output
    }

    /** Separable box blur on the low-resolution mask (cheap, prevents banding). */
    private fun blurAlpha(alpha: FloatArray, width: Int, height: Int, radius: Int) {
        val temp = FloatArray(alpha.size)
        val window = radius * 2 + 1
        for (y in 0 until height) {
            var sum = 0f
            for (x in -radius..radius) {
                sum += alpha[y * width + x.coerceIn(0, width - 1)]
            }
            for (x in 0 until width) {
                temp[y * width + x] = sum / window
                val remove = alpha[y * width + (x - radius).coerceIn(0, width - 1)]
                val add = alpha[y * width + (x + radius + 1).coerceIn(0, width - 1)]
                sum += add - remove
            }
        }
        for (x in 0 until width) {
            var sum = 0f
            for (y in -radius..radius) {
                sum += temp[y.coerceIn(0, height - 1) * width + x]
            }
            for (y in 0 until height) {
                alpha[y * width + x] = sum / window
                val remove = temp[(y - radius).coerceIn(0, height - 1) * width + x]
                val add = temp[(y + radius + 1).coerceIn(0, height - 1) * width + x]
                sum += add - remove
            }
        }
    }

    /* ------------------------------------------------------------------ */
    /* Task instances                                                      */
    /* ------------------------------------------------------------------ */

    private fun obtainSegmenter(model: String): ImageSegmenter {
        if (model == deeplabModel) {
            deeplabSegmenter?.let { return it }
        } else {
            selfieSegmenter?.let { return it }
        }
        synchronized(inferenceLock) {
            if (model == deeplabModel) {
                deeplabSegmenter?.let { return it }
            } else {
                selfieSegmenter?.let { return it }
            }
            val base = BaseOptions.builder()
                .setModelAssetPath(model)
                .build()
            val options = ImageSegmenter.ImageSegmenterOptions.builder()
                .setBaseOptions(base)
                .setRunningMode(RunningMode.IMAGE)
                .setOutputConfidenceMasks(true)
                .setOutputCategoryMask(false)
                .build()
            val created = try {
                ImageSegmenter.createFromOptions(context, options)
            } catch (e: Exception) {
                throw BridgeException(
                    "AI_RUNTIME_UNAVAILABLE",
                    "MediaPipe ImageSegmenter could not start: ${e.message}"
                )
            }
            if (model == deeplabModel) deeplabSegmenter = created else selfieSegmenter = created
            return created
        }
    }

    private fun obtainFaceDetector(minConfidence: Float): FaceDetector {
        faceDetector?.let { return it }
        synchronized(inferenceLock) {
            faceDetector?.let { return it }
            val base = BaseOptions.builder()
                .setModelAssetPath(faceModel)
                .build()
            val options = FaceDetector.FaceDetectorOptions.builder()
                .setBaseOptions(base)
                .setRunningMode(RunningMode.IMAGE)
                .setMinDetectionConfidence(minConfidence.coerceIn(0.1f, 0.95f))
                .build()
            val created = try {
                FaceDetector.createFromOptions(context, options)
            } catch (e: Exception) {
                throw BridgeException(
                    "AI_RUNTIME_UNAVAILABLE",
                    "MediaPipe FaceDetector could not start: ${e.message}"
                )
            }
            faceDetector = created
            return created
        }
    }

    /* ------------------------------------------------------------------ */
    /* Image decoding                                                      */
    /* ------------------------------------------------------------------ */

    private fun decodeBitmap(args: JSONObject, maxDimension: Int): Bitmap {
        val raw = args.optString("filePath").ifBlank { args.optString("imageUri") }
        if (raw.isBlank()) {
            throw BridgeException("AI_MODEL_INVALID", "No image was supplied")
        }

        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        openInput(raw).use { BitmapFactory.decodeStream(it, null, bounds) }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
            throw BridgeException("AI_MODEL_INVALID", "Unsupported or unreadable image")
        }

        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= maxDimension) {
            sample *= 2
        }
        val options = BitmapFactory.Options().apply {
            inSampleSize = sample
            inPreferredConfig = Bitmap.Config.ARGB_8888
        }
        val decoded = openInput(raw).use { BitmapFactory.decodeStream(it, null, options) }
            ?: throw BridgeException("AI_MODEL_INVALID", "Unable to decode the image")

        val orientation = readOrientation(raw)
        return applyOrientation(decoded, orientation)
    }

    private fun readOrientation(raw: String): Int = try {
        openInput(raw).use { stream ->
            val exif = ExifInterface(stream)
            exif.getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
        }
    } catch (_: Exception) {
        ExifInterface.ORIENTATION_NORMAL
    }

    private fun applyOrientation(bitmap: Bitmap, orientation: Int): Bitmap {
        val matrix = Matrix()
        when (orientation) {
            ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
            ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
            ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.postScale(-1f, 1f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.postScale(1f, -1f)
            ExifInterface.ORIENTATION_TRANSPOSE -> { matrix.postRotate(90f); matrix.postScale(-1f, 1f) }
            ExifInterface.ORIENTATION_TRANSVERSE -> { matrix.postRotate(270f); matrix.postScale(-1f, 1f) }
            else -> return bitmap
        }
        val rotated = try {
            Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
        } catch (_: Exception) {
            bitmap
        }
        if (rotated !== bitmap) bitmap.recycle()
        return rotated
    }

    private fun openInput(raw: String): InputStream {
        return when {
            raw.startsWith("content://") -> context.contentResolver.openInputStream(Uri.parse(raw))
            raw.startsWith("file://") -> File(Uri.parse(raw).path ?: "").inputStream()
            else -> File(raw).inputStream()
        } ?: throw BridgeException("AI_MODEL_INVALID", "Unable to open image: $raw")
    }

    /* ------------------------------------------------------------------ */
    /* Misc                                                                */
    /* ------------------------------------------------------------------ */

    private fun ensureRuntime() {
        if (!runtimeLoadable) {
            throw BridgeException(
                "AI_RUNTIME_UNAVAILABLE",
                "Native MediaPipe runtime is not available for this device ABI"
            )
        }
    }

    private fun probeRuntime(): Boolean {
        val supported = Build.SUPPORTED_ABIS.any { it == "arm64-v8a" || it == "armeabi-v7a" }
        if (!supported) return false
        return try {
            // The JNI library is the definitive proof: it exists for arm64-v8a
            // and armeabi-v7a only. Loading it twice is a no-op.
            System.loadLibrary("mediapipe_tasks_vision_jni")
            Class.forName("com.google.mediapipe.tasks.vision.imagesegmenter.ImageSegmenter")
            true
        } catch (_: Throwable) {
            false
        }
    }

    private fun assetExists(path: String): Boolean = try {
        context.assets.open(path).close()
        true
    } catch (_: Exception) {
        false
    }

    private fun modelInventory(): JSONObject = JSONObject()
        .put("selfie_segmenter", assetExists(selfieModel))
        .put("deeplab_v3", assetExists(deeplabModel))
        .put("blaze_face_short_range", assetExists(faceModel))

    private fun safeClose(image: MPImage) {
        try {
            image.close()
        } catch (_: Exception) {
        }
    }

    private fun uniqueFile(dir: File, name: String): File {
        var file = File(dir, name)
        var index = 1
        while (file.exists()) {
            val base = name.substringBeforeLast('.')
            val ext = name.substringAfterLast('.', "png")
            file = File(dir, "${base}_$index.$ext")
            index++
        }
        return file
    }

    private fun performanceTier(totalMb: Long, memoryClassMb: Int): String {
        val cores = Runtime.getRuntime().availableProcessors()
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
