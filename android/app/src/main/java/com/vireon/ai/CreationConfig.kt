package com.vireon.ai

import java.net.URLEncoder

/**
 * Project creation options.
 *
 * The values are the same identifiers the web editor already understands
 * (`ASPECT_RATIOS` ids, export quality heights and FPS values), so a project
 * created here opens with real settings instead of decorative choices.
 */
data class AspectOption(val id: String, val label: String, val nameAr: String, val nameEn: String)

data class ResolutionOption(val height: Int, val width: Int, val label: String)

data class CreationConfig(
    val aspect: String = "9_16",
    val resolution: Int = 1080,
    val fps: Int = 30,
    val source: String = "blank"
) {
    companion object {
        val ASPECTS: List<AspectOption> = listOf(
            AspectOption("9_16", "9:16", "ريلز / تيك توك", "Reels / TikTok"),
            AspectOption("16_9", "16:9", "يوتيوب / عريض", "YouTube / Wide"),
            AspectOption("1_1", "1:1", "مربع", "Square"),
            AspectOption("4_5", "4:5", "بورتريه", "Portrait"),
            AspectOption("21_9", "21:9", "سينمائي", "Cinema")
        )

        val RESOLUTIONS: List<ResolutionOption> = listOf(
            ResolutionOption(720, 1280, "720p"),
            ResolutionOption(1080, 1920, "1080p"),
            ResolutionOption(1440, 2560, "2K"),
            ResolutionOption(2160, 3840, "4K")
        )

        val FPS: List<Int> = listOf(24, 30, 60)

        const val SOURCE_BLANK = "blank"
        const val SOURCE_MEDIA = "media"

        fun sanitize(
            aspect: String?,
            resolution: Int?,
            fps: Int?,
            source: String?
        ): CreationConfig {
            val safeAspect = ASPECTS.firstOrNull { it.id == aspect }?.id ?: "9_16"
            val safeResolution = RESOLUTIONS.firstOrNull { it.height == resolution }?.height ?: 1080
            val safeFps = FPS.firstOrNull { it == fps } ?: 30
            val safeSource = if (source == SOURCE_MEDIA) SOURCE_MEDIA else SOURCE_BLANK
            return CreationConfig(safeAspect, safeResolution, safeFps, safeSource)
        }

        /**
         * Builds the validated query consumed by `launchProject.ts`. Only
         * known identifiers are emitted; the name is URL-encoded and capped.
         */
        fun buildQuery(projectName: String?, config: CreationConfig): String {
            val parts = mutableListOf(
                "newProject=1",
                "open=editor",
                "native=1",
                "aspect=" + encode(config.aspect),
                "resolution=" + config.resolution,
                "fps=" + config.fps,
                "source=" + encode(config.source)
            )
            val safeName = projectName?.trim()?.take(80).orEmpty()
            if (safeName.isNotEmpty()) {
                parts.add("projectName=" + encode(safeName))
            }
            return parts.joinToString("&")
        }

        private fun encode(value: String): String =
            URLEncoder.encode(value, Charsets.UTF_8.name())
    }
}
