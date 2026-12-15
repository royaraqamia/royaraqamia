package com.royaraqamia.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/**
 * The bundle channel's decisions and archive verification (ADR-0282, #2511):
 * the next-launch swap and revert rule, manifest floors, and refusing a corrupt
 * or wrongly hashed archive without touching the active bundle.
 */
public class ShellBundleStoreTest {

    private File filesDir;

    @Before
    public void setUp() throws IOException {
        filesDir = Files.createTempDirectory("shell-bundle-test").toFile();
    }

    @After
    public void tearDown() {
        ShellBundleStore.deleteRecursively(filesDir);
    }

    @Test
    public void anUnconfirmedBundleRevertsToThePreviousOne() {
        ShellBundleStore.State next =
            ShellBundleStore.advance(
                new ShellBundleStore.State("new", "old", null, true),
                version -> "new".equals(version) || "old".equals(version));

        assertEquals("old", next.active);
        assertNull(next.previous);
        assertFalse(next.unconfirmed);
    }

    @Test
    public void anUnconfirmedBundleWithNoPreviousFallsBackToTheApk() {
        ShellBundleStore.State next =
            ShellBundleStore.advance(
                new ShellBundleStore.State("bad", null, null, true), version -> true);

        assertNull(next.active);
        assertNull(next.previous);
        assertFalse(next.unconfirmed);
    }

    @Test
    public void aPendingBundleIsPromotedAndMarkedUnconfirmedUntilItBoots() {
        ShellBundleStore.State next =
            ShellBundleStore.advance(
                new ShellBundleStore.State("old", null, "new", false),
                version -> "old".equals(version) || "new".equals(version));

        assertEquals("new", next.active);
        assertEquals("old", next.previous);
        assertNull(next.pending);
        assertTrue(next.unconfirmed);
    }

    @Test
    public void aStaleOrInvalidPendingBundleIsDroppedWhileTheActiveOneKeepsRunning() {
        ShellBundleStore.State next =
            ShellBundleStore.advance(
                new ShellBundleStore.State("old", null, "bad", false),
                version -> "old".equals(version));

        assertEquals("old", next.active);
        assertNull(next.pending);
        assertFalse(next.unconfirmed);
    }

    @Test
    public void anUnconfirmedBundleConfirmsOnceTheDocumentPaints() {
        ShellBundleStore.State confirmed =
            ShellBundleStore.advance(
                new ShellBundleStore.State("old", null, null, false),
                version -> "old".equals(version));

        assertEquals("old", confirmed.active);
        assertFalse(confirmed.unconfirmed);
    }

    @Test
    public void aBundleFromAnotherShellIsStaleAfterTheApkUpgrade() {
        ShellBundleStore.State installed =
            new ShellBundleStore.State("old", null, "pending", false);
        assertTrue(ShellBundleStore.staleShell(21201, 21300, installed));
        assertFalse(ShellBundleStore.staleShell(21300, 21300, installed));
        assertTrue(ShellBundleStore.staleShell(null, 21300, installed));
        assertFalse(ShellBundleStore.staleShell(null, 21300, new ShellBundleStore.State(null, null, null, false)));
    }

    @Test
    public void theManifestMustFitTheInstalledShellAndDeclareItsFiles() throws Exception {
        String json =
            "{\"version\":\"1.149.4-abc1234\",\"minShellVersionCode\":21100,"
                + "\"files\":{\"index.html\":\""
                + "ab".repeat(32)
                + "\"}}";
        ShellBundleStore.Manifest manifest = ShellBundleStore.parseManifest(json);

        assertTrue(ShellBundleStore.verifyManifest(manifest, 21100));
        assertFalse(ShellBundleStore.verifyManifest(manifest, 21099));
        assertFalse(
            ShellBundleStore.verifyManifest(
                ShellBundleStore.parseManifest("{\"version\":\"../x\",\"minShellVersionCode\":1,"
                    + "\"files\":{\"index.html\":\"" + "ab".repeat(32) + "\"}}"),
                21100));
        assertFalse(ShellBundleStore.verifyManifest(manifest, 21100) && !manifest.files.containsKey("index.html"));
    }

    @Test
    public void unsafeArchivePathsAreRefused() {
        assertTrue(ShellBundleStore.isSafeRelativePath("news/index.html"));
        assertFalse(ShellBundleStore.isSafeRelativePath("../index.html"));
        assertFalse(ShellBundleStore.isSafeRelativePath("/index.html"));
        assertFalse(ShellBundleStore.isSafeRelativePath("a\\b"));
    }

