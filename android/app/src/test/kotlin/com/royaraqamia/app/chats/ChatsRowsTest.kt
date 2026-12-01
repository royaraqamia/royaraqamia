package com.royaraqamia.app.chats

import com.royaraqamia.app.contracts.ApiResult
import com.royaraqamia.app.contracts.ContractCodec
import com.royaraqamia.app.contracts.generated.ChatThreadsResponse
import com.royaraqamia.app.contracts.generated.ChatThreadsResponseThreadsItem
import com.royaraqamia.app.contracts.generated.ChatThreadsResponseThreadsItemSpecialistScope
import com.royaraqamia.app.contracts.generated.ChatThreadsResponseThreadsItemTurnPhase
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.contentOrNull
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * The Chats tab's rows, pinned against the site (#2013).
 *
 * The body is one list answer, decoded with the generated contract; the expected
 * pinned row, open order and per-row identity are the web's answers too
 * (`frontend/ui/chats/__tests__/chats-rows.test.ts` reads the same file). This
 * is what makes a specialist that the page interleaves and the app pins — or a
 * mark one client invents — a red test rather than a difference nobody sees
 * while the port is switched off.
 */
class ChatsRowsTest {
    private val fixture =
        ContractCodec.json
            .parseToJsonElement(File(fixturesDirectory(), "chats-rows.json").readText())
            .jsonObject
    private val assistantName = fixture.getValue("assistantName").jsonPrimitive.content
    private val expected = fixture.getValue("expect").jsonObject

    private val threads: List<ChatThreadsResponseThreadsItem> =
        run {
            val decoded = ContractCodec.decode<ChatThreadsResponse>(fixture.getValue("body").toString())
            assertTrue("the fixture body does not decode", decoded is ApiResult.Success)
            (decoded as ApiResult.Success).value.threads.orEmpty()
        }

    @Test
    fun `pins only the general assistant and keeps every other row in the server order`() {
        val sections = chatsSections(threads)

        assertEquals(
            expected["pinned"]?.jsonPrimitive?.content,
            sections.assistant?.id,
        )
        assertEquals(
            expected.getValue("open").jsonArray.map { it.jsonPrimitive.content },
            sections.open.map { it.id },
        )
        assertEquals(
            expected.getValue("count").jsonPrimitive.content.toInt(),
            sections.count,
        )
    }

    @Test
    fun `draws each row the way the site does`() {
        val rows = expected.getValue("rows").jsonObject

        for (thread in threads) {
            val row = rows.getValue(thread.id).jsonObject
            val identity = chatRowIdentity(thread, assistantName)

            assertEquals(thread.id, row.getValue("label").jsonPrimitive.content, identity.label)
            assertEquals(
                thread.id,
                row["markVariant"]?.jsonPrimitive?.contentOrNull?.toIntOrNull(),
                identity.markVariant,
            )
            assertEquals(thread.id, row.getValue("markName").jsonPrimitive.content, identity.markName)
            assertEquals(
                thread.id,
                row["scope"]?.jsonPrimitive?.contentOrNull?.let {
                    ChatThreadsResponseThreadsItemSpecialistScope.valueOf(it.uppercase())
                },
                identity.scope,
            )
            assertEquals(
                thread.id,
                row["serverPhase"]?.jsonPrimitive?.contentOrNull?.let {
                    ChatThreadsResponseThreadsItemTurnPhase.valueOf(it.uppercase())
                },
                identity.serverPhase,
            )
        }
    }

    /** The fixture sits in the repository beside the contract, as the suite does. */
    private fun fixturesDirectory(): File {
        val start = File(System.getProperty("user.dir") ?: ".").absoluteFile
        var candidate: File? = start
        while (candidate != null) {
            val fixtures = File(candidate, "shared/fixtures/parity")
            if (fixtures.isDirectory) return fixtures
            candidate = candidate.parentFile
        }
        throw IllegalStateException("shared/fixtures/parity not found above $start")
    }
}
