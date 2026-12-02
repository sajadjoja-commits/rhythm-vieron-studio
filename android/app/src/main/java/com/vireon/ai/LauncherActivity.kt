package com.vireon.ai

import android.content.Intent
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.graphics.ColorUtils
import androidx.core.view.WindowCompat
import com.google.android.material.button.MaterialButton
import com.google.android.material.card.MaterialCardView
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.text.DateFormat
import java.util.Date
import java.util.Locale

/**
 * Native Android launcher.
 *
 * Shows real device capabilities and the saved-project index that the shared
 * web editor mirrors through `VireonProjects`. It does not own project content:
 * tapping a project opens the editor, which loads the real project from
 * IndexedDB. If the index is empty, the empty state is shown instead of fake
 * rows.
 */
class LauncherActivity : AppCompatActivity() {

    companion object {
        /** Keep the launcher fast; the full list stays in the web Projects screen. */
        private const val MAX_VISIBLE_PROJECTS = 50
    }

    private lateinit var projectList: LinearLayout
    private lateinit var emptyProjects: View
    private lateinit var projectCount: TextView
    private lateinit var deviceTitle: TextView
    private lateinit var deviceDetail: TextView
    private lateinit var storageDetail: TextView

    private val indexStore by lazy {
        ProjectIndexStore(File(filesDir, "projects/index.json"))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_launcher)
        applySystemBars()

        projectList = findViewById(R.id.projectList)
        emptyProjects = findViewById(R.id.emptyProjects)
        projectCount = findViewById(R.id.projectCount)
        deviceTitle = findViewById(R.id.deviceTitle)
        deviceDetail = findViewById(R.id.deviceDetail)
        storageDetail = findViewById(R.id.storageDetail)

        findViewById<MaterialButton>(R.id.btnNewProject).setOnClickListener { openNewProject() }
        findViewById<MaterialButton>(R.id.btnOpenLast).setOnClickListener { openMostRecentOrNew() }
        findViewById<MaterialButton>(R.id.btnRefresh).setOnClickListener { renderProjects() }

