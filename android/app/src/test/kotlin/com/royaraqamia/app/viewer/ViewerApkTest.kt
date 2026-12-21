package com.royaraqamia.app.viewer

import java.io.ByteArrayInputStream
import java.io.File
import java.io.InputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class ViewerApkTest {
    @get:Rule
    val temporary = TemporaryFolder()

    private fun artifact(
        uri: String,
        displayName: String,
        sha256: String = "aa",
        packageName: String = "com.example.demo",
        versionCode: Long = 10,
        splitName: String? = null,
        signers: List<ApkSigner> = listOf(ApkSigner("AA", "BB")),
        permissions: List<String> = listOf("android.permission.INTERNET"),
        archiveBytes: Long = 100,
        unpackedBytes: Long? = 200,
        activities: Int = 1,
        label: String? = "Demo",
    ) = ApkArtifact(
        uri = uri,
        displayName = displayName,
        archiveBytes = archiveBytes,
        unpackedBytes = unpackedBytes,
        sha256 = sha256,
        packageName = packageName,
        versionName = "1.0",
        versionCode = versionCode,
        minSdk = 26,
        targetSdk = 36,
        label = label,
        icon = null,
        permissions = permissions,
        components = listOf(
            ApkComponent(ApkComponentKind.ACTIVITY, "$packageName.Main", true)
        ),
        componentCounts = ApkComponentCounts(activities = activities),
        componentsTruncated = false,
        signers = signers,
        splitName = splitName,
        debuggable = false,
    )

    private fun ready(artifact: ApkArtifact): ApkEntry = ApkEntry.Ready(artifact)

    @Test
    fun `copy and hash writes the file and reports its sha256`() {
        val target = File(temporary.root, "staged.apk")
        val result =
            ViewerApk.copyAndHash(
                ByteArrayInputStream("abc".toByteArray()),
                target,
                1024,
            ) as ViewerApk.StagedFile.Ok
        assertEquals(3L, result.sizeBytes)
        assertEquals("abc", target.readText())
        assertEquals(
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
            result.sha256,
        )
        assertEquals(result.sha256, ViewerApk.hashFile(target))
    }

    @Test
    fun `copy and hash removes the target when the size cap is exceeded`() {
        val target = File(temporary.root, "oversized.apk")
        val result =
            ViewerApk.copyAndHash(
                ByteArrayInputStream(ByteArray(33)),
                target,
                32,
            )
        assertEquals(ViewerApk.StagedFile.Failed(ApkFailure.OVERSIZED), result)
        assertFalse(target.exists())
    }

    @Test
    fun `copy and hash removes the target when the stream fails`() {
        val target = File(temporary.root, "broken.apk")
        val failing = object : InputStream() {
            override fun read(): Int = throw java.io.IOException("read failed")
        }
        val result = ViewerApk.copyAndHash(failing, target, 32)
        assertEquals(ViewerApk.StagedFile.Failed(ApkFailure.UNREADABLE), result)
        assertFalse(target.exists())
    }

    @Test
    fun `archive validation accepts a manifest archive and rejects malformed ones`() {
        val valid = zip("valid.apk", mapOf("AndroidManifest.xml" to byteArrayOf(1, 2),
            "classes.dex" to ByteArray(10)))
        val ok = ViewerApk.inspectArchive(valid) as ViewerApk.ZipCheck.Ok
        assertEquals(12L, ok.unpackedBytes)

        val missingManifest = zip("missing.apk", mapOf("classes.dex" to ByteArray(4)))
        assertEquals(ViewerApk.ZipCheck.Invalid, ViewerApk.inspectArchive(missingManifest))

        val emptyManifest = zip("empty.apk", mapOf("AndroidManifest.xml" to ByteArray(0)))
        assertEquals(ViewerApk.ZipCheck.Invalid, ViewerApk.inspectArchive(emptyManifest))

        val notZip = File(temporary.root, "plain.apk").apply { writeText("not a zip") }
        assertEquals(ViewerApk.ZipCheck.Invalid, ViewerApk.inspectArchive(notZip))

        val truncated = zip("truncated.apk", mapOf("AndroidManifest.xml" to ByteArray(4096) { 1 }))
        val bytes = truncated.readBytes()
        truncated.writeBytes(bytes.copyOf(bytes.size / 2))
        assertEquals(ViewerApk.ZipCheck.Invalid, ViewerApk.inspectArchive(truncated))
    }

    @Test
    fun `archive validation enforces entry count and unpacked ceilings`() {
        val many =
            zip(
                "many.apk",
                mapOf(
                    "AndroidManifest.xml" to byteArrayOf(1),
                    "a" to byteArrayOf(1),
                    "b" to byteArrayOf(1),
                ),
            )
        assertEquals(
            ViewerApk.ZipCheck.Ok(3L),
            ViewerApk.inspectArchive(many, maxEntries = 3, maxUnpackedBytes = 1024),
        )
        assertEquals(
            ViewerApk.ZipCheck.Oversized,
            ViewerApk.inspectArchive(many, maxEntries = 2),
        )

        val large =
            zip("large.apk", mapOf("AndroidManifest.xml" to ByteArray(64) { 1 }))
        assertEquals(
            ViewerApk.ZipCheck.Oversized,
            ViewerApk.inspectArchive(large, maxUnpackedBytes = 32),
        )
    }

    @Test
    fun `fingerprints are colon separated uppercase digests`() {
        assertEquals(
            "BA:78:16:BF:8F:01:CF:EA:41:41:40:DE:5D:AE:22:23:B0:03:61:A3:96:17:7A:9C:B4:10:FF:61:F2:00:15:AD",
            ViewerApk.fingerprint("abc".toByteArray(), "SHA-256"),
        )
        assertEquals(
            "A9:99:3E:36:47:06:81:6A:BA:3E:25:71:78:50:C2:6C:9C:D0:D8:9D",
            ViewerApk.fingerprint("abc".toByteArray(), "SHA-1"),
        )
    }

    @Test
    fun `package names are validated before display`() {
        assertEquals("com.example.demo", ViewerApk.sanitizePackageName(" com.example.demo "))
        assertEquals("com.example_demo.app2", ViewerApk.sanitizePackageName("com.example_demo.app2"))
        assertNull(ViewerApk.sanitizePackageName(null))
        assertNull(ViewerApk.sanitizePackageName(""))
        assertNull(ViewerApk.sanitizePackageName("single"))
        assertNull(ViewerApk.sanitizePackageName("com..demo"))
        assertNull(ViewerApk.sanitizePackageName("1com.example"))
        assertNull(ViewerApk.sanitizePackageName("com.example demo"))
        assertNull(ViewerApk.sanitizePackageName("com.example/" + "x".repeat(260)))
    }

    @Test
    fun `split file name heuristic recognizes split parts not the base`() {
        assertFalse(ViewerApk.looksLikeSplitFileName("base.apk"))
        assertFalse(ViewerApk.looksLikeSplitFileName("base-master.apk"))
        assertFalse(ViewerApk.looksLikeSplitFileName("demo.apk"))
        assertFalse(ViewerApk.looksLikeSplitFileName("split.txt"))
        assertTrue(ViewerApk.looksLikeSplitFileName("split_config.arm64_v8a.apk"))
        assertTrue(ViewerApk.looksLikeSplitFileName("config.xxhdpi.apk"))
        assertTrue(ViewerApk.looksLikeSplitFileName("base-arm64_v8a.apk"))
        assertTrue(ViewerApk.looksLikeSplitFileName("folder/split_fr.apk"))
    }

    @Test
    fun `base and matching splits form one split set`() {
        val base =
            artifact(
                uri = "content://p/base",
                displayName = "base.apk",
                sha256 = "b",
                permissions = listOf("android.permission.INTERNET"),
                archiveBytes = 100,
            )
        val split =
            artifact(
                uri = "content://p/split",
                displayName = "split_config.arm64_v8a.apk",
                sha256 = "s",
                splitName = "config.arm64_v8a",
                permissions = listOf("android.permission.CAMERA"),
                archiveBytes = 50,
            )
        val result =
            ViewerApk.group(
                linkedMapOf(
                    "content://p/split" to ready(split),
                    "content://p/base" to ready(base),
                )
            )
        assertEquals(2, result.splitSets.size)
        val set = result.splitSetFor("content://p/base")!!
        assertEquals(listOf("content://p/base", "content://p/split"), set.uris)
        assertEquals("content://p/base", result.splitSetFor("content://p/split")!!.base.uri)
        assertEquals(150L, set.totalArchiveBytes)
        assertEquals(400L, set.totalUnpackedBytes)
        assertEquals(
            listOf("android.permission.CAMERA", "android.permission.INTERNET"),
            set.permissions,
        )
        assertTrue(result.entries.values.all { it is ApkEntry.Ready })
    }

    @Test
    fun `a split selected alone needs its base`() {
        val split =
            artifact(
                uri = "content://p/split",
                displayName = "split_config.arm64_v8a.apk",
                splitName = "config.arm64_v8a",
            )
        val result = ViewerApk.group(linkedMapOf("content://p/split" to ready(split)))
        assertEquals(
            ApkEntry.Failed(ApkFailure.SPLIT_INCOMPLETE),
            result.entryFor("content://p/split"),
        )
        assertTrue(result.splitSets.isEmpty())
    }

    @Test
    fun `splits that disagree on version or signer are refused`() {
        val base = artifact("content://p/base", "base.apk", versionCode = 10)
        val wrongVersion =
            artifact(
                "content://p/split",
                "split_config.apk",
                splitName = "config",
                versionCode = 11,
            )
        val versionResult =
            ViewerApk.group(
                linkedMapOf(
                    "content://p/base" to ready(base),
                    "content://p/split" to ready(wrongVersion),
                )
            )
        assertEquals(
            ApkEntry.Failed(ApkFailure.SPLIT_MISMATCH),
            versionResult.entryFor("content://p/base"),
        )
        assertEquals(
            ApkEntry.Failed(ApkFailure.SPLIT_MISMATCH),
            versionResult.entryFor("content://p/split"),
        )
        assertTrue(versionResult.splitSets.isEmpty())

        val wrongSigner =
            artifact(
                "content://p/split2",
                "split_config2.apk",
                splitName = "config2",
                signers = listOf(ApkSigner("CC", "DD")),
            )
        val signerResult =
            ViewerApk.group(
                linkedMapOf(
                    "content://p/base" to ready(base),
                    "content://p/split2" to ready(wrongSigner),
                )
            )
        assertEquals(
            ApkEntry.Failed(ApkFailure.SPLIT_MISMATCH),
            signerResult.entryFor("content://p/base"),
        )
        assertTrue(signerResult.splitSets.isEmpty())
    }

    @Test
    fun `multiple splits without a base are incomplete`() {
        val one = artifact("content://p/one", "split_a.apk", splitName = "a")
        val two = artifact("content://p/two", "split_b.apk", splitName = "b")
        val result =
            ViewerApk.group(
                linkedMapOf(
                    "content://p/one" to ready(one),
                    "content://p/two" to ready(two),
                )
            )
        assertEquals(
            ApkEntry.Failed(ApkFailure.SPLIT_INCOMPLETE),
            result.entryFor("content://p/one"),
        )
        assertEquals(
            ApkEntry.Failed(ApkFailure.SPLIT_INCOMPLETE),
            result.entryFor("content://p/two"),
        )
    }

    @Test
    fun `independent apks of different packages stay separate`() {
        val one = artifact("content://p/one", "one.apk", packageName = "com.example.one")
        val two = artifact("content://p/two", "two.apk", packageName = "com.example.two")
        val result =
            ViewerApk.group(
                linkedMapOf(
                    "content://p/one" to ready(one),
                    "content://p/two" to ready(two),
                )
            )
        assertTrue(result.splitSets.isEmpty())
        assertTrue(result.entryFor("content://p/one") is ApkEntry.Ready)
        assertTrue(result.entryFor("content://p/two") is ApkEntry.Ready)
    }

    @Test
    fun `permission labels map known permissions and leave unknown ones visible`() {
        assertEquals(
            com.royaraqamia.app.R.string.viewer_perm_camera,
            viewerPermissionLabelRes("android.permission.CAMERA"),
        )
        assertEquals(
            com.royaraqamia.app.R.string.viewer_perm_notifications,
            viewerPermissionLabelRes("android.permission.POST_NOTIFICATIONS"),
        )
        assertNull(viewerPermissionLabelRes("com.example.CUSTOM_PERMISSION"))
        assertNull(viewerPermissionLabelRes(""))
    }

    @Test
    fun `failure labels cover every failure state`() {
        val labels = ApkFailure.entries.map { apkFailureLabel(it) }
        assertEquals(labels.size, labels.distinct().size)
        assertTrue(labels.all { it != 0 })
    }

    @Test
    fun `tokens are validated before deleting a staged session`() {
        val cache = temporary.newFolder("cache")
        val session = ViewerApk.createSession(cache)
        assertEquals(32, session.name.length)
        assertTrue(ViewerApk.isSafeToken(session.name))
        assertTrue(session.isDirectory)
        ViewerApk.cleanupSessionByToken(cache, session.name)
        assertFalse(session.exists())

        val outside = File(cache, "keep.txt").apply { writeText("keep") }
        ViewerApk.cleanupSessionByToken(cache, "../keep.txt")
        ViewerApk.cleanupSessionByToken(cache, "NOT-A-TOKEN")
        ViewerApk.cleanupSessionByToken(cache, null)
        assertTrue(outside.exists())
    }

    @Test
    fun `expired staged sessions are removed while fresh ones stay`() {
        val cache = temporary.newFolder("expired")
        val old = ViewerApk.createSession(cache)
        val fresh = ViewerApk.createSession(cache)
        val now = 2_000_000_000_000L
        old.setLastModified(now - 2 * 24 * 60 * 60 * 1000L)
        fresh.setLastModified(now - 60_000L)
        ViewerApk.cleanupExpired(cache, now = now)
        assertFalse(old.exists())
        assertTrue(fresh.exists())
    }

    private fun zip(name: String, entries: Map<String, ByteArray>): File {
        val file = File(temporary.root, name)
        ZipOutputStream(file.outputStream()).use { output ->
            for ((entryName, bytes) in entries) {
                output.putNextEntry(ZipEntry(entryName))
                output.write(bytes)
                output.closeEntry()
            }
        }
        return file
    }
}
