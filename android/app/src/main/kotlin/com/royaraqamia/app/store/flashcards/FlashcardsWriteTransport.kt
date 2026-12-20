package com.royaraqamia.app.store.flashcards

import com.royaraqamia.app.store.outbox.OutboxIntentRow
import com.royaraqamia.app.store.outbox.WriteRequest
import java.net.URLEncoder
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * A queued Flashcards intent as the request the web's outbox sends (#2620,
 * Phase 2). Mirrors `frontend/api/flashcards/sync-transport.ts`: `clientId` is
 * the client-minted row id and the server's primary key, so replay is an
 * idempotent upsert and a review replay stays safe.
 */
object FlashcardsWriteTransport {
    const val PRODUCT = "flashcards"
    const val DECKS_PATH = "/cards/api/decks"
    const val CARDS_PATH = "/cards/api/cards"
    const val REVIEWS_PATH = "/cards/api/reviews"

    private val json = Json { ignoreUnknownKeys = true }

    fun requestFor(intent: OutboxIntentRow): WriteRequest = when (intent.type) {
        "deck.create" -> WriteRequest("POST", DECKS_PATH, intent.payload)
        "deck.update" -> WriteRequest("PATCH", pathFor(DECKS_PATH, intent), intent.payload)
        "deck.delete" -> WriteRequest("DELETE", pathFor(DECKS_PATH, intent), intent.payload)
        "card.create" -> WriteRequest("POST", CARDS_PATH, intent.payload)
        "card.update" -> WriteRequest("PATCH", pathFor(CARDS_PATH, intent), intent.payload)
        "card.delete" -> WriteRequest("DELETE", pathFor(CARDS_PATH, intent), intent.payload)
        "review.record" -> WriteRequest("POST", REVIEWS_PATH, intent.payload)
        else -> throw IllegalArgumentException("Unknown outbox intent type: ${intent.type}")
    }

    private fun pathFor(base: String, intent: OutboxIntentRow): String {
        val clientId =
            json.parseToJsonElement(intent.payload).jsonObject["clientId"]?.jsonPrimitive?.content
                ?: throw IllegalArgumentException("a ${intent.type} intent carries no clientId")
        return "$base/${URLEncoder.encode(clientId, "UTF-8").replace("+", "%20")}"
    }
}
