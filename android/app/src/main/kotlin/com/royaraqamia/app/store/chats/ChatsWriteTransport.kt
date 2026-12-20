package com.royaraqamia.app.store.chats

import com.royaraqamia.app.store.outbox.OutboxIntentRow
import com.royaraqamia.app.store.outbox.WriteRequest
import java.net.URLEncoder
import org.json.JSONArray
import org.json.JSONObject

/**
 * A queued chat line as the request the web's outbox sends (#2620, Phase 2).
 *
 * Mirrors `frontend/api/chats/sync-transport.ts`: the message is POSTed to the
 * thread's messages route with its client-minted id, so a replay lands the same
 * row. A line whose attachments are still waiting for their bytes is deferred
 * (null) to the page, which owns the media store and the upload step; a line
 * whose attachments have all been uploaded can finish here from their recorded
 * descriptors.
 */
object ChatsWriteTransport {
    const val PRODUCT = "chats"
    const val INTENT = "message.send"

    fun requestFor(intent: OutboxIntentRow): WriteRequest? {
        if (intent.type != INTENT) {
            throw IllegalArgumentException("Unknown chats outbox intent: ${intent.type}")
        }
        val payload = JSONObject(intent.payload)
        val conversationId =
            payload.optString("conversationId", "")
                .ifEmpty { throw IllegalArgumentException("a message.send intent carries no conversationId") }
        val clientId =
            payload.optString("clientId", "")
                .ifEmpty { throw IllegalArgumentException("a message.send intent carries no clientId") }

        val attachments = payload.optJSONArray("attachments")
        val uploaded = JSONArray()
        if (attachments != null && attachments.length() > 0) {
            for (index in 0 until attachments.length()) {
                val attachment =
                    attachments.optJSONObject(index)
                        ?: throw IllegalArgumentException("a message.send attachment is malformed")
                val descriptor = attachment.optJSONObject("uploaded") ?: return null
                uploaded.put(JSONObject(descriptor.toString()))
            }
        }

        val body = JSONObject().put("clientId", clientId)
        val text = payload.optString("body", "")
        if (text.isNotEmpty()) body.put("body", text)
        if (payload.has("replyToId") && !payload.isNull("replyToId")) {
            val replyToId = payload.optString("replyToId", "")
            if (replyToId.isNotEmpty()) body.put("replyToId", replyToId)
        }
        if (uploaded.length() > 0) body.put("attachments", uploaded)

        val path =
            "/api/chats/${URLEncoder.encode(conversationId, "UTF-8").replace("+", "%20")}/messages"
        return WriteRequest("POST", path, body.toString())
    }
}
