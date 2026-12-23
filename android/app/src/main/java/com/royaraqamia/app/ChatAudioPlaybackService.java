package com.royaraqamia.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import androidx.annotation.Nullable;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.Player;
import androidx.media3.datasource.DataSourceBitmapLoader;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.session.CacheBitmapLoader;
import androidx.media3.session.DefaultMediaNotificationProvider;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;
import androidx.media3.session.SessionCommand;
import androidx.media3.session.SessionResult;
import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;
import com.google.common.util.concurrent.SettableFuture;
import java.util.ArrayList;
import java.util.List;

/**
 * Chat audio played by Android rather than by a suspended WebView (issue #2231).
 *
 * The shape follows {@link QuranPlaybackService}: a foreground media session
 * owns the player and the platform's notification, media keys and lock-screen
 * controls, so turning the screen off or swiping the app away does not stop a
 * voice note. Unlike the recitation, there is no download: the queue holds only
 * short-lived signed HTTPS URLs, which ExoPlayer streams directly. No bytes
 * from a private chat are written under `filesDir` (ADR-0246).
 */
public class ChatAudioPlaybackService extends MediaSessionService {

    static final String ACTION_LOAD = "com.royaraqamia.app.CHAT_AUDIO_LOAD";
    static final String ACTION_REFRESH = "com.royaraqamia.app.CHAT_AUDIO_REFRESH";
    static final String ACTION_STOP = "com.royaraqamia.app.CHAT_AUDIO_STOP";

    private static final String SESSION_ID = "chat-audio-playback";
    private static final String CHANNEL_ID = "chat_audio_playback";
    private static final int NOTIFICATION_ID = 7411;
    private static final String[] CUSTOM_ACTIONS = {ACTION_LOAD, ACTION_REFRESH, ACTION_STOP};

    private ExoPlayer player;
    private MediaSession session;
    private Handler main;
    private ChatAudioQueue queue;

    @Override
    public void onCreate() {
        super.onCreate();
        main = new Handler(Looper.getMainLooper());

        AudioAttributes attributes = new AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_SPEECH)
            .build();
        player = new ExoPlayer.Builder(this)
            .setAudioAttributes(attributes, true)
            .setHandleAudioBecomingNoisy(true)
            .build();
        player.setWakeMode(C.WAKE_MODE_NETWORK);

        session =
            new MediaSession.Builder(this, player)
                .setId(SESSION_ID)
                .setCallback(sessionCallback)
                .setSessionActivity(openAppIntent())
                .setBitmapLoader(new CacheBitmapLoader(new DataSourceBitmapLoader(this)))
                .build();

