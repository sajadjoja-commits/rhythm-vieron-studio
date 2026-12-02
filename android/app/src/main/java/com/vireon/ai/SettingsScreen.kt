package com.vireon.ai

import android.content.Context
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

class SettingsScreen(
    private val context: Context,
    private val host: VireonHost
) : ShellScreen {

    private lateinit var container: LinearLayout
    private lateinit var scroll: ScrollView

    override fun createView(): View {
        container = Ui.column(context)
        scroll = Ui.scroll(context, container)
        container.addView(sectionTitle(context, context.getString(R.string.screen_settings_title)))
        container.addView(sectionSubtitle(context, context.getString(R.string.screen_settings_subtitle)))
        container.addView(Ui.spacer(context, Ui.SPACE_L))

        container.addView(sectionTitle(context, context.getString(R.string.settings_appearance)))
        container.addView(
            Ui.card(context).apply {
                addView(Ui.title(context, context.getString(R.string.settings_theme)))
                Ui.divider(context)
                ThemeMode.values().forEach { theme ->
                    addView(
                        Ui.body(context, context.getString(R.string.settings_theme_value, theme.id))
                    )
                }            }
        )
        container.addView(Ui.spacer(context, Ui.SPACE_L))

        container.addView(sectionTitle(context, context.getString(R.string.settings_editor_bar)))
        container.addView(
            Ui.card(context).apply {
                addView(Ui.body(context, context.getString(R.string.settings_editor_bar_hint)))
                Ui.divider(context)
                addView(Ui.body(context, context.getString(R.string.settings_reset)))
            }
        )
        container.addView(Ui.spacer(context, Ui.SPACE_L))

        container.addView(sectionTitle(context, context.getString(R.string.settings_performance)))
        val info = CapabilityReporter.describe(context)
        val device = info.optJSONObject("capabilities")?.optJSONObject("device")
        container.addView(
            Ui.card(context).apply {
                addView(Ui.title(context, context.getString(R.string.settings_device_model)))
                addView(Ui.body(context, context.getString(R.string.launcher_device)))
                addView(Ui.body(context, context.getString(R.string.settings_tier_label)))
                addView(Ui.body(context, context.getString(R.string.settings_memory)))
                addView(Ui.body(context, context.getString(R.string.settings_cores)))
                Ui.divider(context)
                addView(Ui.body(context, context.getString(R.string.settings_free_storage)))
            }
        )
        container.addView(Ui.spacer(context, Ui.SPACE_L))
        return scroll
    }

    fun refresh() {}

    private fun sectionTitle(context: Context, value: String): TextView = Ui.heading(context, value)

    private fun sectionSubtitle(context: Context, value: String): TextView =
        Ui.body(context, value).apply { setPadding(0, Ui.dp(context, Ui.SPACE_S), 0, 0) }
}
