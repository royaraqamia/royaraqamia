package com.royaraqamia.app.viewer

import android.content.ComponentName
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.util.Log
import android.webkit.WebView
import androidx.core.content.FileProvider
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import com.royaraqamia.app.R
import com.royaraqamia.app.debug.BridgeHarnessActivity
import com.royaraqamia.app.fileviewer.R as DocumentR
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.SocketTimeoutException
import java.util.concurrent.TimeUnit
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Device checks that run on the Android emulator in CI (`.github/workflows/android-device-tests.yml`).
 *
 * These are the checks a JVM/Robolectric test cannot make: the exported
 * `FileViewerActivity` really renders text, images, `.env` masking and the
 * isolated document host, its intent boundary rejects `file://`, and the
 * Phase 6 transient bridge grant is removed when the viewer closes.
 */
@RunWith(AndroidJUnit4::class)
class ViewerDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val device = UiDevice.getInstance(instrumentation)

    @Before
    fun setUp() {
        runCatching { device.wakeUp() }
    }

    @Test
    fun textFileOpensInNativeViewer() {
        val uri = fixture("device-notes.txt", "Device viewer text sample".toByteArray())
        val scenario = launch(viewerIntent(uri, "text/plain"))
        try {
            assertNotNull(waitForText("device-notes.txt"))
            assertNotNull(waitForText("Device viewer text sample"))
            screenshot("viewer-text")
        } finally {
            scenario.close()
        }
    }

    @Test
    fun imageFileOpensInNativeViewer() {
        val bitmap = Bitmap.createBitmap(96, 96, Bitmap.Config.ARGB_8888)
        Canvas(bitmap).drawColor(Color.rgb(31, 119, 180))
        val bytes =
            ByteArrayOutputStream().use { output ->
                bitmap.compress(Bitmap.CompressFormat.PNG, 100, output)
                output.toByteArray()
            }
        val uri = fixture("device-image.png", bytes)
        val scenario = launch(viewerIntent(uri, "image/png"))
        try {
            assertNotNull(waitForText("device-image.png"))
            assertNotNull(waitForDesc("device-image.png"))
            screenshot("viewer-image")
        } finally {
            scenario.close()
        }
    }

    @Test
    fun envFileMasksAndRevealsValues() {
        val uri = fixture(".env", "API_KEY=device_secret_value".toByteArray())
        val scenario = launch(viewerIntent(uri, "text/plain"))
        try {
            assertNotNull(waitForText(context.getString(R.string.viewer_env_masked_notice)))
            assertNotNull(waitForText("API_KEY= \u2022\u2022\u2022\u2022\u2022\u2022"))
            val menu = waitForDesc(context.getString(R.string.viewer_more))
            menu.click()
            val reveal = waitForText(context.getString(R.string.viewer_env_reveal))
            reveal.click()
            assertNotNull(waitForText("API_KEY=device_secret_value"))
        } finally {
            scenario.close()
        }
    }

    @Test
    fun documentPreviewStartsIsolatedHostInSafeMode() {
        val html =
            """
            <!doctype html>
            <html><body><h1>Device document sample</h1></body></html>
            """.trimIndent()
        val uri = fixture("device-doc.html", html.toByteArray())
        val scenario = launch(viewerIntent(uri, "text/html"))
        try {
            val open = waitForText(context.getString(R.string.viewer_document_open))
            open.click()
            assertNotNull(waitForText("device-doc.html"))
            assertNotNull(waitForText("Safe mode"))
            assertNotNull(waitForText("Open as web page"))
            waitUntilGone(context.getString(DocumentR.string.document_loading))
            SystemClock.sleep(500)
            assertTrue(
                "document host showed its error page",
                device.findObject(
                    By.text(context.getString(DocumentR.string.document_error_title))
                ) == null,
            )
            screenshot("viewer-document")
            waitForText("Open as web page").click()
            assertNotNull(waitForText("Open as a web page?"))
            waitForText("Cancel").click()
        } finally {
            runCatching { device.pressBack() }
            scenario.close()
        }
    }

    @Test
    fun exportedViewerRejectsFileScheme() {
        val intent =
            Intent(Intent.ACTION_VIEW)
                .setClassName(context, FileViewerActivity::class.java.name)
                .setDataAndType(Uri.parse("file:///sdcard/Download/secret.txt"), "text/plain")
        val scenario = ActivityScenario.launch<FileViewerActivity>(intent)
        try {
            assertNotNull(waitForText(context.getString(R.string.viewer_unable_title)))
            assertNotNull(waitForText(context.getString(R.string.viewer_invalid_request)))
            screenshot("viewer-rejected-file-uri")
        } finally {
            scenario.close()
        }
    }

    @Test
    fun bridgeTransientSessionIsRemovedWhenViewerCloses() {
        val app = context.applicationContext
        val prepared =
            ViewerBridge.prepare(
                context = app,
                fileName = "bridge-note.txt",
                mimeType = "text/plain",
                sourceType = "text",
                sourceValue = "Bridge text sample",
            )
        assertTrue(
            "bridge text should materialize",
            prepared is ViewerBridgeResult.Prepared,
        )
        val session = prepared as ViewerBridgeResult.Prepared
        assertTrue("staged file exists", session.file.exists())
        val uri =
            FileProvider.getUriForFile(
                app,
                "${app.packageName}.fileprovider",
                session.file,
            )
        val scenario = launch(viewerIntent(uri, session.mimeType))
        try {
            assertNotNull(waitForText("Bridge text sample"))
        } finally {
            scenario.close()
        }
        val deadline = SystemClock.uptimeMillis() + 5_000
        while (session.sessionDir.exists() && SystemClock.uptimeMillis() < deadline) {
            SystemClock.sleep(100)
        }
        assertTrue("bridge session should be cleaned on viewer close", !session.sessionDir.exists())
    }

    @Test
    fun pdfRendersInNativeViewerWithPrintAction() {
        val uri = fixture("device-pdf.pdf", minimalPdf())
        val scenario = launch(viewerIntent(uri, "application/pdf"))
        try {
            assertNotNull(waitForText("device-pdf.pdf"))
            assertNotNull(
                waitForText(context.getString(R.string.viewer_pdf_page, "1", "1"), 60_000),
            )
            screenshot("viewer-pdf")
            waitForDesc(context.getString(R.string.viewer_more)).click()
            assertNotNull(waitForText(context.getString(R.string.viewer_print)))
        } finally {
            scenario.close()
        }
    }

    @Test
    fun audioFilePlaysInNativeMediaStage() {
        val uri = fixture("device-tone.wav", wavBytes())
        val scenario = launch(viewerIntent(uri, "audio/wav"))
        val token =
            SessionToken(
                context.applicationContext,
                ComponentName(context.applicationContext, ViewerMediaService::class.java),
            )
        val controller =
            MediaController.Builder(context.applicationContext, token)
                .buildAsync()
                .get(15, TimeUnit.SECONDS)
        try {
            assertNotNull(waitForText("device-tone.wav"))
            val deadline = SystemClock.uptimeMillis() + 20_000
            var playing = false
            while (!playing && SystemClock.uptimeMillis() < deadline) {
                instrumentation.runOnMainSync { playing = controller.isPlaying }
                if (!playing) SystemClock.sleep(100)
            }
            var playbackState = 0
            instrumentation.runOnMainSync { playbackState = controller.playbackState }
            assertTrue(
                "Media3 session should be playing (state=$playbackState)",
                playing,
            )
            screenshot("viewer-audio")
        } finally {
            instrumentation.runOnMainSync { runCatching { controller.release() } }
            scenario.close()
        }
    }

    @Test
    fun officeDocumentOpensInIsolatedPreview() {
        val uri =
            fixture(
                "device-office.docx",
                docxBytes(),
            )
        val mime =
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        val scenario = launch(viewerIntent(uri, mime))
        try {
            assertNotNull(waitForText("device-office.docx"))
            waitForText(context.getString(R.string.viewer_document_open)).click()
            assertNotNull(waitForText(context.getString(DocumentR.string.document_badge_preview)))
            assertNotNull(waitForText(context.getString(DocumentR.string.document_open_other)))
            waitUntilGone(context.getString(DocumentR.string.document_loading))
            SystemClock.sleep(500)
            val supported = webViewMajor() >= 111
            assertTrue(
                "document host showed its error page",
                device.findObject(
                    By.text(context.getString(DocumentR.string.document_error_title))
                ) == null,
            )
            if (supported) {
                assertTrue(
                    "document host reported WebView unavailable/outdated",
                    device.findObject(
                        By.text(context.getString(DocumentR.string.document_outdated_title))
                    ) == null &&
                        device.findObject(
                            By.text(context.getString(DocumentR.string.document_unavailable_title))
                        ) == null,
                )
            }
            screenshot("viewer-office")
        } finally {
            runCatching { device.pressBack() }
            scenario.close()
        }
    }

    @Test
    fun unknownBinaryShowsUnsupportedFallback() {
        val uri = fixture("device-unknown.bin", byteArrayOf(0, 1, 2, 3, 0x7f, 0x10, 0x20))
        val scenario = launch(viewerIntent(uri, "application/octet-stream"))
        try {
            assertNotNull(waitForText("device-unknown.bin"))
            assertNotNull(waitForText(context.getString(R.string.viewer_unsupported_title)))
            assertNotNull(waitForText(context.getString(R.string.viewer_unsupported_body)))
            screenshot("viewer-unsupported")
        } finally {
            scenario.close()
        }
    }

    @Test
    fun invalidApkShowsInspectionError() {
        val uri = fixture("broken.apk", "not an apk".toByteArray())
        val scenario = launch(viewerIntent(uri, "application/vnd.android.package-archive"))
        try {
            assertNotNull(waitForText(context.getString(R.string.viewer_apk_error_title), 60_000))
            assertNotNull(waitForText(context.getString(R.string.viewer_apk_error_not_apk)))
            screenshot("viewer-apk-error")
        } finally {
            scenario.close()
        }
    }

    @Test
    fun apkInspectsAndConfirmsSystemInstall() {
        val source = File(context.applicationInfo.sourceDir)
        val directory = File(context.cacheDir, "device-tests").apply { mkdirs() }
        val staged = File(directory, "self-inspect.apk")
        source.inputStream().use { input ->
            staged.outputStream().use { output -> input.copyTo(output) }
        }
        val uri =
            FileProvider.getUriForFile(
                context,
                "${context.packageName}.fileprovider",
                staged,
            )
        val scenario = launch(viewerIntent(uri, "application/vnd.android.package-archive"))
        try {
            assertNotNull(waitForText("self-inspect.apk"))
            val installLabel = context.getString(R.string.viewer_apk_install)
            assertNotNull(waitForText(installLabel, 90_000))
            screenshot("viewer-apk")
            waitForText(installLabel).click()
            assertNotNull(waitForText(context.getString(R.string.viewer_apk_install_title)))
            assertNotNull(waitForText(context.getString(R.string.viewer_apk_install_confirm)))
            waitForText(context.getString(R.string.viewer_cancel)).click()
        } finally {
            scenario.close()
            staged.delete()
        }
    }

    @Test
    fun settingsAndOpenLinkEntriesOpen() {
        val settings =
            launch(
                Intent(context, FileViewerActivity::class.java)
                    .setAction(ViewerIntents.ACTION_SETTINGS),
            )
        try {
            assertNotNull(waitForText(context.getString(R.string.viewer_settings)))
            assertNotNull(waitForText(context.getString(R.string.viewer_open_file)))
            assertNotNull(waitForText(context.getString(R.string.viewer_open_folder)))
            assertNotNull(waitForText(context.getString(R.string.viewer_open_link)))
            assertNotNull(waitForText(context.getString(R.string.viewer_open_default)))
            screenshot("viewer-settings")
        } finally {
            settings.close()
        }

        val link =
            launch(
                Intent(context, FileViewerActivity::class.java)
                    .setAction(ViewerIntents.ACTION_OPEN_LINK),
            )
        try {
            assertNotNull(waitForText(context.getString(R.string.viewer_remote_title)))
            assertNotNull(waitForText(context.getString(R.string.viewer_remote_hint)))
            assertNotNull(waitForText(context.getString(R.string.viewer_remote_open)))
            assertNotNull(waitForText(context.getString(R.string.viewer_remote_save_offline)))
            screenshot("viewer-open-link")
        } finally {
            link.close()
        }
    }

    @Test
    fun remoteDownloadAndOfflineShelfRoundTrip() {
        val body = "Remote link sample"
        val bodyBytes = body.toByteArray()
        val server = ServerSocket(0, 5, InetAddress.getByName("127.0.0.1"))
        val port = server.localPort
        val responder =
            Thread {
                try {
                    server.accept().use { socket ->
                        socket.soTimeout = 10_000
                        val input = socket.getInputStream().bufferedReader()
                        while (true) {
                            val line = input.readLine() ?: break
                            if (line.isEmpty()) break
                        }
                        val output = socket.getOutputStream()
                        val header =
                            "HTTP/1.1 200 OK\r\n" +
                                "Content-Type: text/plain; charset=utf-8\r\n" +
                                "Content-Length: ${bodyBytes.size}\r\n" +
                                "Connection: close\r\n\r\n"
                        output.write(header.toByteArray(Charsets.US_ASCII))
                        output.write(bodyBytes)
                        output.flush()
                    }
                } catch (_: SocketTimeoutException) {
                } catch (_: Exception) {
                }
            }.apply {
                name = "viewer-remote-fixture"
                isDaemon = true
                start()
            }
        val remoteDir = File(context.cacheDir, "device-tests-remote")
        val shelfDir = File(context.filesDir, "viewer-downloads")
        remoteDir.deleteRecursively()
        shelfDir.deleteRecursively()
        val shelf = ViewerOfflineShelf(shelfDir)
        try {
            val target = ViewerRemote.parse("http://127.0.0.1:$port/remote-note.txt")
            assertNotNull("remote target should parse", target)
            assertEquals("127.0.0.1", target!!.host)
            val result = ViewerRemote.download(target, remoteDir, "0123456789abcdef0123456789abcdef")
            assertTrue("download failed: $result", result is ViewerRemoteResult.Ok)
            val downloaded = (result as ViewerRemoteResult.Ok).downloaded
            assertEquals(body, downloaded.file.readText())
            assertEquals(ViewerKind.TEXT, downloaded.kind)
            val saved =
                shelf.saveFile(
                    source = downloaded.file,
                    displayName = downloaded.displayName,
                    mimeType = downloaded.mimeType,
                    host = downloaded.host,
                    kind = downloaded.kind,
                )
            assertTrue("shelf save failed: $saved", saved is ViewerShelfSave.Saved)
            val entry = (saved as ViewerShelfSave.Saved).entry
            val opened = shelf.open(context, entry)
            assertEquals(body, opened.text)
            assertTrue(opened.sourceOffline)
            assertEquals(1, shelf.entries().size)
            assertTrue(shelf.delete(entry.id))
            assertEquals(0, shelf.entries().size)
        } finally {
            server.close()
            responder.join(3_000)
            remoteDir.deleteRecursively()
            shelfDir.deleteRecursively()
        }
    }

    @Test
    fun capacitorPluginOpensNativeViewerFromShellWebView() {
        assumeTrue("Capacitor requires WebView 111+", webViewMajor() >= 111)
        val bridgeDir = File(context.cacheDir, ViewerBridge.CACHE_DIR)
        bridgeDir.deleteRecursively()
        val scenario =
            ActivityScenario.launch<BridgeHarnessActivity>(
                Intent(context, BridgeHarnessActivity::class.java)
            )
        try {
            assertNotNull(waitForText("Bridge text sample from harness", 60_000))
            screenshot("viewer-bridge-harness")
        } finally {
            val closeDeadline = SystemClock.uptimeMillis() + 10_000
            while (bridgeDir.exists() && SystemClock.uptimeMillis() < closeDeadline) {
                // A system error dialog or an unfocused viewer window can swallow
                // the first Back event; retry until the viewer destroys and cleans.
                runCatching { device.pressBack() }
                SystemClock.sleep(500)
            }
            runCatching { scenario.close() }
        }
        assertFalse("bridge cache should be removed when the viewer closes", bridgeDir.exists())
    }

    private fun fixture(name: String, bytes: ByteArray): Uri {
        val directory = File(context.cacheDir, "device-tests")
        directory.mkdirs()
        val file = File(directory, name)
        FileOutputStream(file).use { it.write(bytes) }
        return FileProvider.getUriForFile(
            context,
            "${context.packageName}.fileprovider",
            file,
        )
    }

    private fun viewerIntent(uri: Uri, mimeType: String?): Intent =
        Intent(Intent.ACTION_VIEW)
            .setClassName(context, FileViewerActivity::class.java.name)
            .setDataAndType(uri, mimeType)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)

    private fun launch(intent: Intent): ActivityScenario<FileViewerActivity> =
        ActivityScenario.launch<FileViewerActivity>(intent)

    private fun waitForText(
        text: String,
        timeoutMs: Long = 30_000,
    ): UiObject2 = waitFor("text '$text'", timeoutMs) { device.findObject(By.text(text)) }

    private fun waitForAnyText(
        texts: List<String>,
        timeoutMs: Long = 30_000,
    ): UiObject2 =
        waitFor("any of ${texts.joinToString()}", timeoutMs) {
            texts.firstNotNullOfOrNull { device.findObject(By.text(it)) }
        }

    private fun waitForDesc(
        desc: String,
        timeoutMs: Long = 30_000,
    ): UiObject2 = waitFor("description '$desc'", timeoutMs) { device.findObject(By.desc(desc)) }

    private fun waitFor(
        label: String,
        timeoutMs: Long,
        lookup: () -> UiObject2?,
    ): UiObject2 {
        val deadline = SystemClock.uptimeMillis() + timeoutMs
        while (SystemClock.uptimeMillis() < deadline) {
            lookup()?.let { return it }
            SystemClock.sleep(250)
        }
        screenshot("timeout-" + label.filter { it.isLetterOrDigit() }.take(40))
        logHierarchy(label)
        throw AssertionError("Timed out after ${timeoutMs}ms waiting for $label")
    }

    private fun logHierarchy(label: String) {
        runCatching {
            val output = ByteArrayOutputStream()
            device.dumpWindowHierarchy(output)
            val xml = output.toString("UTF-8")
            Log.w("ViewerDeviceTest", "HIERARCHY [$label] ${xml.length} chars")
            var offset = 0
            while (offset < xml.length) {
                val end = minOf(offset + 3000, xml.length)
                Log.w("ViewerDeviceTest", xml.substring(offset, end))
                offset = end
            }
        }
    }

    private fun waitUntilGone(
        text: String,
        timeoutMs: Long = 30_000,
    ) {
        val deadline = SystemClock.uptimeMillis() + timeoutMs
        while (SystemClock.uptimeMillis() < deadline) {
            if (device.findObject(By.text(text)) == null) return
            SystemClock.sleep(250)
        }
        screenshot("timeout-gone-" + text.filter { it.isLetterOrDigit() }.take(30))
        throw AssertionError("Timed out after ${timeoutMs}ms waiting for text '$text' to disappear")
    }

    private fun webViewMajor(): Int {
        val info = runCatching { WebView.getCurrentWebViewPackage() }.getOrNull() ?: return 0
        return Regex("(\\d+)")
            .find(info.versionName.orEmpty())
            ?.groupValues
            ?.get(1)
            ?.toIntOrNull() ?: 0
    }

    private fun minimalPdf(): ByteArray {
        val content = "BT /F1 18 Tf 30 100 Td (Device PDF sample) Tj ET"
        val objects =
            listOf(
                "<< /Type /Catalog /Pages 2 0 R >>",
                "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R " +
                    "/Resources << /Font << /F1 5 0 R >> >> >>",
                "<< /Length ${content.length} >>\nstream\n$content\nendstream",
                "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
            )
        val document = StringBuilder("%PDF-1.4\n")
        val offsets = IntArray(objects.size)
        objects.forEachIndexed { index, body ->
            offsets[index] = document.length
            document.append("${index + 1} 0 obj\n").append(body).append("\nendobj\n")
        }
        val xref = document.length
        document.append("xref\n0 ${objects.size + 1}\n0000000000 65535 f \n")
        offsets.forEach { offset ->
            document.append(offset.toString().padStart(10, '0') + " 00000 n \n")
        }
        document
            .append("trailer\n<< /Size ${objects.size + 1} /Root 1 0 R >>\n")
            .append("startxref\n$xref\n%%EOF\n")
        return document.toString().toByteArray(Charsets.US_ASCII)
    }

    private fun wavBytes(): ByteArray {
        val sampleRate = 8_000
        val samples = 240_000
        val dataSize = samples * 2
        val out = ByteArrayOutputStream()
        fun le16(value: Int) {
            out.write(value and 0xff)
            out.write((value shr 8) and 0xff)
        }
        fun le32(value: Int) {
            out.write(value and 0xff)
            out.write((value shr 8) and 0xff)
            out.write((value shr 16) and 0xff)
            out.write((value shr 24) and 0xff)
        }
        out.write("RIFF".toByteArray(Charsets.US_ASCII))
        le32(36 + dataSize)
        out.write("WAVE".toByteArray(Charsets.US_ASCII))
        out.write("fmt ".toByteArray(Charsets.US_ASCII))
        le32(16)
        le16(1)
        le16(1)
        le32(sampleRate)
        le32(sampleRate * 2)
        le16(2)
        le16(16)
        out.write("data".toByteArray(Charsets.US_ASCII))
        le32(dataSize)
        for (index in 0 until samples) {
            val value = (Math.sin(2.0 * Math.PI * 440.0 * index / sampleRate) * 8000).toInt()
            le16(value)
        }
        return out.toByteArray()
    }

    private fun docxBytes(): ByteArray {
        val xml =
            """
            <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
            <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
              <w:body>
                <w:p><w:r><w:t>Device Office sample</w:t></w:r></w:p>
              </w:body>
            </w:document>
            """.trimIndent()
        val out = ByteArrayOutputStream()
        ZipOutputStream(out).use { zip ->
            zip.putNextEntry(ZipEntry("word/document.xml"))
            zip.write(xml.toByteArray(Charsets.UTF_8))
            zip.closeEntry()
        }
        return out.toByteArray()
    }

    private fun screenshot(name: String) {
        runCatching {
            // The shell command writes outside the app sandbox, so the artifact
            // survives Gradle uninstalling the APK after connectedAndroidTest.
            // executeShellCommand runs one argv without a shell, so mkdir and
            // screencap are separate commands.
            shellCommand("mkdir -p /data/local/tmp/roya-device-tests")
            shellCommand("screencap -p /data/local/tmp/roya-device-tests/$name.png")
            shellCommand("uiautomator dump /data/local/tmp/roya-device-tests/$name.xml")
        }
    }

    private fun shellCommand(command: String) {
        val output = instrumentation.uiAutomation.executeShellCommand(command)
        ParcelFileDescriptor.AutoCloseInputStream(output).use { it.readBytes() }
    }
}
