package com.royaraqamia.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * The app bundle channel's native half (ADR-0282, #2511).
 *
 * A published bundle is a zip of `capacitor-web/**` plus `bundle.json`. It is
 * downloaded through {@link ShellDownload} (same size/hash verification as the
 * APK), extracted into a staging directory, verified file by file against its
 * manifest, and only then marked pending. The next launch promotes it to active
 * and keeps the previous bundle; the document's own first painted frame confirms
 * it. A bundle that never reaches that mark is deleted and the previous bundle
 * (or the APK's assets) runs again — never the live origin.
 */
public final class ShellBundleStore {

    private static final String TAG = "ShellBundle";
    static final String PREFS = "roy_shell_bundle";
    static final String KEY_ACTIVE = "active";
    static final String KEY_PREVIOUS = "previous";
    static final String KEY_PENDING = "pending";
    static final String KEY_UNCONFIRMED = "unconfirmed";
    static final String KEY_SHELL = "shell";
    static final String DIR = "bundles";
    public static final String MANIFEST = "bundle.json";

    private static final String VERSION_PATTERN = "[A-Za-z0-9][A-Za-z0-9._-]{0,63}";
    private static final long MAX_UNCOMPRESSED_BYTES = 256L * 1024L * 1024L;
    private static final int MAX_ENTRIES = 5000;
    private static final int BUFFER_BYTES = 64 * 1024;

    private ShellBundleStore() {}

    /** The resolved bundle state for one process. `dir == null` means APK assets. */
    public static final class Installed {
        public final File dir;
        public final String version;
        public final String source;
        public final String pending;

        Installed(File dir, String version, String source, String pending) {
            this.dir = dir;
            this.version = version;
            this.source = source;
            this.pending = pending;
        }
    }

    /** The manifest inside a bundle archive. */
    static final class Manifest {
        final String version;
        final int minShellVersionCode;
        final Map<String, String> files;

        Manifest(String version, int minShellVersionCode, Map<String, String> files) {
            this.version = version;
            this.minShellVersionCode = minShellVersionCode;
            this.files = files;
        }
    }

    /** Pure boot state, kept apart so the revert rule is testable without Android. */
    static final class State {
        String active;
        String previous;
        String pending;
        boolean unconfirmed;

        State(String active, String previous, String pending, boolean unconfirmed) {
            this.active = active;
            this.previous = previous;
            this.pending = pending;
            this.unconfirmed = unconfirmed;
        }

        State copy() {
            return new State(active, previous, pending, unconfirmed);
        }
    }

    interface Validator {
        boolean isValid(String version);
    }

    /**
     * One launch's transition:
     * 1. an active bundle that did not confirm boot is replaced by the previous
     *    one (or the APK's assets when there is none);
     * 2. a valid pending bundle is promoted and marked unconfirmed;
     * 3. an invalid pending or active version is dropped.
     */
    static State advance(State input, Validator validator) {
        State state = input.copy();
        if (state.unconfirmed && state.active != null) {
            state.active = state.previous;
            state.previous = null;
            state.unconfirmed = false;
            if (!validator.isValid(state.active)) state.active = null;
        }
        if (state.active != null && !validator.isValid(state.active)) {
            state.active = null;
            state.unconfirmed = false;
        }
        if (state.pending != null) {
            if (validator.isValid(state.pending)) {
                if (state.pending.equals(state.active)) {
                    state.pending = null;
                } else {
                    state.previous = state.active;
                    state.active = state.pending;
                    state.pending = null;
                    state.unconfirmed = true;
                }
            } else {
                state.pending = null;
            }
        }
        return state;
    }

    /**
     * A bundle belongs to the APK that staged it. An APK upgrade already carries
     * a newer built-in bundle in its assets, so keeping an older downloaded bundle
     * would hide it until a newer bundle happens to download; a legacy prefs
     * record with no shell marker is treated as belonging to an older shell.
     */
    static boolean staleShell(Integer recordedShell, int shellVersionCode, State stored) {
        if (recordedShell == null) {
            return stored != null
                    && (stored.active != null || stored.previous != null || stored.pending != null);
        }
        return recordedShell != shellVersionCode;
    }

    private static State readState(SharedPreferences prefs) {
        return new State(
                prefs.getString(KEY_ACTIVE, null),
                prefs.getString(KEY_PREVIOUS, null),
                prefs.getString(KEY_PENDING, null),
                prefs.getBoolean(KEY_UNCONFIRMED, false));
    }

    static String safeDirName(String version) {
        if (version == null || !version.matches(VERSION_PATTERN)) return null;
        return "bundle-" + version;
    }

    static boolean isSafeRelativePath(String value) {
        if (value == null || value.isEmpty()) return false;
        if (value.startsWith("/") || value.indexOf('\\') >= 0 || value.indexOf('\0') >= 0) {
            return false;
        }
        String[] parts = value.split("/", -1);
        for (String part : parts) {
            if (part.isEmpty() || ".".equals(part) || "..".equals(part)) return false;
        }
        return true;
    }

    static Manifest parseManifest(String json) throws JSONException {
        JSONObject root = new JSONObject(json.replace("\uFEFF", ""));
        String version = root.optString("version", "");
        int minShell = root.optInt("minShellVersionCode", 0);
        JSONObject rawFiles = root.optJSONObject("files");
        Map<String, String> files = new HashMap<>();
        if (rawFiles != null) {
            Iterator<String> keys = rawFiles.keys();
            while (keys.hasNext()) {
                String key = keys.next();
                Object value = rawFiles.opt(key);
                if (value instanceof String) files.put(key, (String) value);
            }
        }
        return new Manifest(version, minShell, files);
    }

    static boolean verifyManifest(Manifest manifest, int shellVersionCode) {
        if (manifest == null) return false;
        if (safeDirName(manifest.version) == null) return false;
        if (manifest.minShellVersionCode <= 0 || manifest.minShellVersionCode > shellVersionCode) {
            return false;
        }
        if (manifest.files.isEmpty() || !manifest.files.containsKey("index.html")) return false;
        for (Map.Entry<String, String> entry : manifest.files.entrySet()) {
            if (!isSafeRelativePath(entry.getKey())) return false;
            if (!ShellUpdate.isUsableSha256(entry.getValue())) return false;
        }
        return true;
    }

    static Manifest readManifest(File dir) {
        if (dir == null) return null;
        File manifestFile = new File(dir, MANIFEST);
        if (!manifestFile.isFile()) return null;
        try {
            String json = new String(readAll(manifestFile), StandardCharsets.UTF_8);
            return parseManifest(json);
        } catch (Exception error) {
            return null;
        }
    }

    private static byte[] readAll(File file) throws IOException {
        try (InputStream in = new BufferedInputStream(new FileInputStream(file))) {
            ByteArrayOutputStreamBytes out = new ByteArrayOutputStreamBytes();
            byte[] buffer = new byte[BUFFER_BYTES];
            int read;
            while ((read = in.read(buffer)) != -1) out.write(buffer, read);
            return out.toByteArray();
        }
    }

    /** A tiny bounded byte sink so this class needs no Android or Kotlin helpers. */
    private static final class ByteArrayOutputStreamBytes {
        private final java.io.ByteArrayOutputStream stream = new java.io.ByteArrayOutputStream();

        void write(byte[] buffer, int length) throws IOException {
            if (stream.size() + length > 16 * 1024 * 1024) {
                throw new IOException("manifest is too large");
            }
            stream.write(buffer, 0, length);
        }

        byte[] toByteArray() {
            return stream.toByteArray();
        }
    }

    static String sha256Hex(File file) throws IOException {
        try (InputStream in = new BufferedInputStream(new FileInputStream(file))) {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[BUFFER_BYTES];
            int read;
            while ((read = in.read(buffer)) != -1) digest.update(buffer, 0, read);
            byte[] hashed = digest.digest();
            StringBuilder hex = new StringBuilder(hashed.length * 2);
            for (byte value : hashed) {
                hex.append(String.format(Locale.ROOT, "%02x", value));
            }
            return hex.toString();
        } catch (NoSuchAlgorithmException error) {
            throw new IOException("SHA-256 is not available", error);
        }
    }

    static File versionDir(File filesDir, String version) {
        String name = safeDirName(version);
        if (name == null) return null;
        return new File(new File(filesDir, DIR), name);
    }

    private static boolean validInstalled(File filesDir, String version, int shellVersionCode) {
        if (version == null) return false;
        File dir = versionDir(filesDir, version);
        if (dir == null || !dir.isDirectory()) return false;
        Manifest manifest = readManifest(dir);
        if (manifest == null) return false;
        if (!manifest.version.equals(version)) return false;
        if (!verifyManifest(manifest, shellVersionCode)) return false;
        return new File(dir, "index.html").isFile();
    }

    private static List<String> relativeFiles(File root, File dir) throws IOException {
        List<String> files = new ArrayList<>();
        File[] children = dir.listFiles();
        if (children == null) return files;
        String rootPath = root.getCanonicalPath();
        for (File child : children) {
            if (child.isDirectory()) {
                files.addAll(relativeFiles(root, child));
            } else if (child.isFile()) {
                String path = child.getCanonicalPath();
                String prefix = rootPath.endsWith(File.separator) ? rootPath : rootPath + File.separator;
                if (!path.startsWith(prefix)) {
                    throw new IOException("file escaped the staging directory: " + path);
                }
                files.add(path.substring(prefix.length()).replace(File.separatorChar, '/'));
            }
        }
        return files;
    }

    /**
     * Extracts a downloaded zip into a temp directory, verifies its manifest and
     * every file's hash, then swaps it into `bundles/bundle-<version>`.
     */
    static File extractVerified(File archive, File filesDir, int shellVersionCode)
            throws IOException {
        return extractVerified(archive, filesDir, shellVersionCode, null);
    }

    static File extractVerified(
            File archive, File filesDir, int shellVersionCode, String expectedVersion)
            throws IOException {
        File bundlesRoot = new File(filesDir, DIR);
        if (!bundlesRoot.isDirectory() && !bundlesRoot.mkdirs()) {
            throw new IOException("could not create " + bundlesRoot);
        }
        File staging = new File(bundlesRoot, ".staging-" + System.nanoTime());
        if (!staging.mkdirs()) throw new IOException("could not create " + staging);

        Manifest manifest;
        File installedDir = null;
        try {
            int entries = 0;
            long total = 0;
            try (ZipInputStream zip = new ZipInputStream(
                    new BufferedInputStream(new FileInputStream(archive)))) {
                ZipEntry entry;
                byte[] buffer = new byte[BUFFER_BYTES];
                while ((entry = zip.getNextEntry()) != null) {
                    if (++entries > MAX_ENTRIES) {
                        throw new ShellDownload.VerificationFailed("bundle has too many entries");
                    }
                    String name = entry.getName();
                    if (entry.isDirectory()) continue;
                    if (!isSafeRelativePath(name)) {
                        throw new ShellDownload.VerificationFailed(
                                "bundle contains an unsafe path: " + name);
                    }
                    File target = new File(staging, name.replace('/', File.separatorChar));
                    String canonicalRoot = staging.getCanonicalPath();
                    String canonicalTarget = target.getCanonicalPath();
                    String prefix = canonicalRoot.endsWith(File.separator)
                            ? canonicalRoot
                            : canonicalRoot + File.separator;
                    if (!canonicalTarget.startsWith(prefix)) {
                        throw new ShellDownload.VerificationFailed(
                                "bundle entry escapes staging: " + name);
                    }
                    File parent = target.getParentFile();
                    if (parent != null && !parent.isDirectory() && !parent.mkdirs()) {
                        throw new IOException("could not create " + parent);
                    }
                    try (BufferedOutputStream out = new BufferedOutputStream(new FileOutputStream(target))) {
                        int read;
                        while ((read = zip.read(buffer)) != -1) {
                            total += read;
                            if (total > MAX_UNCOMPRESSED_BYTES) {
                                throw new ShellDownload.VerificationFailed(
                                        "bundle expands beyond the allowed size");
                            }
                            out.write(buffer, 0, read);
                        }
                    }
                }
            }

            File manifestFile = new File(staging, MANIFEST);
            if (!manifestFile.isFile()) {
                throw new ShellDownload.VerificationFailed("bundle has no " + MANIFEST);
            }
            try {
                manifest = parseManifest(new String(readAll(manifestFile), StandardCharsets.UTF_8));
            } catch (JSONException error) {
                throw new ShellDownload.VerificationFailed("bundle manifest is not valid JSON");
            }
            if (!verifyManifest(manifest, shellVersionCode)) {
                throw new ShellDownload.VerificationFailed(
                        "bundle manifest does not fit this shell or is malformed");
            }
            if (expectedVersion != null && !expectedVersion.equals(manifest.version)) {
                throw new ShellDownload.VerificationFailed(
                        "archive names bundle " + manifest.version + ", manifest says "
                                + expectedVersion);
            }

            List<String> actualFiles = relativeFiles(staging, staging);
            Map<String, String> expected = new HashMap<>(manifest.files);
            expected.put(MANIFEST, "");
            if (actualFiles.size() != expected.size()) {
                throw new ShellDownload.VerificationFailed(
                        "bundle file count does not match its manifest");
            }
            for (String relative : actualFiles) {
                if (!expected.containsKey(relative)) {
                    throw new ShellDownload.VerificationFailed(
                            "bundle carries an unlisted file: " + relative);
                }
                if (MANIFEST.equals(relative)) continue;
                String wanted = manifest.files.get(relative);
                String actual = sha256Hex(new File(staging, relative.replace('/', File.separatorChar)));
                if (!actual.equalsIgnoreCase(wanted)) {
                    throw new ShellDownload.VerificationFailed(
                            relative + " does not match its published hash");
                }
            }

            installedDir = versionDir(filesDir, manifest.version);
            if (installedDir == null) {
                throw new ShellDownload.VerificationFailed("bundle has no usable version");
            }
            if (installedDir.exists()) deleteRecursively(installedDir);
            if (!staging.renameTo(installedDir)) {
                throw new IOException("could not move the verified bundle into " + installedDir);
            }
            return installedDir;
        } finally {
            if (staging.exists()) deleteRecursively(staging);
        }
    }

    /**
     * Downloads, verifies and stages a bundle for the next launch. The current
     * bundle keeps running until then; a failure leaves it untouched.
     */
    public static synchronized String stage(
            Context context,
            ShellUpdate.Bundle bundle,
            int shellVersionCode,
            ShellDownload.Progress progress)
            throws IOException {
        if (safeDirName(bundle.version) == null) {
            throw new ShellDownload.VerificationFailed(
                    "the published bundle has no usable version: " + bundle.version);
        }
        if (bundle.minShellVersionCode <= 0 || shellVersionCode < bundle.minShellVersionCode) {
            throw new ShellDownload.VerificationFailed(
                    "this shell (" + shellVersionCode + ") is below the bundle floor "
                            + bundle.minShellVersionCode);
        }
        SharedPreferences prefs = prefs(context);
        File filesDir = context.getFilesDir();
        State stored = readState(prefs);
        Integer recordedShell = prefs.contains(KEY_SHELL) ? prefs.getInt(KEY_SHELL, 0) : null;
        if (staleShell(recordedShell, shellVersionCode, stored)) {
            deleteRecursively(new File(filesDir, DIR));
            prefs.edit()
                    .remove(KEY_ACTIVE)
                    .remove(KEY_PREVIOUS)
                    .remove(KEY_PENDING)
                    .remove(KEY_UNCONFIRMED)
                    .apply();
        }
        if (bundle.version.equals(prefs.getString(KEY_PENDING, null))) {
            return bundle.version;
        }
        File bundlesRoot = new File(filesDir, DIR);
        File downloads = new File(bundlesRoot, "downloads");
        if (!downloads.isDirectory() && !downloads.mkdirs()) {
            throw new IOException("could not create " + downloads);
        }
        File archive = new File(downloads, "app-bundle-" + bundle.version + ".zip");
        File[] oldDownloads = downloads.listFiles();
        if (oldDownloads != null) {
            for (File old : oldDownloads) {
                if (!old.equals(archive)) deleteRecursively(old);
            }
        }
        File verifiedArchive = ShellDownload.fetch(
                bundle.bundleUrl, archive, bundle.sizeBytes, bundle.sha256, progress);
        try {
            extractVerified(verifiedArchive, filesDir, shellVersionCode, bundle.version);
        } finally {
            deleteRecursively(verifiedArchive);
        }

        String oldPending = prefs.getString(KEY_PENDING, null);
        if (oldPending != null && !oldPending.equals(bundle.version)) {
            deleteRecursively(versionDir(filesDir, oldPending));
        }
        prefs.edit()
                .putString(KEY_PENDING, bundle.version)
                .putInt(KEY_SHELL, shellVersionCode)
                .apply();
        return bundle.version;
    }

    /** Reads prefs, advances the boot state and returns which directory to host. */
    public static Installed boot(Context context, int shellVersionCode) {
        SharedPreferences prefs = prefs(context);
        File filesDir = context.getFilesDir();
        State stored = readState(prefs);
        Integer recordedShell = prefs.contains(KEY_SHELL) ? prefs.getInt(KEY_SHELL, 0) : null;
        boolean staleShell = staleShell(recordedShell, shellVersionCode, stored);

        State before = staleShell ? new State(null, null, null, false) : stored;
        State after = advance(before, version -> validInstalled(filesDir, version, shellVersionCode));

        if (staleShell) {
            // The APK now owns the built-in bundle; drop every bundle the previous
            // shell installed, staged, or downloaded.
            deleteRecursively(new File(filesDir, DIR));
        } else {
            // Delete the directories the transition abandoned: the failed bundle, an
            // invalid pending archive, and a previous bundle that was replaced.
            if (before.unconfirmed && before.active != null && !same(before.active, after.active)) {
                Log.w(TAG, "bundle " + before.active + " did not confirm its boot; reverting");
                deleteRecursively(versionDir(filesDir, before.active));
            } else if (before.active != null
                    && !same(before.active, after.active)
                    && !same(before.active, after.previous)) {
                deleteRecursively(versionDir(filesDir, before.active));
            }
            if (before.pending != null
                    && after.pending == null
                    && !same(before.pending, after.active)) {
                deleteRecursively(versionDir(filesDir, before.pending));
            }
            if (before.previous != null
                    && !same(before.previous, after.previous)
                    && !same(before.previous, after.active)
                    && !same(before.previous, after.pending)) {
                deleteRecursively(versionDir(filesDir, before.previous));
            }
        }
        SharedPreferences.Editor editor = prefs.edit();
        if (staleShell) {
            editor.remove(KEY_ACTIVE)
                    .remove(KEY_PREVIOUS)
                    .remove(KEY_PENDING)
                    .remove(KEY_UNCONFIRMED);
        } else if (!same(before.active, after.active)
                || !same(before.previous, after.previous)
                || !same(before.pending, after.pending)
                || before.unconfirmed != after.unconfirmed) {
            editor.putString(KEY_ACTIVE, after.active)
                    .putString(KEY_PREVIOUS, after.previous)
                    .putString(KEY_PENDING, after.pending)
                    .putBoolean(KEY_UNCONFIRMED, after.unconfirmed);
        }
        if (!prefs.contains(KEY_SHELL) || prefs.getInt(KEY_SHELL, 0) != shellVersionCode) {
            editor.putInt(KEY_SHELL, shellVersionCode);
        }
        editor.apply();

        if (after.active != null && validInstalled(filesDir, after.active, shellVersionCode)) {
            return new Installed(
                    versionDir(filesDir, after.active), after.active, "installed", after.pending);
        }
        return new Installed(null, null, "apk", after.pending);
    }

    /** Called when the running document reports its boot mark. */
    public static void confirmBoot(Context context) {
        SharedPreferences prefs = prefs(context);
        if (prefs.getString(KEY_ACTIVE, null) != null
                && prefs.getBoolean(KEY_UNCONFIRMED, false)) {
            prefs.edit().putBoolean(KEY_UNCONFIRMED, false).apply();
        }
    }

    /** The bundle currently running, without changing any state. */
    public static Installed current(Context context, int shellVersionCode) {
        SharedPreferences prefs = prefs(context);
        State stored = readState(prefs);
        Integer recordedShell = prefs.contains(KEY_SHELL) ? prefs.getInt(KEY_SHELL, 0) : null;
        if (staleShell(recordedShell, shellVersionCode, stored)) {
            return new Installed(null, null, "apk", null);
        }
        File filesDir = context.getFilesDir();
        if (stored.active != null && validInstalled(filesDir, stored.active, shellVersionCode)) {
            return new Installed(
                    versionDir(filesDir, stored.active), stored.active, "installed", stored.pending);
        }
        return new Installed(null, null, "apk", stored.pending);
    }

    /** The directory of the active installed bundle, or null for the APK's own assets. */
    public static File activeDir(Context context, int shellVersionCode) {
        return current(context, shellVersionCode).dir;
    }

    /** The staged bundle waiting for the next launch, or null when none is staged. */
    public static String pendingVersion(Context context) {
        String pending = prefs(context).getString(KEY_PENDING, null);
        return pending != null && safeDirName(pending) != null ? pending : null;
    }

    /** The version the device already has, including a staged bundle, for offer decisions. */
    public static String installedForOffer(Context context, int shellVersionCode) {
        SharedPreferences prefs = prefs(context);
        State stored = readState(prefs);
        Integer recordedShell = prefs.contains(KEY_SHELL) ? prefs.getInt(KEY_SHELL, 0) : null;
        if (staleShell(recordedShell, shellVersionCode, stored)) {
            return builtInVersion(context);
        }
        if (stored.pending != null && safeDirName(stored.pending) != null) return stored.pending;
        Installed running = current(context, shellVersionCode);
        if (running.version != null) return running.version;
        return builtInVersion(context);
    }

    /** The version of the bundle copied into the APK's assets, or null when unreadable. */
    public static String builtInVersion(Context context) {
        try (InputStream stream = context.getAssets().open("public/" + MANIFEST)) {
            JSONObject root = new JSONObject(new String(readAll(stream), StandardCharsets.UTF_8));
            String version = root.optString("version", "");
            return version.isEmpty() ? null : version;
        } catch (Exception error) {
            return null;
        }
    }

    private static byte[] readAll(InputStream stream) throws IOException {
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        byte[] buffer = new byte[BUFFER_BYTES];
        int read;
        while ((read = stream.read(buffer)) != -1) {
            if (out.size() + read > 16 * 1024 * 1024) {
                throw new IOException("file is too large");
            }
            out.write(buffer, 0, read);
        }
        return out.toByteArray();
    }

    /** The JSON `RoyShellPerf.runningBundle()` hands the diagnostics screen. */
    public static String diagnosticsJson(Context context, int shellVersionCode) {
        Installed running = current(context, shellVersionCode);
        String version = running.version != null ? running.version : builtInVersion(context);
        try {
            JSONObject out = new JSONObject();
            out.put("version", version == null ? JSONObject.NULL : version);
            out.put("source", running.source);
            out.put("pending", running.pending == null ? JSONObject.NULL : running.pending);
            return out.toString();
        } catch (JSONException error) {
            return "{}";
        }
    }

    static void deleteRecursively(File file) {
        if (file == null || !file.exists()) return;
        File[] children = file.listFiles();
        if (children != null) {
            for (File child : children) deleteRecursively(child);
        }
        // Best effort: a file that cannot be removed is retried on the next boot.
        file.delete();
    }

    private static boolean same(String left, String right) {
        return left == null ? right == null : left.equals(right);
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}
