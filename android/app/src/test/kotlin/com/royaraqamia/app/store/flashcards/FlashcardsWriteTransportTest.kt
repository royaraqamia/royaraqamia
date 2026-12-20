package com.royaraqamia.app.store.flashcards

import com.royaraqamia.app.store.outbox.OutboxIntentRow
import org.junit.Assert.assertEquals
import org.junit.Test

/** The native drain's Flashcards request mapping matches the web transport. */
class FlashcardsWriteTransportTest {
    private fun row(type: String, payload: String): OutboxIntentRow =
        OutboxIntentRow(
            seq = 1,
            id = "intent-1",
            entity = "card",
            type = type,
            payload = payload,
            createdAt = 1,
            attempts = 0,
            status = OutboxIntentRow.STATUS_PENDING,
            lastError = null,
            nextAttemptAt = 0,
        )

    @Test
    fun `maps creates, updates, deletes and reviews to the cards endpoints`() {
        val create = FlashcardsWriteTransport.requestFor(row("deck.create", """{"clientId":"d1"}"""))
        assertEquals("POST", create.method)
        assertEquals("/cards/api/decks", create.path)

        val update =
            FlashcardsWriteTransport.requestFor(row("card.update", """{"clientId":"c 1"}"""))
        assertEquals("PATCH", update.method)
        assertEquals("/cards/api/cards/c%201", update.path)

        val delete =
            FlashcardsWriteTransport.requestFor(row("deck.delete", """{"clientId":"d1"}"""))
        assertEquals("DELETE", delete.method)
        assertEquals("/cards/api/decks/d1", delete.path)

        val review =
            FlashcardsWriteTransport.requestFor(row("review.record", """{"cardId":"c1"}"""))
        assertEquals("POST", review.method)
        assertEquals("/cards/api/reviews", review.path)
    }
}
