package com.vireon.ai

import android.content.Context
import android.view.View
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.HorizontalScrollView

class EffectsScreen(
    private val context: Context,
    private val host: VireonHost
) : ShellScreen {

    private lateinit var container: LinearLayout
    private lateinit var scroll: ScrollView

    override fun createView(): View {
        container = Ui.column(context)
        scroll = Ui.scroll(context, container)
        container.addView(sectionTitle(context, context.getString(R.string.screen_effects_title)))
        container.addView(sectionSubtitle(context, context.getString(R.string.screen_effects_subtitle)))
        container.addView(Ui.spacer(context, Ui.SPACE_L))
        container.addView(
            Ui.card(context).apply {
                addView(Ui.body(context, context.getString(R.string.effects_note)))
            }
        )
        container.addView(Ui.spacer(context, Ui.SPACE_L))
        container.addView(sectionTitle(context, context.getString(R.string.effects_categories)))
        container.addView(Ui.spacer(context, Ui.SPACE_S))
        Catalog.effectCategories.forEach { category ->
            container.addView(effectRow(context, category.id, category.titleAr, category.titleEn) {
                host.openEditor(panel = category.panel)
            })
            container.addView(Ui.spacer(context, Ui.SPACE_S))
        }
        container.addView(Ui.spacer(context, Ui.SPACE_L))
        container.addView(sectionTitle(context, context.getString(R.string.effects_featured_transitions)))
        container.addView(
            HorizontalChips(context, Catalog.featuredTransitions.map { it.id to it.titleEn }) { host.openEditor(panel = "transition") }
        )
        container.addView(Ui.spacer(context, Ui.SPACE_S))
        container.addView(sectionTitle(context, context.getString(R.string.effects_featured_filters)))
        container.addView(
            HorizontalChips(context, Catalog.featuredFilters.map { it.id to it.titleEn }) { host.openEditor(panel = "filter") }
        )
        return scroll
    }

    fun refresh() {}

    private fun sectionTitle(context: Context, value: String): TextView = Ui.heading(context, value)

    private fun sectionSubtitle(context: Context, value: String): TextView =
        Ui.body(context, value).apply { setPadding(0, Ui.dp(context, Ui.SPACE_S), 0, 0) }

    private fun effectRow(context: Context, id: String, titleAr: String, titleEn: String, onClick: () -> Unit): View {
        val card = Ui.card(context).apply {
            isClickable = true
            isFocusable = true
            setOnClickListener { onClick() }
        }
        val body = Ui.cardBody(context, Ui.SPACE_M)
        body.addView(TextView(context).apply {
            text = titleEn
            textSize = 14f
            setTextColor(VireonTheme.text(context))
            typeface = VireonTheme.typefaceMedium()
        })
        body.addView(TextView(context).apply {
            text = titleAr
            textSize = 12f
            setTextColor(VireonTheme.textMuted(context))
        })
        card.addView(body)
        return card
    }

    private class HorizontalChips(
        context: Context,
        private val options: List<Pair<String, String>>,
        private val onPick: (String) -> Unit
    ) : FrameLayout(context) {
        val root = android.widget.HorizontalScrollView(context).apply {
            isHorizontalScrollBarEnabled = false
            clipToPadding = false
        }
        private val row = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL }
        init {
            options.forEach { option ->
                val view = TextView(context).apply {
                    text = option.second
                    textSize = 12f
                    setTextColor(VireonTheme.text(context))
                    background = android.graphics.drawable.GradientDrawable().apply {
                        cornerRadius = Ui.dp(context, Ui.RADIUS_M).toFloat()
                        setColor(VireonTheme.surfaceAlt(context))
                        setStroke(Ui.dp(context, 1), VireonTheme.border(context))
                    }
                    setPadding(Ui.dp(context, Ui.SPACE_M), Ui.dp(context, 32), Ui.dp(context, Ui.SPACE_M), Ui.dp(context, Ui.SPACE_M))
                    isClickable = true
                    isFocusable = true
                    setOnClickListener { onPick(option.first) }
                }
                row.addView(view, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { marginEnd = Ui.dp(context, Ui.SPACE_S) })
            }
            root.addView(row)
        }
    }
}
