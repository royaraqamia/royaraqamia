package com.royaraqamia.app;

import android.content.ComponentName;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import androidx.core.content.ContextCompat;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionCommand;
import androidx.media3.session.SessionResult;
import androidx.media3.session.SessionToken;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.common.util.concurrent.ListenableFuture;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The page's handle on chat audio playing in the background (issue #2231).
 *
 * Every call goes through a media3 {@link MediaController}, the same shape as
 * {@link QuranPlayerPlugin}: the controller is built and used on the main
 * looper, because Capacitor invokes plugin methods on its bridge looper and a
 * controller remembered on that looper throws on every later call (ADR-0086).
 *
 * The page sends signed HTTPS URLs; this plugin never accepts a `blob:` or
 * `file:` URL and never writes a clip to device storage. State flows back as a
 * `state` event with the same fields the web player draws, so the inline voice
 * note and the viewer's speed controls show what the notification is doing.
 */
@CapacitorPlugin(name = "ChatAudioPlayer")
public class ChatAudioPlayerPlugin extends Plugin {

    private static final String EVENT_STATE = "state";

    private Handler main;
    private MediaController controller;
    private ListenableFuture<MediaController> controllerFuture;
    private boolean ticking;

    private final Player.Listener playerListener = new Player.Listener() {
        @Override
        public void onEvents(Player player, Player.Events events) {
            emitState();
        }
    };

    private final Runnable ticker = new Runnable() {
        @Override
        public void run() {
            try {
                if (controller != null && controller.isConnected() && controller.isPlaying()) {
                    emitState();
                }
            } catch (Exception ignored) {
                // A released controller is the next tick's problem; the page
                // still has `state()` as a resync.
            }
            if (ticking) main.postDelayed(this, 1000);
        }
    };

    @Override
    public void load() {
        main = new Handler(Looper.getMainLooper());
    }

    /** Starts or replaces the queue; each entry is `{ id, url, title }`. */
    @PluginMethod
    public void load(PluginCall call) {
        PlaybackNotifications.ensure(getActivity());
        JSONArray tracks = call.getArray("tracks");
        List<String> ids = new ArrayList<>();
        List<String> urls = new ArrayList<>();
        List<String> titles = new ArrayList<>();
        if (tracks != null) {
            for (int index = 0; index < tracks.length(); index++) {
                JSONObject track = tracks.optJSONObject(index);
                if (track == null) continue;
                String id = track.optString("id", "");
                ids.add(id.isEmpty() ? Integer.toString(index) : id);
                urls.add(track.optString("url", ""));
                titles.add(track.optString("title", ""));
            }
        }
        int index = Math.max(call.getInt("index", 0), 0);
        long positionMs = Math.max(call.getLong("positionMs", 0L), 0L);

        withController(call, (player, caller) -> {
            Bundle args = new Bundle();
            args.putStringArray("ids", ids.toArray(new String[0]));
            args.putStringArray("urls", urls.toArray(new String[0]));
            args.putStringArray("titles", titles.toArray(new String[0]));
            args.putInt("index", index);
            args.putLong("positionMs", positionMs);
            ListenableFuture<SessionResult> result = player.sendCustomCommand(
                command(ChatAudioPlaybackService.ACTION_LOAD),
                args
            );
            result.addListener(
                () -> {
                    try {
                        if (result.get().resultCode == SessionResult.RESULT_SUCCESS) caller.resolve();
                        else caller.reject("the audio could not be loaded");
                    } catch (Exception failure) {
                        caller.reject("the audio could not be loaded");
                    }
                },
                ContextCompat.getMainExecutor(getContext())
            );
        });
    }

    /** A fresh signed URL for the clip already loaded. */
    @PluginMethod
    public void refresh(PluginCall call) {
        String id = call.getString("id", "");
        String url = call.getString("url", "");
        withController(call, (player, caller) -> {
            Bundle args = new Bundle();
            args.putString("id", id);
            args.putString("url", url);
            ListenableFuture<SessionResult> result = player.sendCustomCommand(
                command(ChatAudioPlaybackService.ACTION_REFRESH),
                args
            );
            result.addListener(
                () -> {
                    try {
                        result.get();
                        caller.resolve();
                    } catch (Exception failure) {
                        caller.reject("the audio URL could not be refreshed");
                    }
                },
                ContextCompat.getMainExecutor(getContext())
            );
        });
    }

    @PluginMethod
    public void play(PluginCall call) {
        PlaybackNotifications.ensure(getActivity());
        withController(call, (player, caller) -> {
            player.play();
            caller.resolve();
        });
    }

    @PluginMethod
    public void pause(PluginCall call) {
        withController(call, (player, caller) -> {
            player.pause();
            caller.resolve();
        });
    }

    @PluginMethod
    public void seekTo(PluginCall call) {
        double seconds = doubleValue(call.getDouble("seconds"), 0);
        withController(call, (player, caller) -> {
            player.seekTo((long) (Math.max(seconds, 0) * 1000));
            caller.resolve();
        });
    }

