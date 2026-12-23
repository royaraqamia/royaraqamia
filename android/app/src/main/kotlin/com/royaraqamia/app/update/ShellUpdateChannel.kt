package com.royaraqamia.app.update

import java.util.concurrent.CopyOnWriteArrayList

/**
 * What the page has told the shell about updates (#503, #652).
 *
 * The floor is the server's word; the offer request is the member's own tap on
 * the account checker. Neither draws a card — the shell re-reads its manifest for
 * that — but both have to reach the frame from a WebView interface thread.
 *
 * Two servers say "this build is too old", and only one of them has a view:
 *
 * - the manifest beside the site, which the shell reads on its own every few
 *   hours and before it hands a destination over;
 * - an owned API, which answers a typed `426` to whichever screen asked
 *   ([ShellUpdateRequired]).
 *
 * A screen cannot draw the card — the shell owns it — so the `426`'s answer is
 * published here and merged into every manifest read
 * ([ShellUpdateDecision.cardFor]). It notifies [Listener]s directly rather than
 * using Compose state because the shell has no composition until a card exists;
 * a snapshot observer would never be woken to create the first one. It is one
 * object because the answer may arrive from a WebView interface thread
 * ([com.royaraqamia.app.MainActivity]) or from an API client on any coroutine.
 *
 * It never goes down. A floor is the newest thing the server has said about this
 * build; an older answer arriving later is not evidence that the build became
 * supported again, and an update that raises it is the APK's own versionCode.
 */
object ShellUpdateChannel {
    /** One change published to the shell's [Listener]s. */
    sealed interface Event {
        /** A server stated this minimum supported versionCode. */
        data class Floor(val minimumVersionCode: Int) : Event

        /** The account checker asked for the dismissable update offer. */
        data object OfferRequested : Event
    }

    fun interface Listener {
        fun onEvent(event: Event)
    }

    /** The floor this process has heard, or 0 while nothing has stated one. */
    @Volatile
    var floor: Int = 0
        private set

    /**
     * How many times the page has asked for the dismissable offer, or 0 while it
     * never has. A counter rather than a flag so a second tap is a second request
     * even though the first one is still remembered.
     */
    @Volatile
    var offerRequests: Long = 0L
        private set

    private val listeners = CopyOnWriteArrayList<Listener>()

    fun addListener(listener: Listener) {
        listeners.addIfAbsent(listener)
    }

    fun removeListener(listener: Listener) {
        listeners.remove(listener)
    }

    /**
     * Records the floor a server stated. `0` — what a browser-side caller sends
     * when it has no number — is not a floor and changes nothing.
     */
    @JvmStatic
    @Synchronized
    fun require(minimumVersionCode: Int) {
        if (minimumVersionCode <= 0) return
        if (minimumVersionCode > floor) {
            floor = minimumVersionCode
            publish(Event.Floor(minimumVersionCode))
        }
    }

    /**
     * The account checker asked for the offer. No number is involved: the shell
     * still reads its own manifest, and a page cannot raise the floor by asking.
     */
    @JvmStatic
    @Synchronized
    fun requestOffer() {
        offerRequests++
        publish(Event.OfferRequested)
    }

    private fun publish(event: Event) {
        for (listener in listeners) runCatching { listener.onEvent(event) }
    }

    /** Tests use this between cases; the process never needs to drop the channel. */
    @Synchronized
    fun resetForTests() {
        floor = 0
        offerRequests = 0L
        listeners.clear()
    }
}
