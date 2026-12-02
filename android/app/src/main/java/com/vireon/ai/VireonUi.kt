package com.vireon.ai

import android.content.Context
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.content.ContextCompat
import androidx.core.widget.TextViewCompat
import com.google.android.material.button.MaterialButton
import com.google.android.material.card.MaterialCardView

/**
 * Vireon Android design system.
 *
 * One place for colour roles, type, spacing, radius and the small set of
 * components the native screens are built from. Colours are computed from the
 * current night mode instead of being hard-coded per screen, so the dark theme
 * is the default while light mode stays legible.
 *
 * Rules:
 *  - no component draws a "fake" affordance; every clickable view is wired by
 *    the caller to a real action,
 *  - spacing/radius come from the tokens below (4/8/12/16/20/24),
 *  - text uses the platform sans-serif family, which also renders Arabic well.
 */
object VireonTheme {

    fun isNight(context: Context): Boolean =
        (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES

    fun background(context: Context): Int =
        if (isNight(context)) 0xFF0B0D12.toInt() else 0xFFF5F6FA.toInt()

    fun surface(context: Context): Int =
        if (isNight(context)) 0xFF141821.toInt() else 0xFFFFFFFF.toInt()

    fun surfaceAlt(context: Context): Int =
        if (isNight(context)) 0xFF1B202B.toInt() else 0xFFEDF0F6.toInt()

    fun border(context: Context): Int =
        if (isNight(context)) 0xFF252C3A.toInt() else 0xFFDDE2EC.toInt()

    fun text(context: Context): Int =
        if (isNight(context)) 0xFFF4F6FA.toInt() else 0xFF11141B.toInt()

    fun textMuted(context: Context): Int =
        if (isNight(context)) 0xFF9AA4B5.toInt() else 0xFF5B6473.toInt()

    fun accent(context: Context): Int = 0xFF5B8CFF.toInt()

    fun accentSoft(context: Context): Int =
        if (isNight(context)) 0x2E5B8CFF else 0x1F5B8CFF

    fun accentSecondary(context: Context): Int = 0xFF9B7BFF.toInt()

    fun success(context: Context): Int = 0xFF34D399.toInt()

    fun warning(context: Context): Int = 0xFFF5B85C.toInt()

    fun danger(context: Context): Int = 0xFFF06A6A.toInt()

    fun onAccent(): Int = Color.WHITE

    fun typefaceMedium(): Typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)

    fun typefaceBold(): Typeface = Typeface.create("sans-serif", Typeface.BOLD)
}

object Ui {

    const val SPACE_XS = 4
    const val SPACE_S = 8
    const val SPACE_M = 12
    const val SPACE_L = 16
    const val SPACE_XL = 20
    const val SPACE_2XL = 24
    const val RADIUS_S = 10
    const val RADIUS_M = 14
    const val RADIUS_L = 18
    const val RADIUS_XL = 24

    fun dp(context: Context, value: Int): Int =
        (value * context.resources.displayMetrics.density).toInt()

