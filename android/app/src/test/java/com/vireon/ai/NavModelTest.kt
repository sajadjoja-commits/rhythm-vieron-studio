package com.vireon.ai

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Unit tests for the native navigation model. These run on the JVM so the
 * back-stack rules (studio children -> studio hub) are verified without an
 * emulator or device.
 */
class NavModelTest {

    @Test
    fun bottomDestinationsAreStable() {
        assertEquals(listOf(Destination.HOME, Destination.CREATE, Destination.MEDIA, Destination.STUDIO, Destination.SETTINGS), NavModel.bottomDestinations)
    }

    @Test
    fun studioChildrenAreNotBottomDestinations() {
        NavModel.studioDestinations.forEach { destination ->
            assertFalse(NavModel.isBottom(destination))
            assertTrue(NavModel.isStudioChild(destination))
        }
    }

    @Test
    fun owningDestinationMapsStudioChildrenToStudio() {
        NavModel.studioDestinations.forEach { destination ->
            assertEquals(Destination.STUDIO, NavModel.owningDestination(destination))
        }
        assertEquals(Destination.HOME, NavModel.owningDestination(Destination.HOME))
        assertEquals(Destination.SETTINGS, NavModel.owningDestination(Destination.SETTINGS))
    }

    @Test
    fun backFromStudioChildReturnsToStudio() {
        NavModel.studioDestinations.forEach { destination ->
            assertEquals(Destination.STUDIO, NavModel.backTarget(destination))
        }
    }

    @Test
    fun backFromTopLevelDestinationIsNull() {
        NavModel.bottomDestinations.forEach { destination ->
            val isStudioHub = destination == Destination.STUDIO
            if (!isStudioHub) {
                assertNull(NavModel.backTarget(destination))
            }
        }
    }

    @Test
    fun bottomSelectionHighlightsStudioForChildScreens() {
        NavModel.studioDestinations.forEach { destination ->
            assertEquals(Destination.STUDIO, NavModel.bottomSelection(destination))
        }
        assertEquals(Destination.HOME, NavModel.bottomSelection(Destination.HOME))
        assertEquals(Destination.SETTINGS, NavModel.bottomSelection(Destination.SETTINGS))
    }

    @Test
    fun titleKeysCoverEveryDestination() {
        NavModel.studioDestinations.forEach { destination ->
            assertTrue(NavModel.titleKey(destination).isNotBlank())
        }
        listOf(
            Destination.HOME, Destination.CREATE, Destination.MEDIA, Destination.STUDIO,
            Destination.EFFECTS, Destination.AUDIO, Destination.AI, Destination.EXPORT, Destination.SETTINGS
        ).forEach { destination ->
            assertTrue(NavModel.titleKey(destination).isNotBlank())
        }
    }
}
