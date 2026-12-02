package com.vireon.ai

import android.app.AlertDialog
import android.content.Context
import android.os.Build
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.io.File

/**
 * Home: the real project index, device capabilities and shortcuts into the
 * native flows. Every number comes from the index mirror or the capability
 * reporter; an empty index shows an empty state instead of placeholder rows.
 */
class HomeScreen(
    private val activity: LauncherActivity,
    private val host: VireonHost
) : ShellScreen {

    private val indexStore = ProjectIndexStore(File(activity.filesDir, "projects/index.json"))
    private lateinit var container: LinearLayout
    private lateinit var scroll: ScrollView

    override fun createView(): View {
        container = Ui.column(activity)
        scroll = Ui.scroll(activity, container)
        render()
        return scroll
    }

    override fun onResume() = render()

    private fun render() {
        if (!::container.isInitialized) return
        container.removeAllViews()
        val projects = try {
            indexStore.read()
        } catch (_: Exception) {
            org.json.JSONArray()
        }
        val summary = ModelInventory.summary(activity)
        val info = CapabilityReporter.describe(activity)
        val device = info.optJSONObject("capabilities")?.optJSONObject("device")
        val storage = info.optJSONObject("capabilities")?.optJSONObject("storage")

        container.addView(buildHero(projects.length()))
        container.addView(Ui.spacer(activity, Ui.SPACE_XL))
        container.addView(buildStats(projects.length(), summary, storage))
        container.addView(Ui.sectionHeader(activity, activity.getString(R.string.home_quick_actions)))
        container.addView(buildQuickActions())
        container.addView(Ui.sectionHeader(activity, activity.getString(R.string.home_recent)))
        if (projects.length() == 0) {
            container.addView(
                Ui.emptyState(
                    activity,
                    activity.getString(R.string.home_empty_title),
                    activity.getString(R.string.home_empty_body),
                    activity.getString(R.string.action_new_project)
                ) { host.navigate(Destination.CREATE) }
            )
        } else {
            val visible = minOf(projects.length(), 5)
            for (i in 0 until visible) {
                val project = projects.optJSONObject(i) ?: continue
                container.addView(buildProjectCard(project))
                container.addView(Ui.spacer(activity, Ui.SPACE_S))
            }
            if (projects.length() > visible) {
                container.addView(
                    Ui.link(activity, activity.getString(R.string.action_view_all)) {
                        showAllProjects(projects)
                    }
                )
            }
        }
        container.addView(Ui.sectionHeader(activity, activity.getString(R.string.home_device)))
        container.addView(buildDeviceCard(device, storage, info.optInt("protocolVersion", 0)))
    }

    /* ------------------------------------------------------------------ */
    /* Sections                                                            */
    /* ------------------------------------------------------------------ */

    private fun buildHero(projectCount: Int): View {
        val card = Ui.card(activity)
        val body = Ui.cardBody(activity, Ui.SPACE_XL).apply {
            background = android.graphics.drawable.GradientDrawable().apply {
                cornerRadius = Ui.dp(activity, Ui.RADIUS_L).toFloat()
                setColor(VireonTheme.surface(activity))
                setStroke(Ui.dp(activity, 1), VireonTheme.border(activity))
            }
        }
        val top = Ui.row(activity)
        val badge = TextView(activity).apply {
            text = "V"
            gravity = Gravity.CENTER
            setTextColor(VireonTheme.onAccent())
            textSize = 20f
            typeface = VireonTheme.typefaceBold()
            background = android.graphics.drawable.GradientDrawable().apply {
                cornerRadius = Ui.dp(activity, Ui.RADIUS_M).toFloat()
                setColor(VireonTheme.accent(activity))
            }
            layoutParams = LinearLayout.LayoutParams(Ui.dp(activity, 48), Ui.dp(activity, 48))
        }
        top.addView(badge)
        val titles = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
                .apply { marginStart = Ui.dp(activity, Ui.SPACE_M) }
            addView(Ui.heading(activity, activity.getString(R.string.screen_home_title)))
            addView(
                Ui.body(activity, activity.getString(R.string.screen_home_subtitle)).apply {
                    setPadding(0, Ui.dp(activity, 2), 0, 0)
                }
            )
        }
        top.addView(titles)
        top.addView(Ui.badge(activity, activity.getString(R.string.home_device_ready), VireonTheme.success(activity)))
        body.addView(top)

        body.addView(Ui.spacer(activity, Ui.SPACE_L))
        val actions = Ui.row(activity)
        val primary = Ui.button(
            activity,
            activity.getString(R.string.action_new_project),
            R.drawable.ic_add_circle,
            primary = true
        ) { host.navigate(Destination.CREATE) }
        primary.layoutParams = LinearLayout.LayoutParams(0, Ui.dp(activity, 44), 1f)
        actions.addView(primary)
        val latest = host.latestProjectId()
        val open = Ui.button(
            activity,
            activity.getString(R.string.action_open_editor),
            R.drawable.ic_video,
            primary = false,
            enabled = true
        ) {
            if (latest != null) host.openProject(latest) else host.navigate(Destination.CREATE)
        }
        open.layoutParams = LinearLayout.LayoutParams(0, Ui.dp(activity, 44), 1f)
            .apply { marginStart = Ui.dp(activity, Ui.SPACE_S) }
        actions.addView(open)
        body.addView(actions)
        card.addView(body)
        return card
    }

    private fun buildStats(
        projectCount: Int,
        models: ModelSummary,
        storage: org.json.JSONObject?
    ): View {
        val card = Ui.card(activity)
        val body = Ui.cardBody(activity)
        val row = Ui.row(activity)
        row.addView(
            Ui.stat(
                activity,
                activity.getString(R.string.home_stats_projects),
                projectCount.toString()
            )
        )
        row.addView(
            Ui.stat(
                activity,
                activity.getString(R.string.home_stats_models),
                Format.bytes(models.totalBytes),
                VireonTheme.accentSecondary(activity)
            )
        )
        row.addView(
            Ui.stat(
                activity,
                activity.getString(R.string.home_stats_storage),
                Format.bytes(storage?.optLong("freeBytes", 0L) ?: 0L),
                VireonTheme.success(activity)
            )
        )
        body.addView(row)
        card.addView(body)
        return card
    }

    private fun buildQuickActions(): View {
        val grid = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
        }
        val first = Ui.row(activity)
        first.addView(
            quickAction(
                R.drawable.ic_video_library,
                activity.getString(R.string.screen_media_title),
                activity.getString(R.string.screen_media_subtitle)
            ) { host.navigate(Destination.MEDIA) },
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        )
        first.addView(
            quickAction(
                R.drawable.ic_effects,
                activity.getString(R.string.screen_effects_title),
                activity.getString(R.string.screen_effects_subtitle)
            ) { host.navigate(Destination.EFFECTS) },
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
                .apply { marginStart = Ui.dp(activity, Ui.SPACE_S) }
        )
        grid.addView(first)
        val second = Ui.row(activity).apply {
            setPadding(0, Ui.dp(activity, Ui.SPACE_S), 0, 0)
        }
        second.addView(
            quickAction(
                R.drawable.ic_auto_awesome,
                activity.getString(R.string.screen_ai_title),
                activity.getString(R.string.screen_ai_subtitle)
            ) { host.navigate(Destination.AI) },
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        )
        second.addView(
            quickAction(
                R.drawable.ic_export,
                activity.getString(R.string.screen_export_title),
                activity.getString(R.string.screen_export_subtitle)
            ) { host.navigate(Destination.EXPORT) },
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
                .apply { marginStart = Ui.dp(activity, Ui.SPACE_S) }
        )
        grid.addView(second)
        return grid
    }

    private fun quickAction(icon: Int, title: String, subtitle: String, onClick: () -> Unit): View {
        val card = Ui.card(activity).apply {
            isClickable = true
            isFocusable = true
            setOnClickListener { onClick() }
        }
        val body = Ui.cardBody(activity, Ui.SPACE_M)
        body.addView(Ui.iconView(activity, icon, VireonTheme.accent(activity), 22))
        body.addView(
            Ui.text(activity, title, 13f, VireonTheme.text(activity), medium = true).apply {
                setPadding(0, Ui.dp(activity, Ui.SPACE_S), 0, 0)
            }
        )
        body.addView(Ui.body(activity, subtitle).apply { maxLines = 2 })
        card.addView(body)
        return card
    }

    private fun buildProjectCard(project: org.json.JSONObject): View {
        val id = project.optString("id")
        val name = project.optString("name").ifBlank { activity.getString(R.string.launcher_untitled) }
        val duration = project.optDouble("duration", 0.0)
        val updatedAt = project.optLong("updatedAt", 0L)
        val card = Ui.card(activity).apply {
            isClickable = true
            isFocusable = true
            contentDescription = name
            setOnClickListener { host.openProject(id) }
        }
        val body = Ui.cardBody(activity, Ui.SPACE_M)
        val row = Ui.row(activity)
        val badge = TextView(activity).apply {
            text = name.trim().take(1).uppercase()
            gravity = Gravity.CENTER
            setTextColor(VireonTheme.accent(activity))
            textSize = 16f
            typeface = VireonTheme.typefaceBold()
            background = android.graphics.drawable.GradientDrawable().apply {
                cornerRadius = Ui.dp(activity, Ui.RADIUS_M).toFloat()
                setColor(VireonTheme.accentSoft(activity))
            }
            layoutParams = LinearLayout.LayoutParams(Ui.dp(activity, 42), Ui.dp(activity, 42))
        }
        row.addView(badge)
        val text = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
                .apply { marginStart = Ui.dp(activity, Ui.SPACE_M) }
            addView(Ui.title(activity, name))
            addView(
                Ui.body(activity, buildString {
                    append(activity.getString(R.string.launcher_duration, Format.duration(duration)))
                    if (updatedAt > 0) {
                        append("  ·  ")
                        append(Format.date(updatedAt))
                    }
                }).apply { setPadding(0, Ui.dp(activity, 2), 0, 0) }
            )
        }
        row.addView(text)
        row.addView(Ui.iconView(activity, R.drawable.ic_chevron_right, VireonTheme.textMuted(activity), 20))
        body.addView(row)
        card.addView(body)
        return card
    }

    private fun buildDeviceCard(
        device: org.json.JSONObject?,
        storage: org.json.JSONObject?,
        protocol: Int
    ): View {
        val card = Ui.card(activity)
        val body = Ui.cardBody(activity)
        val model = listOf(Build.MANUFACTURER, Build.MODEL)
            .filter { it.isNotBlank() }
            .joinToString(" ")
            .ifBlank { activity.getString(R.string.launcher_device_unknown) }
        body.addView(Ui.title(activity, model))
        body.addView(
            Ui.body(activity, buildString {
                append(activity.getString(R.string.settings_tier_label))
                append(": ")
                append(device?.optString("performanceTier").orEmpty().ifBlank { "—" })
                append("  ·  ")
                append(activity.getString(R.string.settings_cores))
                append(": ")
                append(device?.optInt("cpuCores", 0) ?: 0)
                append("  ·  ")
                append(activity.getString(R.string.settings_protocol))
                append(": v")
                append(protocol)
            }).apply { setPadding(0, Ui.dp(activity, Ui.SPACE_XS), 0, 0) }
        )
        body.addView(Ui.divider(activity))
        val row = Ui.row(activity)
        row.addView(
            Ui.stat(
                activity,
                activity.getString(R.string.settings_memory),
                Format.bytes((device?.optLong("availableMemoryMB", 0L) ?: 0L) * 1024L * 1024L)
            )
        )
        row.addView(
            Ui.stat(
                activity,
                activity.getString(R.string.settings_free_storage),
                Format.bytes(storage?.optLong("freeBytes", 0L) ?: 0L)
            )
        )
        body.addView(row)
        card.addView(body)
        return card
    }

    private fun showAllProjects(projects: org.json.JSONArray) {
        val content = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(Ui.dp(activity, Ui.SPACE_XL), Ui.dp(activity, Ui.SPACE_S), Ui.dp(activity, Ui.SPACE_XL), 0)
        }
        for (i in 0 until projects.length()) {
            val project = projects.optJSONObject(i) ?: continue
            content.addView(buildProjectCard(project))
            content.addView(Ui.spacer(activity, Ui.SPACE_S))
        }
        AlertDialog.Builder(activity)
            .setTitle(activity.getString(R.string.home_projects))
            .setView(Ui.scroll(activity, content))
            .setNegativeButton(activity.getString(R.string.action_close), null)
            .show()
    }
}
