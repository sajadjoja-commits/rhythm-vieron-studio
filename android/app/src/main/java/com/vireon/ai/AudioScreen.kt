package com.vireon.ai

import android.content.Context
import android.media.MediaPlayer
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

class AudioScreen(
    private val context: Context,
    private val host: VireonHost
) : ShellScreen {

    private lateinit var container: LinearLayout
    private lateinit var scroll: ScrollView
    private var player: MediaPlayer? = null

    override fun createView(): View {
        container = Ui.column(context)
        scroll = Ui.scroll(context, container)
        container.addView(sectionTitle(context, context.getString(R.string.screen_audio_title)))
        container.addView(sectionSubtitle(context, context.getString(R.string.screen_audio_subtitle)))
        container.addView(Ui.spacer(context, Ui.SPACE_L))
        container.addView(
            Ui.card(context).apply {
                addView(Ui.title(context, context.getString(R.string.audio_features)))
                Ui.divider(context)
                addView(Ui.body(context, context.getString(R.string.audio_feature_noise_body)))
                addView(Ui.body(context, context.getString(R.string.audio_feature_mix_body)))
                addView(Ui.body(context, context.getString(R.string.audio_feature_wave_body)))
            }
        )
        container.addView(Ui.spacer(context, Ui.SPACE_L))
        container.addView(
            Ui.button(
                context,
                context.getString(R.string.audio_open_tools),
                R.drawable.ic_music,
                primary = true
            ) { host.openEditor(panel = "music") }
        )
        return scroll
    }

    fun refresh() {}

    override fun onPause() {
        player?.release()
        player = null
    }

    private fun sectionTitle(context: Context, value: String): TextView = Ui.heading(context, value)

    private fun sectionSubtitle(context: Context, value: String): TextView =
        Ui.body(context, value).apply { setPadding(0, Ui.dp(context, Ui.SPACE_S), 0, 0) }
}
