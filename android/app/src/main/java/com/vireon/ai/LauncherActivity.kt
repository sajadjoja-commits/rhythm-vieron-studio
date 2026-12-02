package com.vireon.ai

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.View
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import com.google.android.material.bottomnavigation.BottomNavigationView
import org.json.JSONArray
import java.io.File

/**
 * Native Android launcher and navigation shell.
 *
 * Hosts the five bottom destinations (Home / Create / Media / Studio / Settings)
 * plus the four Studio children (Effects / Audio / AI / Export). Screens
 * delegate every real action back to the host, which either opens the real web
 * editor through the bridge or triggers the native permission/import flows.
 *
 * Project content is never owned here: project rows come from the native
 * metadata index, and the editor itself keeps owning content in IndexedDB.
 */
class LauncherActivity : AppCompatActivity(), VireonHost {

    companion object {
        const val EXTRA_DESTINATION = "com.vireon.ai.extra.DESTINATION"
    }

    private lateinit var topBar: LinearLayout
    private lateinit var topTitle: TextView
    private lateinit var topSubtitle: TextView
    private lateinit var btnBack: ImageButton
    private lateinit var btnTopAction: ImageButton
    private lateinit var screenContainer: FrameLayout
    private lateinit var bottomNav: BottomNavigationView

    private var current: Destination = Destination.HOME
    private var currentScreen: ShellScreen? = null
    private var navigationInProgress = false

    private val indexStore by lazy {
        ProjectIndexStore(File(filesDir, "projects/index.json"))
    }

