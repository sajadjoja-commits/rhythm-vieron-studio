package com.vireon.ai

import android.content.Context
import android.view.Gravity
import android.view.View
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * Project creation screen. Every selection feeds a validated creation config
 * that is handed to the real web editor through the launch query, so nothing
 * here can drift from what the engine understands.
 */
class CreateScreen(
    private val context: Context,
    private val host: VireonHost
) : ShellScreen {

    private lateinit var container: LinearLayout
    private lateinit var scroll: ScrollView

    private var aspectId: String = CreationConfig.ASPECTS[0].id
    private var resolution: Int = CreationConfig.RESOLUTIONS[1].height
    private var fps: Int = 30
    private var source: String = CreationConfig.SOURCE_BLANK
    private var nameInput: EditText? = null

    override fun createView(): View {
        container = Ui.column(context)
        scroll = Ui.scroll(context, container)
        render()
        return scroll
    }

    fun refresh() = render()

    private fun render() {
        if (!::container.isInitialized) return
        container.removeAllViews()

        container.addView(sectionTitle(context, context.getString(R.string.screen_create_title)))
        container.addView(sectionSubtitle(context, context.getString(R.string.screen_create_subtitle)))
        container.addView(Ui.spacer(context, Ui.SPACE_L))

        container.addView(sectionTitle(context, context.getString(R.string.create_name_hint)))
        nameInput = EditText(context).apply {
            hint = context.getString(R.string.create_name_hint)
            setText("")
            setTextColor(context.getColor(R.color.text_white))
            textSize = 14f
            setPadding(Ui.dp(context, Ui.SPACE_L), Ui.dp(context, 48), Ui.dp(context, Ui.SPACE_L), Ui.dp(context, Ui.SPACE_L))
            background = android.graphics.drawable.GradientDrawable().apply {
                cornerRadius = Ui.dp(context, Ui.RADIUS_M).toFloat()
                setColor(context.getColor(R.color.surface_alt))
                setStroke(Ui.dp(context, 1), context.getColor(R.color.card_border))
            }
            isFocusable = true
            isClickable = true
            isSingleLine = true
            maxLines = 1
        }
        container.addView(nameInput)
        container.addView(Ui.spacer(context, Ui.SPACE_L))

        container.addView(sectionTitle(context, context.getString(R.string.create_source)))
        val sourceCard = Ui.card(context).apply {
            isClickable = true
            isFocusable = true
            setOnClickListener { source = CreationConfig.SOURCE_MEDIA }
        }
        sourceCard.addView(sourceRow(context, CreationConfig.SOURCE_BLANK, context.getString(R.string.create_source_blank), context.getString(R.string.create_source_blank_body)))
        sourceCard.addView(sourceRow(context, CreationConfig.SOURCE_MEDIA, context.getString(R.string.create_source_media), context.getString(R.string.create_source_media_body)))
        container.addView(sourceCard)
        container.addView(Ui.spacer(context, Ui.SPACE_L))

        container.addView(sectionTitle(context, context.getString(R.string.create_aspect)))
        container.addView(chipGroup(context, CreationConfig.ASPECTS.map { it.id to it.label }, aspectId) { aspectId = it })
        container.addView(Ui.spacer(context, Ui.SPACE_M))

        container.addView(sectionTitle(context, context.getString(R.string.create_resolution)))
        container.addView(chipGroup(context, CreationConfig.RESOLUTIONS.map { it.height.toString() to it.label }, resolution.toString()) { resolution = it.toInt() })
        container.addView(Ui.text(context, context.getString(R.string.create_4k_warning), 11f, VireonTheme.warning(context)))
        container.addView(Ui.spacer(context, Ui.SPACE_M))

        container.addView(sectionTitle(context, context.getString(R.string.create_fps)))
        container.addView(chipGroup(context, CreationConfig.FPS.map { it.toString() to "${it}" }, fps.toString()) { fps = it.toInt() })

        container.addView(Ui.spacer(context, Ui.SPACE_L))
        container.addView(
            Ui.button(context, context.getString(R.string.create_button), R.drawable.ic_add_circle, primary = true) {
                val cfg = CreationConfig(
                    aspect = aspectId,
                    resolution = resolution,
                    fps = fps,
                    source = source
                )
                EditorPrefs.saveCreationConfig(context, cfg)
                host.createProject(
                    nameInput?.text?.toString()?.trim()?.ifBlank { null },
                    cfg,
                    panel = null,
                    export = false,
                    quality = null,
                    fps = null
                )
            }
        )
        container.addView(Ui.spacer(context, Ui.SPACE_M))
        container.addView(Ui.text(context, context.getString(R.string.create_note), 12f, VireonTheme.textMuted(context)))
    }

    private fun sectionTitle(context: Context, value: String): TextView = Ui.heading(context, value)

    private fun sectionSubtitle(context: Context, value: String): TextView =
        Ui.body(context, value).apply { setPadding(0, Ui.dp(context, Ui.SPACE_S), 0, 0) }

    private fun sourceRow(context: Context, id: String, title: String, body: String): LinearLayout {
        val row = Ui.row(context).apply { setPadding(0, Ui.dp(context, Ui.SPACE_S), 0, 0) }
        row.addView(
            TextView(context).apply {
                text = title
                textSize = 14f
                setTextColor(VireonTheme.text(context))
                typeface = VireonTheme.typefaceMedium()
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
                setPadding(Ui.dp(context, Ui.SPACE_L), Ui.dp(context, 44), 0, 0)
                setOnClickListener { source = id }
            }
        )
        return row
    }

    private fun chipGroup(context: Context, options: List<Pair<String, String>>, selectedId: String?, onPick: (String) -> Unit): LinearLayout {
        val container = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
        val row1 = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL }
        val row2 = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL }
        var current = row1
        options.forEachIndexed { index, option ->
            val isSelected = option.first == selectedId
            val view = TextView(context).apply {
                text = option.second
                textSize = 13f
                gravity = Gravity.CENTER
                setTextColor(if (isSelected) VireonTheme.onAccent() else VireonTheme.text(context))
                background = android.graphics.drawable.GradientDrawable().apply {
                    cornerRadius = Ui.dp(context, Ui.RADIUS_M).toFloat()
                    setColor(if (isSelected) VireonTheme.accent(context) else VireonTheme.surfaceAlt(context))
                    setStroke(Ui.dp(context, 1), if (isSelected) VireonTheme.accent(context) else VireonTheme.border(context))
                }
                setPadding(Ui.dp(context, Ui.SPACE_M), Ui.dp(context, 38), Ui.dp(context, Ui.SPACE_M), Ui.dp(context, Ui.SPACE_M))
                isClickable = true
                isFocusable = true
                setOnClickListener { onPick(option.first) }
            }
            if (index % 2 == 0) current.addView(view) else {
                row2.addView(view)
                current = row2
            }
        }
        row1.addView(Ui.spacer(context, Ui.SPACE_S))
        row2.addView(Ui.spacer(context, Ui.SPACE_S))
        container.addView(row1)
        container.addView(row2)
        return container
    }
}