    @Test
    public void extractsAndVerifiesABundleIntoItsVersionDirectory() throws Exception {
        Map<String, byte[]> files = new LinkedHashMap<>();
        files.put("index.html", "<!doctype html>door".getBytes(StandardCharsets.UTF_8));
        files.put("news/index.html", "<!doctype html>news".getBytes(StandardCharsets.UTF_8));
        Map<String, String> hashes = new LinkedHashMap<>();
        for (Map.Entry<String, byte[]> entry : files.entrySet()) {
            hashes.put(entry.getKey(), hash(entry.getValue()));
        }
        File zip = writeZip(files, manifestJson("1.149.4-abc1234", 21100, hashes));

        File dir = ShellBundleStore.extractVerified(zip, filesDir, 21100);

        assertEquals("bundle-1.149.4-abc1234", dir.getName());
        assertTrue(new File(dir, "index.html").isFile());
        assertTrue(new File(dir, "news/index.html").isFile());
        assertTrue(new File(dir, "bundle.json").isFile());
    }

    @Test
    public void refusesAnArchiveWhoseFileDoesNotMatchTheManifestHash() throws Exception {
        Map<String, byte[]> files = new LinkedHashMap<>();
        files.put("index.html", "one".getBytes(StandardCharsets.UTF_8));
        Map<String, String> hashes = new LinkedHashMap<>();
        hashes.put("index.html", hash("two".getBytes(StandardCharsets.UTF_8)));
        File zip = writeZip(files, manifestJson("1.149.4-abc1234", 21100, hashes));

        assertThrows(
            ShellDownload.VerificationFailed.class,
            () -> ShellBundleStore.extractVerified(zip, filesDir, 21100));
        assertFalse(new File(filesDir, "bundles/bundle-1.149.4-abc1234").exists());
    }

    @Test
    public void refusesABundleWhoseFloorIsAboveThisShell() throws Exception {
        Map<String, byte[]> files = new LinkedHashMap<>();
        files.put("index.html", "door".getBytes(StandardCharsets.UTF_8));
        Map<String, String> hashes = new LinkedHashMap<>();
        hashes.put("index.html", hash("door".getBytes(StandardCharsets.UTF_8)));
        File zip = writeZip(files, manifestJson("1.149.4-abc1234", 21101, hashes));

        assertThrows(
            ShellDownload.VerificationFailed.class,
            () -> ShellBundleStore.extractVerified(zip, filesDir, 21100));
    }

    @Test
    public void refusesAnArchiveWithAnUnlistedFile() throws Exception {
        Map<String, byte[]> files = new LinkedHashMap<>();
        files.put("index.html", "door".getBytes(StandardCharsets.UTF_8));
        files.put("extra.txt", "smuggled".getBytes(StandardCharsets.UTF_8));
        Map<String, String> hashes = new LinkedHashMap<>();
        hashes.put("index.html", hash("door".getBytes(StandardCharsets.UTF_8)));
        File zip = writeZip(files, manifestJson("1.149.4-abc1234", 21100, hashes));

        assertThrows(
            ShellDownload.VerificationFailed.class,
            () -> ShellBundleStore.extractVerified(zip, filesDir, 21100));
    }

    private static String manifestJson(String version, int floor, Map<String, String> hashes)
            throws IOException {
        StringBuilder files = new StringBuilder();
        for (Map.Entry<String, String> entry : hashes.entrySet()) {
            if (files.length() > 0) files.append(',');
            files.append('"').append(entry.getKey()).append("\":\"").append(entry.getValue()).append('"');
        }
        return "{\"version\":\"" + version + "\",\"minShellVersionCode\":" + floor
                + ",\"files\":{" + files + "}}";
    }

    private static File writeZip(Map<String, byte[]> files, String manifest) throws IOException {
        File zip = File.createTempFile("bundle-", ".zip", Files.createTempDirectory("bundle-zips").toFile());
        try (ZipOutputStream out = new ZipOutputStream(new FileOutputStream(zip))) {
            for (Map.Entry<String, byte[]> entry : files.entrySet()) {
                out.putNextEntry(new ZipEntry(entry.getKey()));
                out.write(entry.getValue());
                out.closeEntry();
            }
            out.putNextEntry(new ZipEntry("bundle.json"));
            out.write(manifest.getBytes(StandardCharsets.UTF_8));
            out.closeEntry();
        }
        return zip;
    }

    private static String hash(byte[] value) throws Exception {
        java.security.MessageDigest digest = java.security.MessageDigest.getInstance("SHA-256");
        byte[] bytes = digest.digest(value);
        StringBuilder out = new StringBuilder();
        for (byte b : bytes) out.append(String.format("%02x", b));
        return out.toString();
    }
}
