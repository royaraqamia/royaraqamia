package com.royaraqamia.app;

import android.content.Context;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;

/**
 * The microphone capture the shell's console recorder owns.
 *
 * It is a plain in-process object, not a media session: the foreground service
 * only keeps the process (and the notification) alive, while this class reads
 * `AudioRecord` on its own thread and writes a 16 kHz mono WAV — the same file
 * the page's `MediaRecorder` path produces, so the gateway and the thread see
 * one shape whichever client recorded it.
 *
 * Pause is a flag, not a file: the microphone stays open (the OS indicator does
 * too, like every recorder that can resume), and the samples are discarded so
 * the clip and its clock both exclude the pause. The clock is wall time, which
 * is what lets the caller ask `snapshot()` after the WebView was frozen.
 */
final class ChatRecorder {

    static final int SAMPLE_RATE = 16_000;
    private static final int CHANNEL = AudioFormat.CHANNEL_IN_MONO;
    private static final int ENCODING = AudioFormat.ENCODING_PCM_16BIT;
    private static final int HEADER_BYTES = 44;
    private static final String FILE_NAME = "chat-recording.wav";
    private static final long DEFAULT_CAP_MS = 60_000;

    static final class Snapshot {
        final String status;
        final long elapsedMs;
        final float level;

        Snapshot(String status, long elapsedMs, float level) {
            this.status = status;
            this.elapsedMs = elapsedMs;
            this.level = level;
        }
    }

    static final class Result {
        final File file;
        final long durationMs;

        Result(File file, long durationMs) {
            this.file = file;
            this.durationMs = durationMs;
        }
    }

    private static final Object LOCK = new Object();

    private static AudioRecord record;
    private static Thread thread;
    private static File file;
    private static RandomAccessFile output;
    private static volatile boolean running;
    private static volatile boolean paused;
    private static volatile boolean ready;
    private static volatile boolean failed;
    private static volatile long elapsedMs;
    private static volatile long startedAt;
    private static volatile long pausedAt;
    private static volatile long pausedTotal;
    private static volatile long maxDurationMs = DEFAULT_CAP_MS;
    private static volatile float level;

    private ChatRecorder() {}

    /** Opens the microphone and starts writing; false when the device refused. */
    static boolean start(Context context, long capMs) {
        synchronized (LOCK) {
            if (running) return true;
            discard();
            maxDurationMs = capMs > 0 ? capMs : DEFAULT_CAP_MS;
            failed = false;
            paused = false;
            ready = false;
            pausedTotal = 0;
            pausedAt = 0;
            elapsedMs = 0;
            level = 0;
            file = new File(context.getCacheDir(), FILE_NAME);

            int minBytes = AudioRecord.getMinBufferSize(SAMPLE_RATE, CHANNEL, ENCODING);
            int bufferBytes = Math.max(minBytes, SAMPLE_RATE / 5 * 2);

            try {
                record = new AudioRecord(
                    MediaRecorder.AudioSource.MIC,
                    SAMPLE_RATE,
                    CHANNEL,
                    ENCODING,
                    bufferBytes * 2
                );
                if (record.getState() != AudioRecord.STATE_INITIALIZED) {
                    failed = true;
                    cleanup();
                    return false;
                }
                output = new RandomAccessFile(file, "rw");
                output.setLength(0);
                writeHeader(output, 0);
                record.startRecording();
                running = true;
                startedAt = System.currentTimeMillis();
                final int readBytes = Math.max(bufferBytes, 4096);
                thread = new Thread(() -> loop(readBytes), "chat-recorder");
                thread.start();
                return true;
            } catch (Exception failure) {
                failed = true;
                cleanup();
                return false;
            }
        }
    }

    private static void loop(int bufferBytes) {
        int shorts = Math.max(bufferBytes / 2, 2048);
        short[] samples = new short[shorts];
        while (running) {
            int read;
            try {
                read = record.read(samples, 0, samples.length);
            } catch (Exception failure) {
                failed = true;
                running = false;
                break;
            }
            if (read < 0) {
                failed = true;
                running = false;
                break;
            }
            if (read == 0) continue;

            if (paused) {
                level = 0;
                continue;
            }

            try {
                byte[] bytes = new byte[read * 2];
                double sum = 0;
                for (int index = 0; index < read; index += 1) {
                    short sample = samples[index];
                    bytes[index * 2] = (byte) (sample & 0xff);
                    bytes[index * 2 + 1] = (byte) ((sample >> 8) & 0xff);
                    double value = sample / 32768.0;
                    sum += value * value;
                }
                output.write(bytes);
                level = (float) Math.min(1, Math.sqrt(sum / read));
            } catch (Exception failure) {
                failed = true;
                running = false;
                break;
            }

            long now = System.currentTimeMillis();
            elapsedMs = now - startedAt - pausedTotal;
            if (elapsedMs >= maxDurationMs) {
                stop(true);
                return;
            }
        }
    }