    fun column(context: Context, padding: Int = SPACE_XL): LinearLayout =
        LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(context, padding), 0, dp(context, padding), dp(context, SPACE_2XL))
        }

    fun row(context: Context, gravity: Int = Gravity.CENTER_VERTICAL): LinearLayout =
        LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            this.gravity = gravity
        }

    fun scroll(context: Context, content: View): ScrollView =
        ScrollView(context).apply {
            isFillViewport = true
            clipToPadding = false
            addView(
                content,
                ViewGroup.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                )
            )
        }

    fun spacer(context: Context, heightDp: Int = SPACE_M): View =
        View(context).apply {
            layoutParams = LinearLayout.LayoutParams(1, dp(context, heightDp))
        }

    fun text(
        context: Context,
        value: CharSequence,
        sizeSp: Float = 14f,
        color: Int = VireonTheme.text(context),
        medium: Boolean = false,
        bold: Boolean = false
    ): TextView = TextView(context).apply {
        text = value
        textSize = sizeSp
        setTextColor(color)
        includeFontPadding = false
        typeface = when {
            bold -> VireonTheme.typefaceBold()
            medium -> VireonTheme.typefaceMedium()
            else -> Typeface.create("sans-serif", Typeface.NORMAL)
        }
        setLineSpacing(0f, 1.15f)
    }

    fun heading(context: Context, value: CharSequence): TextView =
        text(context, value, 20f, VireonTheme.text(context), medium = true)

    fun title(context: Context, value: CharSequence): TextView =
        text(context, value, 16f, VireonTheme.text(context), medium = true)

    fun body(context: Context, value: CharSequence): TextView =
        text(context, value, 13f, VireonTheme.textMuted(context))

    fun label(context: Context, value: CharSequence): TextView =
        text(context, value, 11f, VireonTheme.textMuted(context), medium = true)

    fun card(context: Context): MaterialCardView = MaterialCardView(context).apply {
        layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        )
        setCardBackgroundColor(VireonTheme.surface(context))
        strokeColor = VireonTheme.border(context)
        strokeWidth = dp(context, 1)
        radius = dp(context, RADIUS_L).toFloat()
        cardElevation = 0f
        isClickable = false
    }

    fun cardBody(context: Context, padding: Int = SPACE_L): LinearLayout =
        LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(context, padding), dp(context, padding), dp(context, padding), dp(context, padding))
        }

    fun sectionHeader(
        context: Context,
        title: CharSequence,
        action: CharSequence? = null,
        onAction: (() -> Unit)? = null
    ): LinearLayout = row(context).apply {
        layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply { topMargin = dp(context, SPACE_XL) }
        addView(
            text(context, title, 16f, VireonTheme.text(context), medium = true),
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        )
        if (action != null && onAction != null) {
            addView(link(context, action, onAction))
        }
    }

    fun link(context: Context, value: CharSequence, onClick: () -> Unit): TextView =
        text(context, value, 12f, VireonTheme.accent(context), medium = true).apply {
            setPadding(dp(context, SPACE_S), dp(context, SPACE_XS), 0, dp(context, SPACE_XS))
            isClickable = true
            isFocusable = true
            setOnClickListener { onClick() }
        }

    fun button(
        context: Context,
        label: CharSequence,
        iconRes: Int? = null,
        primary: Boolean = true,
        enabled: Boolean = true,
        onClick: () -> Unit
    ): MaterialButton = MaterialButton(context, null, if (primary) 0 else com.google.android.material.R.attr.materialButtonOutlinedStyle).apply {
        text = label
        textSize = 13f
        isAllCaps = false
        this.isEnabled = enabled
        cornerRadius = dp(context, RADIUS_M)
        minHeight = dp(context, 44)
        setPadding(dp(context, SPACE_L), 0, dp(context, SPACE_L), 0)
        if (primary) {
            setBackgroundTintList(android.content.res.ColorStateList.valueOf(VireonTheme.accent(context)))
            setTextColor(VireonTheme.onAccent())
            iconTint = android.content.res.ColorStateList.valueOf(VireonTheme.onAccent())
        } else {
            setBackgroundTintList(android.content.res.ColorStateList.valueOf(Color.TRANSPARENT))
            setTextColor(VireonTheme.text(context))
            strokeColor = android.content.res.ColorStateList.valueOf(VireonTheme.border(context))
            strokeWidth = dp(context, 1)
            iconTint = android.content.res.ColorStateList.valueOf(VireonTheme.text(context))
        }
        if (iconRes != null) {
            icon = ContextCompat.getDrawable(context, iconRes)
            iconGravity = MaterialButton.ICON_GRAVITY_TEXT_START
            iconPadding = dp(context, SPACE_S)
            iconSize = dp(context, 18)
        }
        setOnClickListener { onClick() }
    }

    fun smallButton(
        context: Context,
        label: CharSequence,
        iconRes: Int? = null,
        onClick: () -> Unit
    ): MaterialButton = button(context, label, iconRes, primary = false, onClick = onClick).apply {
        textSize = 11f
        minHeight = dp(context, 36)
        minimumHeight = dp(context, 36)
        setPadding(dp(context, SPACE_M), 0, dp(context, SPACE_M), 0)
    }

    fun chip(
        context: Context,
        label: CharSequence,
        selected: Boolean,
        onClick: () -> Unit
    ): TextView = text(
        context,
        label,
        12f,
        if (selected) VireonTheme.onAccent() else VireonTheme.text(context),
        medium = selected
    ).apply {
        gravity = Gravity.CENTER
        setPadding(dp(context, SPACE_M), dp(context, 8), dp(context, SPACE_M), dp(context, 8))
        background = GradientDrawable().apply {
            cornerRadius = dp(context, 999).toFloat()
            setColor(if (selected) VireonTheme.accent(context) else VireonTheme.surfaceAlt(context))
            setStroke(dp(context, 1), if (selected) VireonTheme.accent(context) else VireonTheme.border(context))
        }
        isClickable = true
        isFocusable = true
        setOnClickListener { onClick() }
    }

    fun chipRow(context: Context): LinearLayout = row(context).apply {
        layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        )
        val horizontal = android.widget.HorizontalScrollView(context).apply {
            isHorizontalScrollBarEnabled = false
            clipToPadding = false
        }
        horizontal.addView(this)
        // Callers add chips to the returned row; the row itself is wrapped by
        // the scroll view through `scrollRow`.
    }

    fun scrollRow(context: Context): android.widget.HorizontalScrollView =
        android.widget.HorizontalScrollView(context).apply {
            isHorizontalScrollBarEnabled = false
            clipToPadding = false
        }

    fun badge(context: Context, label: CharSequence, color: Int = VireonTheme.accent(context)): TextView =
        text(context, label, 10f, color, medium = true).apply {
            setPadding(dp(context, SPACE_S), dp(context, 3), dp(context, SPACE_S), dp(context, 3))
            background = GradientDrawable().apply {
                cornerRadius = dp(context, 999).toFloat()
                setColor(withAlpha(color, 0x24))
            }
        }

    fun dot(context: Context, color: Int): View = View(context).apply {
        layoutParams = LinearLayout.LayoutParams(dp(context, 7), dp(context, 7)).apply {
            marginEnd = dp(context, 6)
        }
        background = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(color)
        }
    }

    fun divider(context: Context): View = View(context).apply {
        layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            dp(context, 1)
        ).apply { topMargin = dp(context, SPACE_M); bottomMargin = dp(context, SPACE_M) }
        setBackgroundColor(VireonTheme.border(context))
    }

    fun progress(context: Context): ProgressBar = ProgressBar(context, null, android.R.attr.progressBarStyleHorizontal).apply {
        layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            dp(context, 4)
        )
        progressTintList = android.content.res.ColorStateList.valueOf(VireonTheme.accent(context))
        progressBackgroundTintList =
            android.content.res.ColorStateList.valueOf(VireonTheme.surfaceAlt(context))
    }

    fun emptyState(
        context: Context,
        title: CharSequence,
        body: CharSequence,
        actionLabel: CharSequence? = null,
        onAction: (() -> Unit)? = null
    ): LinearLayout = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
        setPadding(dp(context, SPACE_XL), dp(context, 36), dp(context, SPACE_XL), dp(context, 36))
        background = GradientDrawable().apply {
            cornerRadius = dp(context, RADIUS_L).toFloat()
            setColor(VireonTheme.surface(context))
            setStroke(dp(context, 1), VireonTheme.border(context))
        }
        addView(text(context, title, 15f, VireonTheme.text(context), medium = true))
        addView(
            body(context, body).apply {
                gravity = Gravity.CENTER
                setPadding(0, dp(context, 6), 0, 0)
            }
        )
        if (actionLabel != null && onAction != null) {
            addView(
                button(context, actionLabel, primary = true, onClick = onAction).apply {
                    layoutParams = LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.WRAP_CONTENT,
                        LinearLayout.LayoutParams.WRAP_CONTENT
                    ).apply { topMargin = dp(context, SPACE_L) }
                }
            )
        }
    }

    fun stat(context: Context, labelText: CharSequence, value: CharSequence, tint: Int = VireonTheme.text(context)): LinearLayout =
        LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            addView(text(context, value, 16f, tint, medium = true))
            addView(label(context, labelText).apply { setPadding(0, dp(context, 2), 0, 0) })
        }

    fun iconView(context: Context, iconRes: Int, tint: Int = VireonTheme.text(context), sizeDp: Int = 22): ImageView =
        ImageView(context).apply {
            setImageResource(iconRes)
            setColorFilter(tint)
            layoutParams = LinearLayout.LayoutParams(dp(context, sizeDp), dp(context, sizeDp))
            contentDescription = null
        }

    fun iconButton(context: Context, iconRes: Int, description: CharSequence, onClick: () -> Unit): ImageView =
        ImageView(context).apply {
            setImageResource(iconRes)
            setColorFilter(VireonTheme.text(context))
            layoutParams = LinearLayout.LayoutParams(dp(context, 40), dp(context, 40))
            setPadding(dp(context, 9), dp(context, 9), dp(context, 9), dp(context, 9))
            contentDescription = description
            isClickable = true
            isFocusable = true
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(Color.TRANSPARENT)
            }
            setOnClickListener { onClick() }
        }

    fun withAlpha(color: Int, alpha: Int): Int =
        Color.argb(alpha, Color.red(color), Color.green(color), Color.blue(color))

    fun applyAlphaBackground(view: View, color: Int, radiusDp: Int = RADIUS_M) {
        view.background = GradientDrawable().apply {
            cornerRadius = dp(view.context, radiusDp).toFloat()
            setColor(color)
        }
    }

    /** Adds a view with a uniform 12dp gap below it. */
    fun stack(parent: LinearLayout, child: View, topMarginDp: Int = SPACE_M) {
        parent.addView(
            child,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(parent.context, topMarginDp) }
        )
    }

    /** A full-width row with a title, subtitle and chevron used by hubs. */
    fun navigationRow(
        context: Context,
        iconRes: Int,
        titleText: CharSequence,
        subtitle: CharSequence,
        onClick: () -> Unit
    ): MaterialCardView = card(context).apply {
        isClickable = true
        isFocusable = true
        setOnClickListener { onClick() }
        val body = cardBody(context)
        val row = row(context)
        val iconWrap = FrameLayout(context).apply {
            layoutParams = LinearLayout.LayoutParams(dp(context, 44), dp(context, 44))
            background = GradientDrawable().apply {
                cornerRadius = dp(context, RADIUS_M).toFloat()
                setColor(VireonTheme.accentSoft(context))
            }
            addView(
                iconView(context, iconRes, VireonTheme.accent(context), 22).apply {
                    layoutParams = FrameLayout.LayoutParams(
                        dp(context, 22),
                        dp(context, 22),
                        Gravity.CENTER
                    )
                }
            )
        }
        row.addView(iconWrap)
        val texts = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
                .apply { marginStart = dp(context, SPACE_M) }
            addView(text(context, titleText, 14f, VireonTheme.text(context), medium = true))
            addView(body(context, subtitle).apply { setPadding(0, dp(context, 2), 0, 0) })
        }
        row.addView(texts)
        row.addView(iconView(context, R.drawable.ic_chevron_right, VireonTheme.textMuted(context), 20))
        body.addView(row)
        addView(body)
    }

    /** Ellipsize helper for one-line labels in narrow cards. */
    fun oneLine(view: TextView): TextView = view.apply {
        maxLines = 1
        ellipsize = TextUtils.TruncateAt.END
    }
}
