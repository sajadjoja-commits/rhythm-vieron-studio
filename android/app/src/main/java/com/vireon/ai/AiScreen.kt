package com.vireon.ai

import android.content.Context
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

class AiScreen(
    private val context: Context,
    private val host: VireonHost
) : ShellScreen {

    private lateinit var container: LinearLayout
    private lateinit var scroll: ScrollView

    override fun createView(): View {
        container = Ui.column(context)
        scroll = Ui.scroll(context, container)
        val summary = ModelInventory.summary(context)
        container.addView(sectionTitle(context, context.getString(R.string.screen_ai_title)))
        container.addView(sectionSubtitle(context, context.getString(R.string.screen_ai_subtitle)))
        container.addView(Ui.spacer(context, Ui.SPACE_L))
        container.addView(
            Ui.card(context).apply {
                addView(Ui.title(context, context.getString(R.string.ai_models)))
                Ui.divider(context)
                summary.groups.forEach { group ->
                    addView(Ui.body(context, context.getString(R.string.ai_models_count, group.files, group.name)))
                }
                Ui.divider(context)
                addView(Ui.body(context, context.getString(R.string.ai_runtime_web)))
                addView(Ui.body(context, context.getString(R.string.ai_native_note)))
            }
        )
        container.addView(Ui.spacer(context, Ui.SPACE_L))
        container.addView(
            Ui.button(
                context,
                context.getString(R.string.ai_open_studio),
                R.drawable.ic_auto_awesome,
                primary = true
            ) { host.openEditor(panel = "ai") }
        )
        return scroll
    }

    fun refresh() {}

    private fun sectionTitle(context: Context, value: String): TextView = Ui.heading(context, value)

    private fun sectionSubtitle(context: Context, value: String): TextView =
        Ui.body(context, value).apply { setPadding(0, Ui.dp(context, Ui.SPACE_S), 0, 0) }
}