    @PluginMethod
    public void setSpeed(PluginCall call) {
        double speed = doubleValue(call.getDouble("speed"), 1);
        withController(call, (player, caller) -> {
            player.setPlaybackSpeed((float) (speed > 0 ? speed : 1));
            caller.resolve();
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        withController(call, (player, caller) -> {
            ListenableFuture<SessionResult> result = player.sendCustomCommand(
                command(ChatAudioPlaybackService.ACTION_STOP),
                Bundle.EMPTY
            );
            result.addListener(
                () -> {
                    try {
                        result.get();
                    } catch (Exception ignored) {
                        // The service is gone either way; the page asked to stop.
                    }
                    releaseController();
                    caller.resolve();
                },
                ContextCompat.getMainExecutor(getContext())
            );
        });
    }

    @PluginMethod
    public void state(PluginCall call) {
        // Capacitor calls plugin methods on the bridge looper; a media3
        // controller may only be touched on the looper that built it.
        main.post(() -> {
            if (controller == null || !controller.isConnected()) {
                if (controller != null) releaseController();
                call.resolve(idleState());
                // A service still playing after the activity was recreated has
                // no controller yet; connecting turns the idle record into the
                // live state on the next event.
                ensureController();
                return;
            }
            call.resolve(buildState(controller));
        });
    }

    @Override
    protected void handleOnDestroy() {
        ticking = false;
        if (main != null) main.removeCallbacks(ticker);
        if (controllerFuture != null && !controllerFuture.isDone()) controllerFuture.cancel(true);
        releaseController();
        super.handleOnDestroy();
    }

    /** Releases the controller on the controller's own thread only. */
    private void releaseController() {
        if (controller != null) {
            controller.removeListener(playerListener);
            controller.release();
            controller = null;
        }
        controllerFuture = null;
    }

    /** Runs one controller action on the controller's thread. */
    private void withController(PluginCall call, WithController action) {
        main.post(() -> runWithController(call, action));
    }

    private void runWithController(PluginCall call, WithController action) {
        if (controller != null && controller.isConnected()) {
            action.run(controller, call);
            return;
        }
        if (controller != null) releaseController();

        ListenableFuture<MediaController> future = ensureController();
        future.addListener(
            () -> {
                try {
                    MediaController player = future.get();
                    action.run(player, call);
                } catch (Exception failure) {
                    call.reject("the chat audio player is not available");
                }
            },
            ContextCompat.getMainExecutor(getContext())
        );
    }

    /** Builds the controller on the main looper; call only from there. */
    private ListenableFuture<MediaController> ensureController() {
        if (controllerFuture != null) return controllerFuture;

        SessionToken token = new SessionToken(
            getContext(),
            new ComponentName(getContext(), ChatAudioPlaybackService.class)
        );
        ListenableFuture<MediaController> future = new MediaController.Builder(
            getContext(),
            token
        ).buildAsync();
        controllerFuture = future;
        future.addListener(
            () -> {
                try {
                    MediaController connected = future.get();
                    if (controllerFuture != future) {
                        connected.release();
                        return;
                    }
                    connected.addListener(playerListener);
                    controller = connected;
                    startTicker();
                    emitState();
                } catch (Exception ignored) {
                    // A half-connected controller is dropped, not left for
                    // `isConnected()` to vouch for (ADR-0086 amendment).
                    if (controllerFuture == future) releaseController();
                }
            },
            ContextCompat.getMainExecutor(getContext())
        );
        return future;
    }

    private void startTicker() {
        if (ticking || main == null) return;
        ticking = true;
        main.postDelayed(ticker, 1000);
    }

    private void emitState() {
        if (controller == null) return;
        notifyListeners(EVENT_STATE, buildState(controller));
    }

    private JSObject idleState() {
        JSObject state = new JSObject();
        state.put("status", "idle");
        state.put("id", JSONObject.NULL);
        state.put("title", JSONObject.NULL);
        state.put("position", 0);
        state.put("duration", 0);
        state.put("speed", 1);
        state.put("loaded", false);
        return state;
    }

    private JSObject buildState(MediaController player) {
        MediaItem item = player.getCurrentMediaItem();
        if (item == null) return idleState();

        JSObject state = new JSObject();
        state.put("status", statusOf(player));
        state.put("id", item.mediaId);
        CharSequence title = item.mediaMetadata.title;
        state.put("title", title == null ? JSONObject.NULL : title.toString());
        state.put("position", Math.max(player.getCurrentPosition(), 0) / 1000.0);
        long duration = player.getDuration();
        state.put("duration", duration > 0 ? duration / 1000.0 : 0);
        state.put("speed", player.getPlaybackParameters().speed);
        state.put("loaded", true);
        return state;
    }

    private static String statusOf(MediaController player) {
        PlaybackException error = player.getPlayerError();
        if (error != null) return "error";
        if (player.isPlaying()) return "playing";
        if (player.getPlaybackState() == Player.STATE_BUFFERING) return "loading";
        if (player.getPlaybackState() == Player.STATE_ENDED) return "idle";
        return "paused";
    }

    private static SessionCommand command(String action) {
        return new SessionCommand(action, Bundle.EMPTY);
    }

    private static double doubleValue(Double value, double fallback) {
        return value == null || !Double.isFinite(value) ? fallback : value;
    }

    private interface WithController {
        void run(MediaController player, PluginCall call);
    }
}