        createChannel();
        setMediaNotificationProvider(
            new DefaultMediaNotificationProvider.Builder(this)
                .setChannelId(CHANNEL_ID)
                .setChannelName(R.string.chat_audio_channel_name)
                .setNotificationId(NOTIFICATION_ID)
                .build()
        );
    }

    @Override
    public MediaSession onGetSession(MediaSession.ControllerInfo controllerInfo) {
        return session;
    }

    /** A swipe away is a background request, not a stop (ADR-0086). */
    @Override
    public void onTaskRemoved(@Nullable Intent rootIntent) {
        if (player != null && player.isPlaying()) return;
        stopSelf();
    }

    @Override
    public void onDestroy() {
        main.removeCallbacksAndMessages(null);
        if (session != null) session.release();
        if (player != null) player.release();
        queue = null;
        super.onDestroy();
    }

    private final MediaSession.Callback sessionCallback = new MediaSession.Callback() {
        @Override
        public MediaSession.ConnectionResult onConnect(
            MediaSession session,
            MediaSession.ControllerInfo controller
        ) {
            return PlaybackConnections.accept(
                ChatAudioPlaybackService.this,
                session,
                controller,
                CUSTOM_ACTIONS
            );
        }

        @Override
        public ListenableFuture<SessionResult> onCustomCommand(
            MediaSession session,
            MediaSession.ControllerInfo controller,
            SessionCommand customCommand,
            Bundle args
        ) {
            String action = customCommand.customAction;
            if (ACTION_LOAD.equals(action)) return load(args);
            if (ACTION_REFRESH.equals(action)) return refresh(args);
            if (ACTION_STOP.equals(action)) {
                stopAndClear();
                return Futures.immediateFuture(new SessionResult(SessionResult.RESULT_SUCCESS));
            }
            return Futures.immediateFuture(
                new SessionResult(SessionResult.RESULT_ERROR_NOT_SUPPORTED)
            );
        }

        @Override
        public int onPlayerCommandRequest(
            MediaSession session,
            MediaSession.ControllerInfo controller,
            int command
        ) {
            if (command == Player.COMMAND_STOP) {
                stopAndClear();
                return SessionResult.RESULT_SUCCESS;
            }
            if (
                command == Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM &&
                player != null &&
                !player.hasNextMediaItem()
            ) {
                // The end of the queue is the end of this playback; the page
                // can load another clip when it comes back.
                player.stop();
                return SessionResult.RESULT_SUCCESS;
            }
            if (
                command == Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM &&
                player != null &&
                !player.hasPreviousMediaItem()
            ) {
                player.seekTo(0);
                return SessionResult.RESULT_SUCCESS;
            }
            return MediaSession.Callback.super.onPlayerCommandRequest(
                session,
                controller,
                command
            );
        }
    };

    private ListenableFuture<SessionResult> load(Bundle args) {
        ChatAudioQueue next = ChatAudioQueue.from(
            args.getStringArray("ids"),
            args.getStringArray("urls"),
            args.getStringArray("titles")
        );
        if (next.size() == 0) {
            return Futures.immediateFuture(
                new SessionResult(SessionResult.RESULT_ERROR_BAD_VALUE)
            );
        }
        SettableFuture<SessionResult> result = SettableFuture.create();
        main.post(() -> {
            try {
                if (player == null) {
                    result.set(new SessionResult(SessionResult.RESULT_ERROR_INVALID_STATE));
                    return;
                }
                queue = next;
                int index = Math.min(Math.max(args.getInt("index", 0), 0), next.size() - 1);
                long position = Math.max(args.getLong("positionMs", 0), 0);
                player.setMediaItems(buildItems(next), index, position);
                player.prepare();
                // Loading is not playing: the viewer opens a clip paused, exactly as
                // the browser's `<audio controls>` does. The page's play press —
                // or the notification's — starts it.
                result.set(new SessionResult(SessionResult.RESULT_SUCCESS));
            } catch (Exception failure) {
                result.set(new SessionResult(SessionResult.RESULT_ERROR_IO));
            }
        });
        return result;
    }

    /**
     * A signed URL lives a minute. When the page wakes it sends a fresh one for
     * the clip already playing; the queue is rebuilt at the same position so a
     * later seek from the notification does not ask storage with an expired
     * token. Nothing is saved to disk to make this possible.
     */
    private ListenableFuture<SessionResult> refresh(Bundle args) {
        if (queue == null) {
            return Futures.immediateFuture(
                new SessionResult(SessionResult.RESULT_ERROR_INVALID_STATE)
            );
        }
        String id = args.getString("id", "");
        String url = args.getString("url", "");
        main.post(() -> {
            ChatAudioQueue next = queue.withUrl(id, url);
            int index = player.getCurrentMediaItemIndex();
            ChatAudioQueue.Track current = next.at(index);
            if (current == null || !current.id.equals(id)) return;
            boolean wasPlaying = player.isPlaying();
            long position = Math.max(player.getCurrentPosition(), 0);
            queue = next;
            player.setMediaItems(buildItems(next), index, position);
            player.prepare();
            if (wasPlaying) player.play();
        });
        return Futures.immediateFuture(new SessionResult(SessionResult.RESULT_SUCCESS));
    }

    private List<MediaItem> buildItems(ChatAudioQueue source) {
        List<MediaItem> items = new ArrayList<>(source.size());
        for (int index = 0; index < source.size(); index++) {
            ChatAudioQueue.Track track = source.at(index);
            MediaMetadata metadata = new MediaMetadata.Builder()
                .setTitle(track.title)
                .build();
            items.add(
                new MediaItem.Builder()
                    .setMediaId(track.id)
                    .setUri(Uri.parse(track.url))
                    .setMediaMetadata(metadata)
                    .build()
            );
        }
        return items;
    }

    private void stopAndClear() {
        if (player != null) {
            player.stop();
            player.clearMediaItems();
        }
        queue = null;
        stopSelf();
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (manager == null) return;
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            getString(R.string.chat_audio_channel_name),
            NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription(getString(R.string.chat_audio_channel_description));
        channel.setShowBadge(false);
        manager.createNotificationChannel(channel);
    }

    private PendingIntent openAppIntent() {
        Intent intent = new Intent(this, com.royaraqamia.app.shell.ShellActivity.class)
            .setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(
            this,
            0,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }
}
