package com.royaraqamia.app.viewer

import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The shared capability/fixtures table read by both the React door's suite
 * (`shared/fixtures/__tests__/file-viewer-capabilities.test.ts`) and this one.
 * Every case pins the two classifiers to the same row, and the limits are the
 * bridge constants the native plugin enforces.
 */
class ViewerCapabilitiesFixtureTest {
    private val root: JsonObject = fixture()

    @Test
    fun `manifest shape names every web kind and native kind`() {
        assertEquals(1, root.getValue("schemaVersion").jsonPrimitive.int)
        val doors = root.getValue("nativeDoors").jsonPrimitive.content
        assertTrue(doors == "true" || doors == "false")
        assertTrue(root.getValue("notes").jsonPrimitive.content.isNotBlank())

        val capabilities = root.getValue("capabilities").jsonObject
        assertEquals(
            setOf("image", "audio", "video", "pdf", "document", "code", "file"),
            capabilities.keys,
        )
        val nativeKinds = ViewerKind.entries.map { it.name }.toSet()
        for ((webKind, value) in capabilities) {
            val row = value.jsonObject
            val door = row.getValue("door").jsonPrimitive.content
            assertTrue("$webKind door", door == "true" || door == "false")
            val kinds = row.getValue("nativeKinds").jsonArray.map { it.jsonPrimitive.content }
            assertTrue("$webKind nativeKinds is empty", kinds.isNotEmpty())
            assertTrue("$webKind has an unknown native kind", kinds.all { it in nativeKinds })
        }
    }

    @Test
    fun `limits match the bridge constants`() {
        val limits = root.getValue("limits").jsonObject
        assertEquals(ViewerBridge.MAX_URL_BYTES, limits.getValue("urlBytes").jsonPrimitive.long)
        assertEquals(
            ViewerBridge.MAX_DATA_URL_CHARS.toLong(),
            limits.getValue("dataUrlChars").jsonPrimitive.long,
        )
        assertEquals(ViewerBridge.MAX_DATA_BYTES.toLong(), limits.getValue("dataBytes").jsonPrimitive.long)
        assertEquals(ViewerBridge.MAX_TEXT_BYTES.toLong(), limits.getValue("textBytes").jsonPrimitive.long)
    }

    @Test
    fun `every fixture case classifies to the shared native kind`() {
        val cases = root.getValue("cases").jsonArray.map { it.jsonObject }
        assertTrue(cases.isNotEmpty())
        assertEquals(cases.size, cases.map { it.getValue("name").jsonPrimitive.content }.toSet().size)
        val webKinds = setOf("image", "audio", "video", "pdf", "document", "code", "file")
        for (case in cases) {
            val name = case.getValue("name").jsonPrimitive.content
            val fileName = case.getValue("fileName").jsonPrimitive.content
            val mimeType = case.getValue("mimeType").jsonPrimitive.content
            val webKind = case.getValue("webKind").jsonPrimitive.content
            val nativeKind = case.getValue("nativeKind").jsonPrimitive.content
            assertTrue("$name webKind $webKind", webKind in webKinds)
            val headerHex =
                case["headerHex"]?.jsonPrimitive?.content?.takeIf { it.isNotEmpty() }
            val header =
                if (headerHex == null) {
                    null
                } else {
                    assertTrue("$name headerHex", headerHex.matches(Regex("[0-9a-fA-F]+")) && headerHex.length % 2 == 0)
                    headerHex.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
                }
            val actual = ViewerFormat.classify(fileName, mimeType, header)
            assertNotNull(actual)
            assertEquals("$name nativeKind", ViewerKind.valueOf(nativeKind), actual)
        }
    }

    private fun fixture(): JsonObject {
        val start = File(System.getProperty("user.dir") ?: ".").absoluteFile
        var candidate: File? = start
        while (candidate != null) {
            val file = File(candidate, "shared/fixtures/file-viewer/capabilities.json")
            if (file.isFile) {
                return Json.parseToJsonElement(file.readText()).jsonObject
            }
            candidate = candidate.parentFile
        }
        throw IllegalStateException("shared/fixtures/file-viewer/capabilities.json not found above $start")
    }
}
