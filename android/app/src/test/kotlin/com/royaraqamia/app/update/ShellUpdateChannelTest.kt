package com.royaraqamia.app.update

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test

/**
 * The channel is observed by the activity without a Compose composition, so its
 * listeners are the path that wakes the update card on launch and on a tap.
 */
class ShellUpdateChannelTest {
    @Before
    fun setUp() {
        ShellUpdateChannel.resetForTests()
    }

    @After
    fun tearDown() {
        ShellUpdateChannel.resetForTests()
    }

    @Test
    fun `publishes a raised floor once and every offer request`() {
        val events = mutableListOf<ShellUpdateChannel.Event>()
        val listener = ShellUpdateChannel.Listener { events.add(it) }
        ShellUpdateChannel.addListener(listener)

        ShellUpdateChannel.require(0)
        ShellUpdateChannel.require(20005)
        ShellUpdateChannel.require(20004)
        ShellUpdateChannel.require(20006)
        ShellUpdateChannel.requestOffer()
        ShellUpdateChannel.requestOffer()

        assertEquals(20006, ShellUpdateChannel.floor)
        assertEquals(2L, ShellUpdateChannel.offerRequests)
        assertEquals(
            listOf(
                ShellUpdateChannel.Event.Floor(20005),
                ShellUpdateChannel.Event.Floor(20006),
                ShellUpdateChannel.Event.OfferRequested,
                ShellUpdateChannel.Event.OfferRequested,
            ),
            events,
        )
    }

    @Test
    fun `removing the listener stops later notifications`() {
        val events = mutableListOf<ShellUpdateChannel.Event>()
        val listener = ShellUpdateChannel.Listener { events.add(it) }
        ShellUpdateChannel.addListener(listener)
        ShellUpdateChannel.removeListener(listener)

        ShellUpdateChannel.require(20005)
        ShellUpdateChannel.requestOffer()

        assertEquals(emptyList<ShellUpdateChannel.Event>(), events)
        assertEquals(20005, ShellUpdateChannel.floor)
        assertEquals(1L, ShellUpdateChannel.offerRequests)
    }
}
