package com.royaraqamia.app.update

import com.royaraqamia.app.ShellUpdate
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The two questions the frame asks of an update answer (#652, ADR-0114), kept
 * pure so the back callback and the dialog's own properties cannot drift.
 *
 * The defect this covers was an offer that flashed and vanished: an offer did
 * not hold the frame, so `handOver()` opened the document over it. The answer is
 * to hold for every card, while still letting the cards that can be put off be
 * answered with back — a floor and a download in flight cannot. An install with
 * the platform installer is the newest of them (ADR-0279): the card is answered,
 * the update is not installed, and the frame still holds.
 */
class ShellUpdateUiStateTest {

    private val status = ShellUpdate.idle(20021)

    private fun offer() = ShellUpdateCard.Offer(status)

    private fun required() = ShellUpdateCard.Required(status)

    private fun downloading() = ShellUpdateUiState.Downloading(offer(), 0, 100)

    private fun installing() = ShellUpdateUiState.Installing(offer())

    private fun failed() = ShellUpdateUiState.Failed(offer(), ShellUpdateFailure.Download)

    @Test
    fun `idle is the only state that lets the document open`() {
        assertFalse(ShellUpdateUiState.Idle.holdsFrame)
        assertTrue(ShellUpdateUiState.Asking(offer()).holdsFrame)
        assertTrue(ShellUpdateUiState.Asking(required()).holdsFrame)
        assertTrue(downloading().holdsFrame)
        assertTrue(installing().holdsFrame)
        assertTrue(failed().holdsFrame)
        assertTrue(ShellUpdateUiState.BundleReady.holdsFrame)
    }

    @Test
    fun `a floor and a download cannot be dismissed but an offer can`() {
        assertTrue(ShellUpdateUiState.Asking(offer()).dismissable)
        assertFalse(ShellUpdateUiState.Asking(required()).dismissable)
        assertFalse(downloading().dismissable)
        assertFalse(installing().dismissable)
        assertTrue(failed().dismissable)
        assertTrue(ShellUpdateUiState.BundleReady.dismissable)
        assertFalse(ShellUpdateUiState.Idle.dismissable)
    }

    @Test
    fun `an offer holds the frame without losing its later answer`() {
        val asking = ShellUpdateUiState.Asking(offer())
        assertTrue(asking.holdsFrame)
        assertTrue(asking.dismissable)
    }

    @Test
    fun `a bundle offer is a dismissable update card`() {
        val bundle =
            ShellUpdate.Bundle(
                "1.149.4-abc1234",
                "https://royaraqamia.com/android/app-bundle-1.149.4-abc1234.zip",
                "ab".repeat(32),
                2048,
                21100,
                "تحديث",
                100,
                true,
            )
        val card = ShellUpdateCard.BundleOffer(status, bundle, "1.148.0-0000000")
        val asking = ShellUpdateUiState.Asking(card)
        assertTrue(asking.holdsFrame)
        assertTrue(asking.dismissable)
    }
}
