package com.vireon.ai

import android.content.Context
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

class ExportScreen(
    private val context: Context,
    private val host: VireonHost
) : ShellScreen {

    private lateinit var container: LinearLayout
    private lateinit var scroll: ScrollView

    override fun createView(): View {
        container = Ui.column(context)
        scroll = Ui.scroll(context, container)
        container.addView(sectionTitle(context, context.getString(R.string.screen_export_title)))
        container.addView(sectionSubtitle(context, context.getString(R.string.screen_export_subtitle)))
        container.addView(Ui.spacer(context, Ui.SPACE_L))
        container.addView(
            Ui.card(context).apply {
                addView(Ui.title(context, context.getString(R.string.export_quality)))
                addView(Ui.body(context, context.getString(R.string.export_note)))
                Ui.divider(context)
                addView(Ui.body(context, context.getString(R.string.export_fast_path)))
                addView(Ui.body(context, context.getString(R.string.export_fast_path_on)))
                addView(Ui.body(context, context.getString(R.string.export_fast_path_off)))
            }
        )
        container.addView(Ui.spacer(context, Ui.SPACE_L))
        container.addView(
            Ui.button(
                context,
                context.getString(R.string.export_open),
                R.drawable.ic_export,
                primary = true
            ) { host.openEditor(panel = "export", export = true) }
        )
        return scroll
    }

    fun refresh() {}

    private fun sectionTitle(context: Context, value: String): TextView = Ui.heading(context, value)

    private fun sectionSubtitle(context: Context, value: String): TextView =
        Ui.body(context, value).apply { setPadding(0, Ui.dp(context, Ui.SPACE_S), 0, 0) }
}
