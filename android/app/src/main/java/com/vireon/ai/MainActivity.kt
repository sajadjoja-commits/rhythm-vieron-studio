package com.vireon.ai

import android.Manifest
import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.view.View
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.widget.Button
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject

class MainActivity : AppCompatActivity() {

    companion object {
        const val EXTRA_PROJECT_ID = "com.vireon.ai.extra.PROJECT_ID"
        const val EXTRA_NEW_PROJECT = "com.vireon.ai.extra.NEW_PROJECT"
        const val EXTRA_OPEN_EDITOR = "com.vireon.ai.extra.OPEN_EDITOR"
        const val EXTRA_PANEL = "com.vireon.ai.extra.PANEL"
        const val EXTRA_EXPORT = "com.vireon.ai.extra.EXPORT"
        const val EXTRA_EXPORT_QUALITY = "com.vireon.ai.extra.EXPORT_QUALITY"
        const val EXTRA_EXPORT_FPS = "com.vireon.ai.extra.EXPORT_FPS"
        const val EXTRA_LAUNCH_QUERY = "com.vireon.ai.extra.LAUNCH_QUERY"

        private val PROJECT_ID_PATTERN = Regex("^[A-Za-z0-9._:-]{1,128}$")

        fun isValidProjectId(value: String?): Boolean =
            value != null && PROJECT_ID_PATTERN.matches(value.trim())
    }

    private lateinit var webView: WebView
    private lateinit var swipeRefreshLayout: SwipeRefreshLayout
    private lateinit var progressBar: ProgressBar
    private lateinit var errorView: LinearLayout
    private lateinit var btnRetry: Button

    private val editorActionButtons = mutableMapOf<String, ImageButton?>()

    private lateinit var bridge: VireonBridge
    private lateinit var assetLoader: WebViewAssetLoader

    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingPickerRequestId: Long = -1L
    private var pendingWebPermission: PermissionRequest? = null

    /** Pushed by the web editor through the VireonEditor bridge plugin. */
    private var onEditorState: ((String) -> Unit)? = null