    private val mediaPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
            val ok = granted.values.all { it }
            if (ok) {
                refreshCurrentScreen()
            } else {
                notify(getString(R.string.action_continue))
            }
        }

    private var pendingMediaPick = false
    private var mediaPickHandler: ((List<Uri>) -> Unit)? = null

    private val multipleDocumentPicker =
        registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
            val handler = mediaPickHandler
            pendingMediaPick = false
            mediaPickHandler = null
            handler?.invoke(uris ?: emptyList())
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        EditorPrefs.applyTheme(this)
        EditorPrefs.applyLanguage(this)
        setContentView(R.layout.activity_launcher)
        applySystemBars()

        topBar = findViewById(R.id.topBar)
        topTitle = findViewById(R.id.topTitle)
        topSubtitle = findViewById(R.id.topSubtitle)
        btnBack = findViewById(R.id.btnBack)
        btnTopAction = findViewById(R.id.btnTopAction)
        screenContainer = findViewById(R.id.screenContainer)
        bottomNav = findViewById(R.id.bottomNav)

        bottomNav.setOnItemSelectedListener { item ->
            if (navigationInProgress) return@setOnItemSelectedListener true
            val destination = when (item.itemId) {
                R.id.nav_home -> Destination.HOME
                R.id.nav_create -> Destination.CREATE
                R.id.nav_media -> Destination.MEDIA
                R.id.nav_studio -> Destination.STUDIO
                R.id.nav_settings -> Destination.SETTINGS
                else -> return@setOnItemSelectedListener false
            }
            navigateTo(destination)
            true
        }

        btnBack.setOnClickListener {
            if (NavModel.isStudioChild(current)) navigateTo(Destination.STUDIO) else navigateTo(Destination.HOME)
        }
        btnTopAction.setOnClickListener {
            when (current) {
                Destination.HOME -> refreshCurrentScreen()
                Destination.MEDIA -> requestMediaPermission()
                else -> {}
            }
        }

        val startDestination = intent?.getIntExtra(EXTRA_DESTINATION, Destination.HOME.ordinal)
            ?.let { raw -> if (raw in Destination.values().indices) Destination.values()[raw] else Destination.HOME }
            ?: Destination.HOME
        navigateTo(startDestination)

        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    if (NavModel.isStudioChild(current)) {
                        navigateTo(Destination.STUDIO)
                    } else if (current != Destination.HOME) {
                        navigateTo(Destination.HOME)
                    } else {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                    }
                }
            }
        )
    }

    override fun onResume() {
        super.onResume()
        currentScreen?.onResume()
    }

    override fun onStop() {
        super.onStop()
    }

    /* ------------------------------------------------------------------ */
    /* VireonHost                                                         */
    /* ------------------------------------------------------------------ */

    override fun navigate(destination: Destination) {
        navigateTo(destination)
    }

    override fun openProject(
        projectId: String,
        panel: String?,
        export: Boolean,
        quality: Int?,
        fps: Int?
    ) {
        if (!MainActivity.isValidProjectId(projectId)) {
            notify(getString(R.string.launcher_untitled))
            return
        }
        val intent = Intent(this, MainActivity::class.java)
            .putExtra(MainActivity.EXTRA_PROJECT_ID, projectId.trim())
            .putExtra(MainActivity.EXTRA_OPEN_EDITOR, true)
        panel?.let { intent.putExtra(MainActivity.EXTRA_PANEL, it) }
        export?.let { intent.putExtra(MainActivity.EXTRA_EXPORT, true) }
        quality?.let { intent.putExtra(MainActivity.EXTRA_EXPORT_QUALITY, it) }
        fps?.let { intent.putExtra(MainActivity.EXTRA_EXPORT_FPS, it) }
        startActivity(intent)
    }

    override fun createProject(
        name: String?,
        config: CreationConfig,
        panel: String?,
        export: Boolean,
        quality: Int?,
        fps: Int?
    ) {
        val query = CreationConfig.buildQuery(name, config) +
            (panel?.let { "&panel=" + android.net.Uri.encode(it) } ?: "") +
            (export?.let { "&export=1" } ?: "")
        startActivity(
            Intent(this, MainActivity::class.java)
                .putExtra(MainActivity.EXTRA_LAUNCH_QUERY, query)
        )
    }

    override fun openEditor(
        panel: String?,
        export: Boolean,
        quality: Int?,
        fps: Int?
    ): Boolean {
        val latest = latestProjectId()
        if (latest != null) {
            openProject(latest, panel, export, quality, fps)
            return true
        }
        val config = EditorPrefs.creationConfig(this)
        createProject(null, config, panel, export, quality, fps)
        return false
    }

    override fun latestProjectId(): String? = try {
        val projects = indexStore.read()
        if (projects.length() == 0) null else projects.optJSONObject(0)?.optString("id")
    } catch (_: Exception) {
        null
    }

    override fun requestMediaPermission() {
        if (Build.VERSION.SDK_INT >= 33) {
            mediaPermissionLauncher.launch(
                arrayOf(
                    Manifest.permission.READ_MEDIA_VIDEO,
                    Manifest.permission.READ_MEDIA_IMAGES,
                    Manifest.permission.READ_MEDIA_AUDIO
                )
            )
        } else {
            mediaPermissionLauncher.launch(arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE))
        }
    }

    override fun pickMediaFiles(onPicked: (uris: List<Uri>) -> Unit) {
        mediaPickHandler = onPicked
        pendingMediaPick = true
        val mimeTypes = arrayOf("video/*", "image/*", "audio/*")
        try {
            // Multiple selection keeps studio imports predictable.
            multipleDocumentPicker.launch(mimeTypes)
        } catch (e: Exception) {
            pendingMediaPick = false
            mediaPickHandler = null
        }
    }

    override fun notify(message: CharSequence) = Toast.makeText(this, message, Toast.LENGTH_SHORT).show()

    override fun onPreferencesChanged(recreate: Boolean) {
        if (recreate) recreate()
    }

    override fun setEditorBarVisible(visible: Boolean) {
        EditorPrefs.saveEditorBar(this, visible)
    }

    override fun refreshCurrentScreen() {
        val screen = createScreen(current)
        currentScreen?.onPause()
        currentScreen = screen
        screenContainer.removeAllViews()
        screenContainer.addView(screen.createView())
        screen.onResume()
    }

    /* ------------------------------------------------------------------ */
    /* Navigation                                                         */
    /* ------------------------------------------------------------------ */

    fun navigateTo(destination: Destination) {
        if (navigationInProgress) return
        if (destination == current) return
        navigationInProgress = true
        try {
            current = destination
            showScreen(destination)
            updateTopBar(destination)
            val selected = NavModel.owningDestination(destination)
            if (bottomNav.selectedItemId != menuId(selected)) {
                bottomNav.selectedItemId = menuId(selected)
            }
        } finally {
            navigationInProgress = false
        }
    }

    private fun showScreen(destination: Destination) {
        val screen = createScreen(destination)
        currentScreen?.onPause()
        currentScreen = screen
        screenContainer.removeAllViews()
        screenContainer.addView(screen.createView())
        screen.onResume()
    }

    private fun createScreen(destination: Destination): ShellScreen = when (destination) {
        Destination.HOME -> HomeScreen(this, this)
        Destination.CREATE -> CreateScreen(this, this)
        Destination.MEDIA -> MediaScreen(this, this)
        Destination.STUDIO -> StudioScreen(this, this)
        Destination.EFFECTS -> EffectsScreen(this, this)
        Destination.AUDIO -> AudioScreen(this, this)
        Destination.AI -> AiScreen(this, this)
        Destination.EXPORT -> ExportScreen(this, this)
        Destination.SETTINGS -> SettingsScreen(this, this)
    }

    private fun menuId(destination: Destination): Int = when (destination) {
        Destination.HOME -> R.id.nav_home
        Destination.CREATE -> R.id.nav_create
        Destination.MEDIA -> R.id.nav_media
        Destination.STUDIO, Destination.EFFECTS, Destination.AUDIO, Destination.AI, Destination.EXPORT -> R.id.nav_studio
        Destination.SETTINGS -> R.id.nav_settings
    }

    private fun updateTopBar(destination: Destination) {
        topTitle.text = when (destination) {
            Destination.HOME -> getString(R.string.screen_home_title)
            Destination.CREATE -> getString(R.string.screen_create_title)
            Destination.MEDIA -> getString(R.string.screen_media_title)
            Destination.STUDIO -> getString(R.string.screen_studio_title)
            Destination.EFFECTS -> getString(R.string.screen_effects_title)
            Destination.AUDIO -> getString(R.string.screen_audio_title)
            Destination.AI -> getString(R.string.screen_ai_title)
            Destination.EXPORT -> getString(R.string.screen_export_title)
            Destination.SETTINGS -> getString(R.string.screen_settings_title)
        }
        topSubtitle.text = when (destination) {
            Destination.HOME -> getString(R.string.screen_home_subtitle)
            Destination.CREATE -> getString(R.string.screen_create_subtitle)
            Destination.MEDIA -> getString(R.string.screen_media_subtitle)
            Destination.STUDIO -> getString(R.string.screen_studio_subtitle)
            Destination.EFFECTS -> getString(R.string.screen_effects_subtitle)
            Destination.AUDIO -> getString(R.string.screen_audio_subtitle)
            Destination.AI -> getString(R.string.screen_ai_subtitle)
            Destination.EXPORT -> getString(R.string.screen_export_subtitle)
            Destination.SETTINGS -> getString(R.string.screen_settings_subtitle)
        }
        btnBack.visibility = if (NavModel.isStudioChild(destination)) View.VISIBLE else View.GONE
        btnTopAction.visibility = when (destination) {
            Destination.HOME -> View.VISIBLE
            Destination.MEDIA -> View.VISIBLE
            else -> View.GONE
        }
        btnTopAction.setOnClickListener {
            when (current) {
                Destination.HOME -> refreshCurrentScreen()
                Destination.MEDIA -> requestMediaPermission()
                else -> {}
            }
        }
    }

    private fun applySystemBars() {
        val background = ContextCompat.getColor(this, R.color.bg_dark)
        window.statusBarColor = background
        window.navigationBarColor = background
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
}
