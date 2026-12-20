package com.royaraqamia.app.store.chats

import com.royaraqamia.app.store.outbox.OutboxIntentRow
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The native drain's Chats request mapping matches the web transport. */
class ChatsWriteTransportTest {
    private fun row(payload: String, type: String = "message.send"): OutboxIntentRow =
        OutboxIntentRow(
            seq = 1,
            id = "intent-1",
            entity = "chat_message",
            type = type,
            payload = payload,
            createdAt = 1,
            attempts = 0,
            status = OutboxIntentRow.STATUS_PENDING,
            lastError = null,
            nextAttemptAt = 0,
        )

    @Test
    fun `maps a text line to the thread messages route`() {
        val request =
            ChatsWriteTransport.requestFor(
                row("""{"conversationId":"c 1","clientId":"client-1","body":"مرحبا","replyToId":"r-1"}""")
            )!!
        assertEquals("POST", request.method)
        assertEquals("/api/chats/c%201/messages", request.path)
        val body = JSONObject(request.body!!)
        assertEquals("client-1", body.getString("clientId"))
        assertEquals("مرحبا", body.getString("body"))
        assertEquals("r-1", body.getString("replyToId"))
    }

    @Test
    fun `defers a line whose attachment bytes are not uploaded yet`() {
        val request =
            ChatsWriteTransport.requestFor(
                row(
                    """{"conversationId":"c-1","clientId":"client-1","body":"","attachments":[{"key":"out:client-1:0","fileName":"a.png","mimeType":"image/png","byteSize":3}]}"""
                )
            )
        assertNull(request)
    }

    @Test
    fun `sends uploaded attachment descriptors with the line`() {
        val payload =
            JSONObject()
                .put("conversationId", "c-1")
                .put("clientId", "client-1")
                .put("body", "")
                .put(
                    "attachments",
                    org.json.JSONArray().put(
                        JSONObject()
                            .put("key", "out:client-1:0")
                            .put(
                                "uploaded",
                                JSONObject()
                                    .put("storagePath", "chats/c-1/a.png")
                                    .put("fileName", "a.png")
                                    .put("mimeType", "image/png")
                                    .put("byteSize", 3),
                            ),
                    ),
                )
        val request = ChatsWriteTransport.requestFor(row(payload.toString()))!!
        assertEquals("POST", request.method)
        val body = JSONObject(request.body!!)
        assertEquals("client-1", body.getString("clientId"))
        assertTrue(!body.has("body"))
        val attachments = body.getJSONArray("attachments")
        assertEquals(1, attachments.length())
        assertEquals("chats/c-1/a.png", attachments.getJSONObject(0).getString("storagePath"))
    }

    @Test(expected = IllegalArgumentException::class)
    fun `refuses an unknown intent type`() {
        ChatsWriteTransport.requestFor(row("{}", type = "message.edit"))
    }
}
