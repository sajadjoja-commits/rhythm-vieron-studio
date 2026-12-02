package com.vireon.ai

import android.content.Context

/** Real, bundled model inventory read from the APK assets. */
data class ModelGroup(
    val id: String,
    val name: String,
    val files: Int,
    val bytes: Long,
    val present: Boolean
)

data class ModelSummary(
    val groups: List<ModelGroup>,
    val totalBytes: Long,
    val totalFiles: Int
)

object ModelInventory {

    private val knownGroups = listOf(
        "whisper-tiny" to "Whisper Tiny (transcription)",
        "whisper-base" to "Whisper Base (transcription)",
        "rmbg" to "RMBG 2.0 (background removal)"
    )

    fun summary(context: Context): ModelSummary {
        val assets = context.assets
        val groups = knownGroups.map { (id, label) ->
            val files = mutableListOf<String>()
            collect(assets, "public/models/$id", files)
            val bytes = files.sumOf { assetSize(assets, it) }
            ModelGroup(
                id = id,
                name = label,
                files = files.size,
                bytes = bytes,
                present = files.isNotEmpty()
            )
        }
        return ModelSummary(
            groups = groups,
            totalBytes = groups.sumOf { it.bytes },
            totalFiles = groups.sumOf { it.files }
        )
    }

    private fun collect(assets: android.content.res.AssetManager, path: String, out: MutableList<String>) {
        val children = try {
            assets.list(path) ?: emptyArray()
        } catch (_: Exception) {
            emptyArray()
        }
        if (children.isEmpty()) {
            out.add(path)
            return
        }
        for (child in children) {
            val childPath = "$path/$child"
            val nested = try {
                assets.list(childPath) ?: emptyArray()
            } catch (_: Exception) {
                emptyArray()
            }
            if (nested.isEmpty()) out.add(childPath) else collect(assets, childPath, out)
        }
    }

    private fun assetSize(assets: android.content.res.AssetManager, path: String): Long = try {
        assets.openFd(path).use { it.length }
    } catch (_: Exception) {
        try {
            assets.open(path).use { it.available().toLong() }
        } catch (_: Exception) {
            0L
        }
    }
}

data class EffectCategory(
    val id: String,
    val titleAr: String,
    val titleEn: String,
    val bodyAr: String,
    val bodyEn: String,
    val panel: String
)

data class FeaturedEffect(
    val id: String,
    val titleAr: String,
    val titleEn: String,
    val panel: String
)

data class AiTool(
    val id: String,
    val titleAr: String,
    val titleEn: String,
    val bodyAr: String,
    val bodyEn: String,
    val available: Boolean
)

object Catalog {

    val effectCategories: List<EffectCategory> = listOf(
        EffectCategory(
            "transitions", "الانتقالات", "Transitions",
            "انتقالات سينمائية حقيقية بين المقاطع، من التلاشي إلى الـ GSAP.",
            "Real cinematic transitions between clips, from fades to GSAP effects.",
            "transition"
        ),
        EffectCategory(
            "filters", "الفلاتر", "Filters",
            "تصحيح ألوان وأجواء جاهزة تُطبَّق على المقطع المحدد.",
            "Colour grades and looks applied to the selected clip.",
            "filter"
        ),
        EffectCategory(
            "vfx", "المؤثرات البصرية", "Visual effects",
            "مؤثرات حركية وطقسية وإضاءة تُضاف كمسار مستقل.",
            "Motion, weather and light effects added as their own track.",
            "vfx"
        ),
        EffectCategory(
            "text", "النصوص والترجمة", "Text & captions",
            "عناوين متحركة، ترجمة تلقائية، وأنماط كاريوكي.",
            "Animated titles, auto captions and karaoke styles.",
            "caption"
        ),
        EffectCategory(
            "overlays", "الطبقات", "Overlays",
            "صور وملصقات وطبقات فوق الفيديو مع تحكم كامل.",
            "Images, stickers and overlays above the video with full control.",
            "overlay"
        ),
        EffectCategory(
            "masks", "الأقنعة", "Masks",
            "أقنعة شكلية ويدوية مع كشف متحرك.",
            "Shape and freeform masks with animated reveals.",
            "mask"
        )
    )