        renderCapabilities()
    }

    override fun onResume() {
        super.onResume()
        // The editor may have autosaved while this activity was stopped.
        renderProjects()
    }

    /* ------------------------------------------------------------------ */
    /* Capabilities                                                       */
    /* ------------------------------------------------------------------ */

    private fun renderCapabilities() {
        val info = CapabilityReporter.describe(this)
        val capabilities = info.optJSONObject("capabilities")
        val device = capabilities?.optJSONObject("device")
        val storage = capabilities?.optJSONObject("storage")

        val model = listOf(Build.MANUFACTURER, Build.MODEL)
            .filter { it.isNotBlank() }
            .joinToString(" ")
            .ifBlank { getString(R.string.launcher_device_unknown) }

        deviceTitle.text = model

        val protocol = info.optInt("protocolVersion", 0)
        val tier = device?.optString("performanceTier").orEmpty().ifBlank { "unknown" }
        val cores = device?.optInt("cpuCores", 0) ?: 0
        val availableMb = device?.optLong("availableMemoryMB", 0L) ?: 0L
        val totalMb = device?.optLong("totalMemoryMB", 0L) ?: 0L

        deviceDetail.text = buildString {
            append(getString(R.string.launcher_protocol))
            append(": v")
            append(protocol)
            append("  |  ")
            append(getString(R.string.launcher_tier))
            append(": ")
            append(tier)
            append('\n')
            append(getString(R.string.launcher_memory))
            append(": ")
            append(formatBytes(availableMb * 1024L * 1024L))
            append(" / ")
            append(formatBytes(totalMb * 1024L * 1024L))
            if (cores > 0) {
                append("  |  ")
                append(cores)
                append(" cores")
            }
        }

        val freeBytes = storage?.optLong("freeBytes", 0L) ?: 0L
        val totalBytes = storage?.optLong("totalBytes", 0L) ?: 0L
        storageDetail.text = buildString {
            append(getString(R.string.launcher_storage))
            append(": ")
            append(formatBytes(freeBytes))
            append(" / ")
            append(formatBytes(totalBytes))
        }
    }

    /* ------------------------------------------------------------------ */
    /* Projects                                                           */
    /* ------------------------------------------------------------------ */

    private fun renderProjects() {
        val projects = try {
            indexStore.read()
        } catch (_: Exception) {
            JSONArray()
        }

        projectCount.text = getString(R.string.launcher_project_count, projects.length())
        projectList.removeAllViews()

        if (projects.length() == 0) {
            emptyProjects.visibility = View.VISIBLE
            return
        }
        emptyProjects.visibility = View.GONE

        val visibleCount = minOf(projects.length(), MAX_VISIBLE_PROJECTS)
        for (i in 0 until visibleCount) {
            val project = projects.optJSONObject(i) ?: continue
            projectList.addView(buildProjectCard(project))
        }
    }

    private fun buildProjectCard(project: JSONObject): View {
        val id = project.optString("id")
        val name = project.optString("name").ifBlank { getString(R.string.launcher_untitled) }
        val duration = project.optDouble("duration", 0.0)
        val updatedAt = project.optLong("updatedAt", 0L)

        val card = MaterialCardView(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(10) }
            setCardBackgroundColor(ContextCompat.getColor(context, R.color.card_bg))
            setStrokeColor(ContextCompat.getColor(context, R.color.card_border))
            strokeWidth = dp(1)
            radius = dp(18).toFloat()
            cardElevation = 0f
            isClickable = true
            isFocusable = true
            contentDescription = name
            setOnClickListener { openProject(id) }
        }

        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(14), dp(14), dp(14), dp(14))
        }

        val badge = TextView(this).apply {
            text = name.trim().take(1).uppercase(Locale.getDefault()).ifBlank { "V" }
            gravity = Gravity.CENTER
            setTextColor(ContextCompat.getColor(context, R.color.accent_blue))
            textSize = 17f
            setTypeface(typeface, android.graphics.Typeface.BOLD)
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(
                    ColorUtils.setAlphaComponent(
                        ContextCompat.getColor(context, R.color.accent_blue),
                        40
                    )
                )
            }
            layoutParams = LinearLayout.LayoutParams(dp(42), dp(42))
        }

        val textColumn = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
                .apply { marginStart = dp(12) }
        }

        val nameView = TextView(this).apply {
            text = name
            setTextColor(ContextCompat.getColor(context, R.color.text_white))
            textSize = 15f
            setTypeface(typeface, android.graphics.Typeface.BOLD)
            maxLines = 2
        }

        val metaView = TextView(this).apply {
            text = buildString {
                append(getString(R.string.launcher_duration, formatDuration(duration)))
                if (updatedAt > 0) {
                    append("  |  ")
                    append(getString(R.string.launcher_last_updated, formatDate(updatedAt)))
                }
            }
            setTextColor(ContextCompat.getColor(context, R.color.text_secondary))
            textSize = 11.5f
            setPadding(0, dp(4), 0, 0)
        }

        textColumn.addView(nameView)
        textColumn.addView(metaView)

        val openButton = MaterialButton(
            this,
            null,
            com.google.android.material.R.attr.materialButtonOutlinedStyle
        ).apply {
            text = getString(R.string.launcher_open)
            textSize = 12f
            minWidth = 0
            minimumWidth = 0
            setPadding(dp(14), 0, dp(14), 0)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                dp(38)
            ).apply { marginStart = dp(10) }
            setOnClickListener { openProject(id) }
        }

        row.addView(badge)
        row.addView(textColumn)
        row.addView(openButton)
        card.addView(row)
        return card
    }

    private fun openMostRecentOrNew() {
        val projects = try {
            indexStore.read()
        } catch (_: Exception) {
            JSONArray()
        }
        val mostRecent = projects.optJSONObject(0)
        val id = mostRecent?.optString("id").orEmpty()
        if (id.isNotBlank()) openProject(id) else openNewProject()
    }

    private fun openProject(projectId: String) {
        if (!ProjectIndexStore.isValidId(projectId)) return
        startActivity(
            Intent(this, MainActivity::class.java)
                .putExtra(MainActivity.EXTRA_PROJECT_ID, projectId)
                .putExtra(MainActivity.EXTRA_OPEN_EDITOR, true)
        )
    }

    private fun openNewProject() {
        startActivity(
            Intent(this, MainActivity::class.java)
                .putExtra(MainActivity.EXTRA_NEW_PROJECT, true)
                .putExtra(MainActivity.EXTRA_OPEN_EDITOR, true)
        )
    }

    /* ------------------------------------------------------------------ */
    /* Formatting                                                         */
    /* ------------------------------------------------------------------ */

    private fun applySystemBars() {
        val background = ContextCompat.getColor(this, R.color.bg_dark)
        window.statusBarColor = background
        window.navigationBarColor = background
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }
    }

    private fun formatDate(epochMs: Long): String = try {
        DateFormat.getDateInstance(DateFormat.MEDIUM).format(Date(epochMs))
    } catch (_: Exception) {
        "—"
    }

    private fun formatDuration(seconds: Double): String {
        val total = seconds.takeIf { it.isFinite() && it > 0 }?.toLong() ?: 0L
        val hours = total / 3600
        val minutes = (total % 3600) / 60
        val secs = total % 60
        return if (hours > 0) {
            String.format(Locale.US, "%d:%02d:%02d", hours, minutes, secs)
        } else {
            String.format(Locale.US, "%d:%02d", minutes, secs)
        }
    }

    private fun formatBytes(bytes: Long): String {
        if (bytes <= 0) return "—"
        val units = arrayOf("B", "KB", "MB", "GB", "TB")
        var value = bytes.toDouble()
        var unit = 0
        while (value >= 1024.0 && unit < units.lastIndex) {
            value /= 1024.0
            unit++
        }
        return String.format(
            Locale.US,
            if (unit == 0) "%.0f %s" else "%.1f %s",
            value,
            units[unit]
        )
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
}
