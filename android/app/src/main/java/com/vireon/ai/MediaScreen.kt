package com.vireon.ai

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.media.MediaPlayer
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.text.Editable
import android.text.TextWatcher
import android.view.View
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.VideoView
import java.io.File
import java.util.concurrent.Executors

class MediaScreen(
    private val context: Context,
    private val host: VireonHost
) : ShellScreen {

    private lateinit var container: LinearLayout
    private lateinit var scroll: ScrollView
    private lateinit var listContainer: LinearLayout

    private var kind: String = "all"
    private var sort: String = "newest"
    private var query: String = ""
    private var items: List<MediaEntry> = emptyList()

    private val handler = Handler(Looper.getMainLooper())
    private val executor = Executors.newSingleThreadExecutor()
    private var player: MediaPlayer? = null

    override fun createView(): View {
        container = Ui.column(context)
        scroll = Ui.scroll(context, container)
        listContainer = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
        render()
        return scroll
    }

    fun refresh() {
        executor.execute {
            val entries = MediaRepository.query(context, MediaKind.from(kind))
            handler.post {
                items = entries
                render()
            }
        }
    }

    override fun onResume() = refresh()

    override fun onDestroy() {
        runCatching { player?.release() }
        runCatching { executor.shutdownNow() }
    }

    private fun render() {
        if (!::container.isInitialized) return
        container.removeAllViews()
        container.addView(sectionTitle(context, context.getString(R.string.screen_media_title)))
        container.addView(sectionSubtitle(context, context.getString(R.string.screen_media_subtitle)))
        container.addView(Ui.spacer(context, Ui.SPACE_L))
        container.addView(filterRow(context))
        container.addView(sortRow(context))
        val search = EditText(context).apply {
            hint = context.getString(R.string.media_search_hint)
            setText(query)
            setTextColor(context.getColor(R.color.text_white))
            textSize = 13f
            setPadding(Ui.dp(context, Ui.SPACE_M), Ui.dp(context, 40), Ui.dp(context, Ui.SPACE_M), Ui.dp(context, Ui.SPACE_M))
            background = android.graphics.drawable.GradientDrawable().apply {
                cornerRadius = Ui.dp(context, Ui.RADIUS_M).toFloat()
                setColor(context.getColor(R.color.surface_alt))
                setStroke(Ui.dp(context, 1), context.getColor(R.color.card_border))
            }
            addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
                override fun afterTextChanged(s: Editable?) {
                    query = s?.toString().orEmpty()
                    render()
                }
            })
        }
        container.addView(search)
        container.addView(Ui.spacer(context, Ui.SPACE_S))
        container.addView(listContainer)

        if (MediaRepository.hasPermission(context)) {
            refresh()
        } else {
            container.addView(
                Ui.emptyState(
                    context,
                    context.getString(R.string.media_permission_title),
                    context.getString(R.string.media_permission_body),
                    context.getString(R.string.action_allow)
                ) { host.requestMediaPermission() }
            )
        }
    }

    private fun filterRow(context: Context): LinearLayout {
        val container = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
        val filters = listOf(
            "all" to context.getString(R.string.media_all),
            "video" to context.getString(R.string.media_videos),
            "image" to context.getString(R.string.media_images),
            "audio" to context.getString(R.string.media_audio)
        )
        val row1 = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL }
        val row2 = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL }
        var current = row1
        var index = 0
        for ((id, label) in filters) {
            val isSelected = id == kind
            val view = TextView(context).apply {
                text = label
                textSize = 12f
                gravity = android.view.Gravity.CENTER
                setTextColor(if (isSelected) VireonTheme.onAccent() else VireonTheme.text(context))
                background = android.graphics.drawable.GradientDrawable().apply {
                    cornerRadius = Ui.dp(context, Ui.RADIUS_M).toFloat()
                    setColor(if (isSelected) VireonTheme.accent(context) else VireonTheme.surfaceAlt(context))
                    setStroke(Ui.dp(context, 1), if (isSelected) VireonTheme.accent(context) else VireonTheme.border(context))
                }
                setPadding(Ui.dp(context, Ui.SPACE_M), Ui.dp(context, 32), Ui.dp(context, Ui.SPACE_M), Ui.dp(context, Ui.SPACE_M))
                isClickable = true
                isFocusable = true
                setOnClickListener { kind = id; render() }
            }
            if (index % 2 == 0) current.addView(view) else row2.addView(view)
            if (index % 2 == 1) current = row2
            index++
        }
        row1.addView(Ui.spacer(context, Ui.SPACE_S))
        row2.addView(Ui.spacer(context, Ui.SPACE_S))
        container.addView(row1)
        container.addView(row2)
        return container
    }

    private fun sortRow(context: Context): LinearLayout {
        val row = Ui.row(context).apply { setPadding(0, Ui.dp(context, Ui.SPACE_S), 0, 0) }
        row.addView(TextView(context).apply {
            text = context.getString(R.string.action_sort)
            textSize = 12f
            setTextColor(VireonTheme.textMuted(context))
        })
        listOf(
            "newest" to context.getString(R.string.media_sort_newest),
            "oldest" to context.getString(R.string.media_sort_oldest),
            "name" to context.getString(R.string.media_sort_name)
        ).forEach { (id, label) ->
            val isSelected = id == sort
            row.addView(
                TextView(context).apply {
                    text = label
                    textSize = 12f
                    setTextColor(if (isSelected) VireonTheme.accent(context) else VireonTheme.text(context))
                    setPadding(Ui.dp(context, Ui.SPACE_S), 0, Ui.dp(context, Ui.SPACE_S), 0)
                    isClickable = true
                    isFocusable = true
                    setOnClickListener { sort = id; render() }
                }
            )
        }
        return row
    }

    private fun sectionTitle(context: Context, value: String): TextView = Ui.heading(context, value)

    private fun sectionSubtitle(context: Context, value: String): TextView =
        Ui.body(context, value).apply { setPadding(0, Ui.dp(context, Ui.SPACE_S), 0, 0) }
}
