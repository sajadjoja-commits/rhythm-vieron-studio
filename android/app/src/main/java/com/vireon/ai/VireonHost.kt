package com.vireon.ai

import android.view.View

/**
 * Contract between the native shell and the individual screens.
 *
 * Screens never start activities or touch the WebView directly; every real
 * action goes through the host so navigation, permissions and editor launch
 * parameters stay in one place.
 */
interface VireonHost {

    fun navigate(destination: Destination)

    /** Opens a saved project in the real web editor. */
    fun openProject(
        projectId: String,
        panel: String? = null,
        export: Boolean = false,
        quality: Int? = null,
        fps: Int? = null
    )

    /** Creates a project with validated settings and opens the real editor. */
    fun createProject(
        name: String?,
        config: CreationConfig,
        panel: String? = null,
        export: Boolean = false,
        quality: Int? = null,
        fps: Int? = null
    )

    /** Opens the most recent project, or a blank one when none exists. */
    fun openEditor(
        panel: String? = null,
        export: Boolean = false,
        quality: Int? = null,
        fps: Int? = null
    ): Boolean

    fun latestProjectId(): String?

    fun requestMediaPermission()

    /**
     * Opens the system document picker; [onPicked] receives the selected
     * media URIs once the user completes the system sheet.
     */
    fun pickMediaFiles(onPicked: (uris: List<android.net.Uri>) -> Unit)

    fun notify(message: CharSequence)

    /** Applies a theme/language change; recreates the shell when needed. */
    fun onPreferencesChanged(recreate: Boolean)

    /** Shows or hides the native editor action bar (the web editor stays the source of truth). */
    fun setEditorBarVisible(visible: Boolean)

    /** Rebuilds the current screen after an external change (e.g. permission). */
    fun refreshCurrentScreen()
}

/** Lifecycle-aware screen hosted inside the shell's content container. */
interface ShellScreen {
    fun createView(): View
    fun onResume() {}
    fun onPause() {}
    fun onDestroy() {}
}