    val featuredTransitions: List<FeaturedEffect> = listOf(
        FeaturedEffect("fade", "تلاشي", "Fade", "transition"),
        FeaturedEffect("slide", "انزلاق", "Slide", "transition"),
        FeaturedEffect("zoom", "تكبير", "Zoom", "transition"),
        FeaturedEffect("wipe", "مسح", "Wipe", "transition"),
        FeaturedEffect("blur", "ضبابي", "Blur", "transition"),
        FeaturedEffect("dissolve", "ذوبان", "Dissolve", "transition"),
        FeaturedEffect("glitch", "غليتش", "Glitch", "transition"),
        FeaturedEffect("spin", "دوران", "Spin", "transition"),
        FeaturedEffect("iris", "قزحية", "Iris", "transition"),
        FeaturedEffect("split", "انقسام", "Split", "transition")
    )

    val featuredFilters: List<FeaturedEffect> = listOf(
        FeaturedEffect("cinema-warm", "سينما دافئة", "Cinema Warm", "filter"),
        FeaturedEffect("cool-arctic", "بارد قطبي", "Cool Arctic", "filter"),
        FeaturedEffect("teal-orange", "تركواز وبرتقالي", "Teal & Orange", "filter"),
        FeaturedEffect("golden-hour", "الساعة الذهبية", "Golden Hour", "filter"),
        FeaturedEffect("tokyo-neon", "نيون طوكيو", "Tokyo Neon", "filter"),
        FeaturedEffect("noir-retro", "نوار", "Noir Retro", "filter")
    )

    fun aiTools(summary: ModelSummary): List<AiTool> {
        val whisper = summary.groups.any { it.id.startsWith("whisper") && it.present }
        val rmbg = summary.groups.any { it.id == "rmbg" && it.present }
        return listOf(
            AiTool(
                "captions", "الترجمة التلقائية", "Auto captions",
                "Whisper محلي يحوّل الكلام إلى ترجمة قابلة للتحرير.",
                "Local Whisper turns speech into editable captions.",
                whisper
            ),
            AiTool(
                "background", "إزالة الخلفية", "Background removal",
                "RMBG 2.0 محلي لقصّ الشخصيات والأجسام.",
                "Local RMBG 2.0 for cutting out people and objects.",
                rmbg
            ),
            AiTool(
                "smart-cut", "القص الذكي", "Smart cut",
                "تحليل الكلام والفواصل لاقتراح نقاط قص.",
                "Speech and pause analysis proposes cut points.",
                whisper
            ),
            AiTool(
                "enhance", "تحسين الصورة", "Enhance",
                "أدوات تحسين وفلاتر تعمل داخل المحرر.",
                "Enhancement and filters that run inside the editor.",
                true
            )
        )
    }
}

data class ExportPresetInfo(
    val id: String,
    val titleAr: String,
    val titleEn: String,
    val bodyAr: String,
    val bodyEn: String
)

object ExportCatalog {
    val presets: List<ExportPresetInfo> = listOf(
        ExportPresetInfo("reels-15", "ريلز 15ث", "Reels 15s", "مدة قصيرة للسوشيال.", "Short social cut."),
        ExportPresetInfo("reels-30", "ريلز 30ث", "Reels 30s", "المدة الأكثر استخداماً.", "The most common length."),
        ExportPresetInfo("reels-60", "ريلز 60ث", "Reels 60s", "مقطع أطول لمنصة واحدة.", "Longer single-platform cut."),
        ExportPresetInfo("story-60", "ستوري 60ث", "Story 60s", "ستوري عمودي كامل.", "Full vertical story."),
        ExportPresetInfo("full", "المدة الكاملة", "Full length", "كل ما في التايم لاين.", "Everything on the timeline.")
    )

    val qualities = listOf(480, 720, 1080, 1440, 2160)
    val fps = listOf(24, 30, 60)
}