    private val fileChooserLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val callback = filePathCallback ?: return@registerForActivityResult
            val intentData = result.data
            val results: Array<Uri>? = when {
                result.resultCode == RESULT_OK && intentData?.data != null -> arrayOf(intentData.data!!)
                result.resultCode == RESULT_OK && intentData?.clipData != null -> {
                    val count = intentData.clipData!!.itemCount
                    Array(count) { i -> intentData.clipData!!.getItemAt(i).uri }
                }
                else -> null
            }
            callback.onReceiveValue(results)
            filePathCallback = null
        }

    private val singleDocumentPicker =
        registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
            finishPicker(if (uri != null) listOf(uri) else emptyList())
        }

    private val multipleDocumentPicker =
        registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
            finishPicker(uris)
        }

    private val runtimePermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
            val request = pendingWebPermission ?: return@registerForActivityResult
            pendingWebPermission = null
            val allGranted = request.resources.all { resource ->
                when (resource) {
                    PermissionRequest.RESOURCE_VIDEO_CAPTURE ->
                        isGranted(Manifest.permission.CAMERA)
                    PermissionRequest.RESOURCE_AUDIO_CAPTURE ->
                        isGranted(Manifest.permission.RECORD_AUDIO)
                    else -> true
                }
            }
            if (allGranted) {
                request.grant(request.resources)
            } else {
                request.deny()
            }
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        initViews()
        buildEditorBar()
        setupWebView()
        setupBackNavigation()
        handleLaunchIntent(intent, initial = true)
    }

    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        setIntent(intent)
        intent ?: return
        if (isDeepLink(intent)) {
            handleDeepLink(intent)
        } else {
            handleLaunchIntent(intent, initial = false)
        }
    }

    override fun onDestroy() {
        try {
            webView.destroy()
        } catch (_: Exception) {
        }
        super.onDestroy()
    }

    /** Called from the JS bridge when the editor pushes its state. */
    private fun handleEditorState(json: String) {
        try {
            val state = org.json.JSONObject(json)
            val undoButton = editorActionButtons["undo"]
            val redoButton = editorActionButtons["redo"]
            undoButton?.isEnabled = state.optBoolean("canUndo", false)
            redoButton?.isEnabled = state.optBoolean("canRedo", false)
            val splitButton = editorActionButtons["split"]
            splitButton?.isEnabled = state.optBoolean("selected", false)
            val deleteButton = editorActionButtons["delete"]
            deleteButton?.isEnabled = state.optBoolean("selected", false)
            val playButton = editorActionButtons["play"]
            val pauseButton = editorActionButtons["pause"]
            val playing = state.optBoolean("playing", false)
            playButton?.isEnabled = !playing
            pauseButton?.isEnabled = playing
        } catch (_: Exception) {
            // A malformed state payload must never crash the editor chrome.
        }
    }

    /** Pushes a real editor command into the web editor (undo/redo/split/delete/export/play, panel:<tool>, import). */
    fun notifyEditorCommand(command: String) {
        webView.evaluateJavascript(
            "window.__vireonEditorCommand && window.__vireonEditorCommand(" + org.json.JSONObject.quote(command) + ");",
            null
        )
    }

    private fun onEditorAction(id: String) {
        val command = when (id) {
            "undo" -> "undo"
            "redo" -> "redo"
            "split" -> "split"
            "delete" -> "delete"
            "export" -> "export"
            "play" -> "play"
            "pause" -> "pause"
            "import" -> "import"
            else -> "panel:" + id
        }
        notifyEditorCommand(command)
    }

    private fun buildEditorBar() {
        val bar = findViewById<LinearLayout>(R.id.editorBar)
        bar.visibility = View.GONE
        val back = findViewById<ImageButton>(R.id.editorBarBack)
        back.visibility = View.VISIBLE
        back.setOnClickListener { finish() }
        val scroller = findViewById<androidx.core.widget.NestedScrollView>(R.id.editorActionsScroller)
        val actionsRow = findViewById<LinearLayout>(R.id.editorActions)
        val playPause = ImageButton(this).apply {
            contentDescription = getString(R.string.editor_action_ai)
            setOnClickListener { notifyEditorCommand("play") }
            layoutParams = LinearLayout.LayoutParams(dp(44), dp(44)).apply { marginStart = dp(2) }
        }
        editorActionButtons["play"] = playPause
        editorActionButtons["pause"] = playPause
        for (action in EditorPrefs.actions(this)) {
            val button = ImageButton(this).apply {
                contentDescription = action.labelEn
                setImageResource(action.iconRes)
                setBackgroundColor(android.graphics.Color.TRANSPARENT)
                isEnabled = false
                setOnClickListener { onEditorAction(action.id) }
                layoutParams = LinearLayout.LayoutParams(dp(44), dp(44)).apply {
                    marginStart = dp(2)
                    marginEnd = dp(2)
                }
            }
            editorActionButtons[action.id] = button
            actionsRow.addView(button)
        }
        scroller.addView(actionsRow)
        bar.visibility = if (EditorPrefs.editorBarEnabled(this)) View.VISIBLE else View.GONE
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private fun initViews() {
        webView = findViewById(R.id.webView)
        swipeRefreshLayout = findViewById(R.id.swipeRefreshLayout)
        progressBar = findViewById(R.id.progressBar)
        errorView = findViewById(R.id.errorView)
        btnRetry = findViewById(R.id.btnRetry)

        swipeRefreshLayout.setOnRefreshListener {
            hideError()
            webView.reload()
        }

        btnRetry.setOnClickListener {
            hideError()
            loadBundledApp()
        }
    }

    private fun setupWebView() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT) {
            WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        }

        val mediaDir = java.io.File(filesDir, "media").apply { mkdirs() }
        assetLoader = WebViewAssetLoader.Builder()
            .setDomain(VireonBridge.ASSET_HOST)
            .addPathHandler("/files/", VireonDirectoryHandler(mediaDir))
            .addPathHandler("/cache/", VireonDirectoryHandler(cacheDir))
            .addPathHandler("/", VireonAssetHandler(this))
            .build()

        val settings: WebSettings = webView.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.allowFileAccess = false
        settings.allowContentAccess = true
        settings.mediaPlaybackRequiresUserGesture = false
        settings.useWideViewPort = true
        settings.loadWithOverviewMode = true
        settings.javaScriptCanOpenWindowsAutomatically = true
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
        settings.cacheMode = WebSettings.LOAD_DEFAULT
        settings.setSupportMultipleWindows(false)

        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(webView, true)

        bridge = VireonBridge(this, this) { webView }
        bridge.onOpenMediaPicker = { type, multiple, requestId ->
            launchMediaPicker(type, multiple, requestId)
        }
        bridge.onEditorState = { json ->
            handleEditorState(json)
        }
        webView.addJavascriptInterface(bridge, "VireonNative")

        webView.setDownloadListener { url, userAgent, contentDisposition, mimetype, _ ->
            if (url.startsWith("blob:") || url.startsWith("data:")) {
                // Blob exports are streamed to MediaStore through the JS bridge.
                return@setDownloadListener
            }

            try {
                val fileName = URLUtil.guessFileName(url, contentDisposition, mimetype)
                val request = DownloadManager.Request(Uri.parse(url)).apply {
                    setMimeType(mimetype)
                    addRequestHeader("User-Agent", userAgent)
                    addRequestHeader("Cookie", CookieManager.getInstance().getCookie(url))
                    setTitle(fileName)
                    setDescription("جارٍ تنزيل الملف...")
                    setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    setDestinationInExternalPublicDir(
                        Environment.DIRECTORY_DOWNLOADS,
                        "VireonAI/$fileName"
                    )
                }
                val dm = getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
                dm.enqueue(request)
                Toast.makeText(this, "بدء تنزيل الملف...", Toast.LENGTH_SHORT).show()
            } catch (e: Exception) {
                Toast.makeText(this, "فشل بدء التنزيل: ${e.message}", Toast.LENGTH_SHORT).show()
            }
        }

        webView.webViewClient = VireonWebViewClient(
            context = this,
            assetLoader = assetLoader,
            onPageStartedCallback = {
                progressBar.visibility = View.VISIBLE
            },
            onPageFinishedCallback = {
                progressBar.visibility = View.GONE
                swipeRefreshLayout.isRefreshing = false
            },
            onErrorCallback = { message ->
                showError()
                Toast.makeText(this, "تعذر تحميل التطبيق: $message", Toast.LENGTH_LONG).show()
            }
        )

        webView.webChromeClient = VireonWebChromeClient(
            onProgressChangedCallback = { progress ->
                progressBar.progress = progress
                if (progress >= 100) {
                    progressBar.visibility = View.GONE
                }
            },
            onFileChooserCallback = { callback, params ->
                filePathCallback?.onReceiveValue(null)
                filePathCallback = callback

                val intent = params?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                    type = "*/*"
                    addCategory(Intent.CATEGORY_OPENABLE)
                }

                val launched = try {
                    fileChooserLauncher.launch(intent)
                    true
                } catch (e: Exception) {
                    false
                }

                if (!launched) {
                    filePathCallback?.onReceiveValue(null)
                    filePathCallback = null
                }
                launched
            },
            onPermissionRequestCallback = { request ->
                handleWebPermissionRequest(request)
            }
        )
    }

    private fun loadBundledApp(query: String = "") {
        hideError()
        val suffix = if (query.isBlank()) "" else "?$query"
        webView.loadUrl("https://${VireonBridge.ASSET_HOST}/index.html$suffix")
    }

    /**
     * Routes a launcher intent. Cold starts pass a query to the web app; warm
     * starts emit a bridge event so the current editor state is never thrown
     * away by a full WebView reload.
     */
    private fun handleLaunchIntent(intent: Intent?, initial: Boolean) {
        if (intent == null) {
            if (initial) loadBundledApp()
            return
        }

        if (isDeepLink(intent)) {
            if (!initial) handleDeepLink(intent)
            // On a cold start the web app reads the same intent through
            // VireonApp.getLaunchUrl() once the bundle is ready.
            if (initial) loadBundledApp()
            return
        }

        val projectId = intent.getStringExtra(EXTRA_PROJECT_ID)
        val newProject = intent.getBooleanExtra(EXTRA_NEW_PROJECT, false)
        val openEditor = intent.getBooleanExtra(EXTRA_OPEN_EDITOR, false)
        val panel = intent.getStringExtra(EXTRA_PANEL)
        val export = intent.getBooleanExtra(EXTRA_EXPORT, false)
        val quality = intent.getIntExtra(EXTRA_EXPORT_QUALITY, -1)
        val fps = intent.getIntExtra(EXTRA_EXPORT_FPS, -1)

        if (projectId.isNullOrBlank() && !newProject && !openEditor) {
            if (initial) loadBundledApp()
            return
        }

        val webViewReady = webView.url?.startsWith("https://${VireonBridge.ASSET_HOST}/") == true &&
            webView.progress >= 100
        if (!initial && webViewReady) {
            when {
                isValidProjectId(projectId) -> bridge.notifyOpenProject(projectId!!.trim())
                newProject -> bridge.notifyNewProject()
                openEditor -> bridge.notifyOpenEditor()
            }
            return
        }

        val launchQuery = intent.getStringExtra(EXTRA_LAUNCH_QUERY)
        if (launchQuery != null) {
            loadBundledApp(launchQuery)
            return
        }
        loadBundledApp(buildLaunchQuery(projectId, newProject, openEditor, panel, export, quality, fps))
    }

    private fun buildLaunchQuery(
        projectId: String?,
        newProject: Boolean,
        openEditor: Boolean,
        panel: String?,
        export: Boolean,
        quality: Int,
        fps: Int
    ): String {
        val parts = mutableListOf<String>()
        if (newProject) parts.add("newProject=1")
        if (openEditor || newProject) parts.add("open=editor")
        projectId?.let { value ->
            if (isValidProjectId(value)) parts.add("projectId=" + android.net.Uri.encode(value.trim()))
        }
        panel?.let { parts.add("panel=" + android.net.Uri.encode(it)) }
        if (export) parts.add("export=1")
        if (quality > 0) parts.add("exportQuality=" + quality)
        if (fps > 0) parts.add("exportFps=" + fps)
        return parts.joinToString("&")
    }

    private fun isDeepLink(intent: Intent?): Boolean =
        intent?.data?.scheme?.lowercase() == "vireon"

    private fun setupBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })
    }

    private fun launchMediaPicker(type: String, multiple: Boolean, requestId: Long) {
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
        } catch (e: Exception) {
            pendingPickerRequestId = -1L
            bridge.completePicker(requestId, emptyList())
        }
    }

    private fun finishPicker(uris: List<Uri>) {
        val requestId = pendingPickerRequestId
        pendingPickerRequestId = -1L
        if (requestId >= 0) {
            bridge.completePicker(requestId, uris)
        }
    }

    private fun handleWebPermissionRequest(request: PermissionRequest) {
        val needed = mutableListOf<String>()
        if (request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE) &&
            !isGranted(Manifest.permission.CAMERA)
        ) {
            needed.add(Manifest.permission.CAMERA)
        }
        if (request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE) &&
            !isGranted(Manifest.permission.RECORD_AUDIO)
        ) {
            needed.add(Manifest.permission.RECORD_AUDIO)
        }

        if (needed.isEmpty()) {
            request.grant(request.resources)
        } else {
            pendingWebPermission = request
            runtimePermissionLauncher.launch(needed.toTypedArray())
        }
    }

    private fun isGranted(permission: String): Boolean =
        ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED

    private fun handleDeepLink(intent: Intent?) {
        val data: Uri = intent?.data ?: return
        if (data.scheme?.lowercase() == "vireon" && ::bridge.isInitialized) {
            bridge.notifyDeepLink(data.toString())
        }
    }

    private fun showError() {
        if (webView.url.isNullOrEmpty() || webView.url == "about:blank") {
            webView.visibility = View.GONE
            errorView.visibility = View.VISIBLE
        }
        swipeRefreshLayout.isRefreshing = false
        progressBar.visibility = View.GONE
    }

    private fun hideError() {
        errorView.visibility = View.GONE
        webView.visibility = View.VISIBLE
    }
}
