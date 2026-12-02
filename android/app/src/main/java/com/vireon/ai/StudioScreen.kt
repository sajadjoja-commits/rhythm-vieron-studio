package com.vireon.ai

import android.content.Context
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

class StudioScreen(
    private val context: Context,
    private val host: VireonHost
) : ShellScreen {

    private lateinit var container: LinearLayout
    private lateinit var scroll: ScrollView

    override fun createView(): View {
        container = Ui.column(context)
        scroll = Ui.scroll(context, container)
        container.addView(sectionTitle(context, context.getString(R.string.screen_studio_title)))
        container.addView(sectionSubtitle(context, context.getString(R.string.screen_studio_subtitle)))
        container.addView(Ui.spacer(context, Ui.SPACE_L))
        container.addView(featureCard(context, R.drawable.ic_effects, context.getString(R.string.screen_effects_title), context.getString(R.string.screen_effects_subtitle)) { host.navigate(Destination.EFFECTS) })
        container.addView(Ui.spacer(context, Ui.SPACE_S))
        container.addView(featureCard(context, R.drawable.ic_music, context.getString(R.string.screen_audio_title), context.getString(R.string.screen_audio_subtitle)) { host.navigate(Destination.AUDIO) })
        container.addView(Ui.spacer(context, Ui.SPACE_S))
        container.addView(featureCard(context, R.drawable.ic_auto_awesome, context.getString(R.string.screen_ai_title), context.getString(R.string.screen_ai_subtitle)) { host.navigate(Destination.AI) })
        container.addView(Ui.spacer(context, Ui.SPACE_S))
        container.addView(featureCard(context, R.drawable.ic_export, context.getString(R.string.screen_export_title), context.getString(R.string.screen_export_subtitle)) { host.navigate(Destination.EXPORT) })
        container.addView(Ui.spacer(context, Ui.SPACE_L))
        container.addView(
            Ui.card(context).apply {
                addView(Ui.body(context, context.getString(R.string.studio_tip)))
            }
        )
        return scroll
    }

    fun refresh() {}

    private fun sectionTitle(context: Context, value: String): TextView = Ui.heading(context, value)

    private fun sectionSubtitle(context: Context, value: String): TextView =
        Ui.body(context, value).apply { setPadding(0, Ui.dp(context, Ui.SPACE_S), 0, 0) }

    private fun featureCard(context: Context, icon: Int, title: String, subtitle: String, onClick: () -> Unit): View {
        val card = Ui.card(context).apply {
            isClickable = true
            isFocusable = true
            setOnClickListener { onClick() }
        }
        val body = Ui.cardBody(context, Ui.SPACE_L)
        body.addView(Ui.iconView(context, icon, VireonTheme.accent(context), 22))
        body.addView(Ui.title(context, title))
        body.addView(Ui.body(context, subtitle).apply { setPadding(0, Ui.dp(context, Ui.SPACE_XS), 0, 0) })
        card.addView(body)
        return card
    }
}
