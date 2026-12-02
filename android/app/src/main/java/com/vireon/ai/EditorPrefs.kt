package com.vireon.ai

import android.content.Context
import android.content.SharedPreferences
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.os.LocaleListCompat

/** A quick action shown in the native editor bar. */
enum class EditorAction(val id: String, val labelAr: String, val labelEn: String, val iconRes: Int) {
    UNDO("undo", "تراجع", "Undo", R.drawable.ic_undo),
    REDO("redo", "إعادة", "Redo", R.drawable.ic_redo),
    SPLIT("split", "تقسيم", "Split", R.drawable.ic_split),
    DELETE("delete", "حذف", "Delete", R.drawable.ic_delete),
    EXPORT("export", "تصدير", "Export", R.drawable.ic_export),
    AI("ai", "ذكاء", "AI", R.drawable.ic_ai),
    CAPTION("caption", "نص", "Text", R.drawable.ic_text),
    MUSIC("music", "صوت", "Audio", R.drawable.ic_music),
    FILTER("filter", "فلتر", "Filter", R.drawable.ic_filter),
    VFX("vfx", "مؤثر", "VFX", R.drawable.ic_effects),
    OVERLAY("overlay", "طبقة", "Overlay", R.drawable.ic_layers),
    IMPORT("import", "استيراد", "Import", R.drawable.ic_upload);

    companion object {
        fun fromId(id: String): EditorAction? = entries.firstOrNull { it.id == id }

        val DEFAULT_IDS: List<String> = listOf("undo", "redo", "split", "delete", "export")

        /** Dedupe, drop unknown ids and keep at most six actions. */
        fun sanitize(ids: List<String>): List<EditorAction> {
            val seen = LinkedHashSet<EditorAction>()
            for (id in ids) {
                val action = fromId(id) ?: continue
                seen.add(action)
                if (seen.size == 6) break
            }
            return if (seen.size >= 2) seen.toList() else DEFAULT_IDS.mapNotNull { fromId(it) }
        }
    }
}

enum class ThemeMode(val id: String) {
    DARK("dark"),
    LIGHT("light"),
    SYSTEM("system");

    companion object {
        fun fromId(id: String?): ThemeMode = entries.firstOrNull { it.id == id } ?: DARK
    }
}

enum class LanguageMode(val id: String) {
    SYSTEM("system"),
    ARABIC("ar"),
    ENGLISH("en");

    companion object {
        fun fromId(id: String?): LanguageMode = entries.firstOrNull { it.id == id } ?: SYSTEM
    }
}

/**
 * Small, synchronous preference store for native presentation choices.
 * Project content is never stored here.
 */
object EditorPrefs {

    private const val FILE = "vireon_native_prefs"
    private const val KEY_THEME = "theme"
    private const val KEY_LANGUAGE = "language"
    private const val KEY_ACTIONS = "editor_actions"
    private const val KEY_ASPECT = "create_aspect"
    private const val KEY_RESOLUTION = "create_resolution"
    private const val KEY_FPS = "create_fps"
    private const val KEY_SOURCE = "create_source"
    private const val KEY_EDITOR_BAR = "editor_bar"

    private fun prefs(context: Context): SharedPreferences =
        context.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    fun theme(context: Context): ThemeMode =
        ThemeMode.fromId(prefs(context).getString(KEY_THEME, ThemeMode.DARK.id))

    fun language(context: Context): LanguageMode =
        LanguageMode.fromId(prefs(context).getString(KEY_LANGUAGE, LanguageMode.SYSTEM.id))

    fun actions(context: Context): List<EditorAction> {
        val stored = prefs(context).getStringSet(KEY_ACTIONS, null)
        return if (stored.isNullOrEmpty()) {
            EditorAction.sanitize(EditorAction.DEFAULT_IDS)
        } else {
            // Order is part of the design: keep the order the user saved.
            val ordered = prefs(context).getString(KEY_ACTIONS + "_order", null)
            val ids = ordered?.split(",")?.filter { it.isNotBlank() } ?: stored.toList()
            EditorAction.sanitize(ids)
        }
    }

    fun saveActions(context: Context, actions: List<EditorAction>) {
        val sanitized = EditorAction.sanitize(actions.map { it.id })
        prefs(context).edit()
            .putStringSet(KEY_ACTIONS, sanitized.map { it.id }.toSet())
            .putString(KEY_ACTIONS + "_order", sanitized.joinToString(",") { it.id })
            .apply()
    }

    fun creationConfig(context: Context): CreationConfig = CreationConfig.sanitize(
        prefs(context).getString(KEY_ASPECT, null),
        prefs(context).getInt(KEY_RESOLUTION, 1080),
        prefs(context).getInt(KEY_FPS, 30),
        prefs(context).getString(KEY_SOURCE, CreationConfig.SOURCE_BLANK)
    )

    fun saveCreationConfig(context: Context, config: CreationConfig) {
        prefs(context).edit()
            .putString(KEY_ASPECT, config.aspect)
            .putInt(KEY_RESOLUTION, config.resolution)
            .putInt(KEY_FPS, config.fps)
            .putString(KEY_SOURCE, config.source)
            .apply()
    }

    fun editorBarEnabled(context: Context): Boolean =
        prefs(context).getBoolean(KEY_EDITOR_BAR, true)

    fun saveEditorBar(context: Context, enabled: Boolean) {
        prefs(context).edit().putBoolean(KEY_EDITOR_BAR, enabled).apply();
    }

    fun saveTheme(context: Context, mode: ThemeMode) {
        prefs(context).edit().putString(KEY_THEME, mode.id).apply()
    }

    fun saveLanguage(context: Context, mode: LanguageMode) {
        prefs(context).edit().putString(KEY_LANGUAGE, mode.id).apply()
    }

    /** Apply the saved theme; safe to call before the activity is created. */
    fun applyTheme(context: Context) {
        val mode = when (theme(context)) {
            ThemeMode.DARK -> AppCompatDelegate.MODE_NIGHT_YES
            ThemeMode.LIGHT -> AppCompatDelegate.MODE_NIGHT_NO
            ThemeMode.SYSTEM -> AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM
        }
        if (AppCompatDelegate.getDefaultNightMode() != mode) {
            AppCompatDelegate.setDefaultNightMode(mode)
        }
    }

    /** Apply the saved language; an empty locale list means "follow system". */
    fun applyLanguage(context: Context) {
        val tags = when (language(context)) {
            LanguageMode.ARABIC -> "ar"
            LanguageMode.ENGLISH -> "en"
            LanguageMode.SYSTEM -> ""
        }
        val locales = if (tags.isBlank()) {
            LocaleListCompat.getEmptyLocaleList()
        } else {
            LocaleListCompat.forLanguageTags(tags)
        }
        if (AppCompatDelegate.getApplicationLocales() != locales) {
            AppCompatDelegate.setApplicationLocales(locales)
        }
    }
}
