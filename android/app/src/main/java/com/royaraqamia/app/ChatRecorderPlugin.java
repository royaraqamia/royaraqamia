package com.royaraqamia.app;

import android.Manifest;
import android.content.Intent;
import android.util.Base64;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;

/**
 * The page's handle on the shell's background-recording microphone.
 *
 * The web recorder is a `MediaRecorder` in the WebView, and a paused WebView
 * stops delivering its events; a phone in a pocket is exactly that. This bridge
 * hands the capture to {@link ChatRecorder} and {@link ChatRecorderService}, so
 * the microphone keeps reading while the screen is off, and returns the finished
 * WAV as base64 for the ordinary upload path. The notification's words are the
 * page's: nothing user-facing is typed here.
 */
@CapacitorPlugin(
    name = "ChatRecorder",
    permissions = {
        @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO }),
    }
)
public class ChatRecorderPlugin extends Plugin {

    private static final long DEFAULT_CAP_MS = 60_000L;

    @PluginMethod
    public void start(PluginCall call) {
        // The native path never goes through `getUserMedia`, so the app asks for
        // the microphone itself the first time — the same dialog the WebView
        // would have opened.
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "microphoneCallback");
            return;
        }
        begin(call);
    }

    @PermissionCallback
    private void microphoneCallback(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            begin(call);
        } else {
            call.reject("microphone permission is not granted");
        }
    }

    private void begin(PluginCall call) {
        long capMs = call.getLong("maxDurationMs", DEFAULT_CAP_MS);
        if (!ChatRecorder.start(getContext(), capMs)) {
            call.reject("the microphone could not be opened");
            return;
        }

        Intent intent = new Intent(getContext(), ChatRecorderService.class)
            .setAction(ChatRecorderService.ACTION_START)
            .putExtra(ChatRecorderService.EXTRA_TITLE, value(call.getString("title", "")))
            .putExtra(ChatRecorderService.EXTRA_STOP, value(call.getString("stop", "")))
            .putExtra(ChatRecorderService.EXTRA_CANCEL, value(call.getString("cancel", "")))
            .putExtra(ChatRecorderService.EXTRA_CAP_MS, capMs);
        ContextCompat.startForegroundService(getContext(), intent);
        call.resolve();
    }

    @PluginMethod
    public void pause(PluginCall call) {
        ChatRecorder.pause();
        send(ChatRecorderService.ACTION_PAUSE);
        call.resolve();
    }

    @PluginMethod
    public void resume(PluginCall call) {
        ChatRecorder.resume();
        send(ChatRecorderService.ACTION_RESUME);
        call.resolve();
    }

    /**
     * Stops and hands the WAV to the page. The service may have stopped the
     * capture itself (the cap, or the notification's action), in which case the
     * kept file is returned here.
     */
    @PluginMethod
    public void stop(PluginCall call) {
        getBridge().execute(() -> {
            ChatRecorder.Result result = ChatRecorder.stop();
            getContext().stopService(new Intent(getContext(), ChatRecorderService.class));
            if (result == null || result.file == null) {
                ChatRecorder.discardReady();
                call.resolve();
                return;
            }
            try {
                byte[] bytes = read(result.file);
                JSObject payload = new JSObject();
                payload.put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP));
                payload.put("durationMs", result.durationMs);
                payload.put("mimeType", "audio/wav");
                payload.put("fileName", "voice-note-" + new java.text.SimpleDateFormat("yyyy-MM-dd-HHmmss", java.util.Locale.US).format(new java.util.Date()) + ".wav");
                call.resolve(payload);
            } catch (Exception failure) {
                call.reject("the recording could not be read");
            } finally {
                ChatRecorder.discardReady();
            }
        });
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        ChatRecorder.cancel();
        getContext().stopService(new Intent(getContext(), ChatRecorderService.class));
        call.resolve();
    }

    @PluginMethod
    public void state(PluginCall call) {
        ChatRecorder.Snapshot snapshot = ChatRecorder.snapshot();
        JSObject payload = new JSObject();
        payload.put("status", snapshot.status);
        payload.put("elapsedMs", snapshot.elapsedMs);
        payload.put("level", snapshot.level);
        call.resolve(payload);
    }

    private void send(String action) {
        try {
            getContext().startService(
                new Intent(getContext(), ChatRecorderService.class).setAction(action)
            );
        } catch (Exception ignored) {
            // The service is gone; `state()` is the page's resync.
        }
    }

    private static byte[] read(File file) throws Exception {
        try (FileInputStream input = new FileInputStream(file)) {
            ByteArrayOutputStream output = new ByteArrayOutputStream((int) file.length());
            byte[] buffer = new byte[16 * 1024];
            int read;
            while ((read = input.read(buffer)) > 0) output.write(buffer, 0, read);
            return output.toByteArray();
        }
    }

    private static String value(String value) {
        return value == null ? "" : value;
    }
}