    static void pause() {
        synchronized (LOCK) {
            if (!running || paused) return;
            paused = true;
            pausedAt = System.currentTimeMillis();
            elapsedMs = pausedAt - startedAt - pausedTotal;
            level = 0;
        }
    }

    static void resume() {
        synchronized (LOCK) {
            if (!running || !paused) return;
            pausedTotal += System.currentTimeMillis() - pausedAt;
            pausedAt = 0;
            paused = false;
        }
    }

    /** Stops and keeps the WAV; the caller reads it and then discards it. */
    static Result stop() {
        return stop(true);
    }

    static void cancel() {
        stop(false);
    }

    private static Result stop(boolean keep) {
        synchronized (LOCK) {
            running = false;
            paused = false;

            if (record != null) {
                try {
                    record.stop();
                } catch (Exception ignored) {
                    // Already stopped; the read loop is ending.
                }
            }
            if (thread != null && thread != Thread.currentThread()) {
                try {
                    thread.join(1500);
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                }
            }
            thread = null;
            closeRecorder();

            long bytes = 0;
            if (output != null) {
                try {
                    bytes = Math.max(0, output.length() - HEADER_BYTES);
                    patchHeader(output);
                    output.close();
                } catch (Exception ignored) {
                    // A header we could not patch still leaves the clip playable
                    // enough for the browser's decoder in most cases.
                }
                output = null;
            }

            long durationMs = (bytes / 2L) * 1000L / SAMPLE_RATE;
            if (durationMs <= 0) durationMs = elapsedMs;
            elapsedMs = durationMs;

            if (!keep) {
                discard();
                return null;
            }
            ready = file != null && file.length() > HEADER_BYTES;
            return ready ? new Result(file, durationMs) : null;
        }
    }

    static Snapshot snapshot() {
        String status = running ? (paused ? "paused" : "recording") : (ready ? "ready" : "idle");
        return new Snapshot(status, Math.max(0, elapsedMs), level);
    }

    static boolean isActive() {
        return running || ready;
    }

    /** A clip the service stopped (the cap, or the notification) that the page has not read. */
    static boolean hasReadyFile() {
        return ready && file != null && file.exists();
    }

    static Result readyResult() {
        synchronized (LOCK) {
            if (!ready || file == null) return null;
            long bytes = Math.max(0, file.length() - HEADER_BYTES);
            long durationMs = (bytes / 2L) * 1000L / SAMPLE_RATE;
            return new Result(file, durationMs);
        }
    }

    /** Deletes the kept WAV after the page has copied its bytes. */
    static void discardReady() {
        synchronized (LOCK) {
            if (running) return;
            discard();
        }
    }

    private static void discard() {
        ready = false;
        elapsedMs = 0;
        level = 0;
        if (file != null) {
            //noinspection ResultOfMethodCallIgnored
            file.delete();
        }
    }

    private static void cleanup() {
        running = false;
        closeRecorder();
        if (output != null) {
            try {
                output.close();
            } catch (IOException ignored) {
                // The handle is being dropped either way.
            }
            output = null;
        }
    }

    private static void closeRecorder() {
        if (record != null) {
            try {
                record.release();
            } catch (Exception ignored) {
                // Released by the platform on stop in some ROMs.
            }
            record = null;
        }
    }

    private static void writeHeader(RandomAccessFile out, long dataBytes) throws IOException {
        out.seek(0);
        out.writeBytes("RIFF");
        writeInt(out, 36 + dataBytes);
        out.writeBytes("WAVE");
        out.writeBytes("fmt ");
        writeInt(out, 16);
        writeShort(out, 1);
        writeShort(out, 1);
        writeInt(out, SAMPLE_RATE);
        writeInt(out, SAMPLE_RATE * 2);
        writeShort(out, 2);
        writeShort(out, 16);
        out.writeBytes("data");
        writeInt(out, dataBytes);
    }

    private static void patchHeader(RandomAccessFile out) throws IOException {
        long dataBytes = Math.max(0, out.length() - HEADER_BYTES);
        out.seek(4);
        writeInt(out, 36 + dataBytes);
        out.seek(40);
        writeInt(out, dataBytes);
        out.seek(out.length());
    }

    private static void writeInt(RandomAccessFile out, long value) throws IOException {
        out.write((int) (value & 0xff));
        out.write((int) ((value >> 8) & 0xff));
        out.write((int) ((value >> 16) & 0xff));
        out.write((int) ((value >> 24) & 0xff));
    }

    private static void writeShort(RandomAccessFile out, int value) throws IOException {
        out.write(value & 0xff);
        out.write((value >> 8) & 0xff);
    }
}
