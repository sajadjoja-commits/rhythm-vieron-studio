package com.vireon.ai

/**
 * Native navigation model.
 *
 * The Android shell has five bottom destinations. Effects, Audio, AI and
 * Export are real screens that live under the Studio hub; keeping the model
 * here (with no Android dependencies) makes back behaviour testable.
 */
enum class Destination {
    HOME,
    CREATE,
    MEDIA,
    STUDIO,
    EFFECTS,
    AUDIO,
    AI,
    EXPORT,
    SETTINGS
}

object NavModel {

    val bottomDestinations: List<Destination> = listOf(
        Destination.HOME,
        Destination.CREATE,
        Destination.MEDIA,
        Destination.STUDIO,
        Destination.SETTINGS
    )

    val studioDestinations: List<Destination> = listOf(
        Destination.EFFECTS,
        Destination.AUDIO,
        Destination.AI,
        Destination.EXPORT
    )

    fun isBottom(destination: Destination): Boolean = destination in bottomDestinations

    fun isStudioChild(destination: Destination): Boolean = destination in studioDestinations

    /** Where Back should go from a screen, or null when Back leaves the shell. */
    fun backTarget(current: Destination): Destination? =
        if (isStudioChild(current)) Destination.STUDIO else null

    /**
     * Resolves a screen to the bottom destination that owns it. Studio tools
     * live under the Studio hub, so they highlight and navigate as Studio.
     */
    fun owningDestination(destination: Destination): Destination =
        if (isStudioChild(destination)) Destination.STUDIO else destination

    /** The bottom item that should look selected for a screen. */
    fun bottomSelection(current: Destination): Destination =
        if (isStudioChild(current)) Destination.STUDIO else current

    fun titleKey(destination: Destination): String = when (destination) {
        Destination.HOME -> "home"
        Destination.CREATE -> "create"
        Destination.MEDIA -> "media"
        Destination.STUDIO -> "studio"
        Destination.EFFECTS -> "effects"
        Destination.AUDIO -> "audio"
        Destination.AI -> "ai"
        Destination.EXPORT -> "export"
        Destination.SETTINGS -> "settings"
    }
}
