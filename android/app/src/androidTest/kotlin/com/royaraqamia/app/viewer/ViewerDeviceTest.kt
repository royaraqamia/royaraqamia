package com.royaraqamia.app.viewer

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.util.Log
import androidx.core.content.FileProvider
import com.royaraqamia.app.fileviewer.R as DocumentR
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import com.royaraqamia.app.R
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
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
