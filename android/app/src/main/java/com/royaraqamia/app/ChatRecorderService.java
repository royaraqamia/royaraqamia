package com.royaraqamia.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import java.util.Locale;

/**
 * The foreground microphone service behind a chat voice note.
 *
 * The recorder itself is {@link ChatRecorder}; this service exists for the two
 * things only a foreground service can do: keep the process (and its capture
 * thread) alive while the screen is off or the app is in the background, and
 * show the ongoing notification Android requires for a live microphone.
 *
 * The notification's words come from the page — title, stop and cancel — so no
 * user-facing Arabic is typed into Java. It also carries the timer the page
 * cannot draw while the WebView is frozen, and its actions stop or discard the
 * clip without needing JavaScript.
 */
public class ChatRecorderService extends Service {

    static final String ACTION_START = "com.royaraqamia.app.CHAT_RECORD_START";
    static final String ACTION_PAUSE = "com.royaraqamia.app.CHAT_RECORD_PAUSE";
    static final String ACTION_RESUME = "com.royaraqamia.app.CHAT_RECORD_RESUME";
    static final String ACTION_STOP = "com.royaraqamia.app.CHAT_RECORD_STOP";
    static final String ACTION_CANCEL = "com.royaraqamia.app.CHAT_RECORD_CANCEL";

    static final String EXTRA_TITLE = "title";
    static final String EXTRA_STOP = "stop";
    static final String EXTRA_CANCEL = "cancel";
    static final String EXTRA_CAP_MS = "capMs";

    private static final String CHANNEL_ID = "chat_recording";
    private static final int NOTIFICATION_ID = 7312;

    private String title = "";
    private String stopLabel = "";
    private String cancelLabel = "";
    private final Handler main = new Handler(Looper.getMainLooper());

    private final Runnable ticker = new Runnable() {
        @Override
        public void run() {
            if (!ChatRecorder.isActive()) {
                stopSelf();
                return;
            }
            notifyState();
            main.postDelayed(this, 1000);
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        main.postDelayed(ticker, 1000);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) return START_NOT_STICKY;

        String action = intent.getAction();
        if (ACTION_START.equals(action)) {
            title = value(intent.getStringExtra(EXTRA_TITLE));
            stopLabel = value(intent.getStringExtra(EXTRA_STOP));
            cancelLabel = value(intent.getStringExtra(EXTRA_CANCEL));
            createChannel(title);
            startForegroundCompat(build());
            return START_NOT_STICKY;
        }
        if (ACTION_PAUSE.equals(action)) {
            ChatRecorder.pause();
            notifyState();
            return START_NOT_STICKY;
        }
        if (ACTION_RESUME.equals(action)) {
            ChatRecorder.resume();
            notifyState();
            return START_NOT_STICKY;
        }
        if (ACTION_STOP.equals(action)) {
            ChatRecorder.stop();
            stopForegroundCompat();
            stopSelf();
            return START_NOT_STICKY;
        }
        if (ACTION_CANCEL.equals(action)) {
            ChatRecorder.cancel();
            stopForegroundCompat();
            stopSelf();
            return START_NOT_STICKY;
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        main.removeCallbacks(ticker);
        if (ChatRecorder.isActive()) {
            // The page may still be frozen; keep the bytes and let its next
            // `stop()` collect them instead of losing the note with the service.
            ChatRecorder.stop();
        }
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void startForegroundCompat(Notification notification) {
        // The microphone type exists from Android 11 (API 30); before that the
        // manifest's type is not part of the `startForeground` call.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            ServiceCompat.startForeground(
                this,
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
            );
        } else {
            ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, 0);
        }
    }

    private void stopForegroundCompat() {
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
    }

    private void notifyState() {
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager != null) manager.notify(NOTIFICATION_ID, build());
    }

    private Notification build() {
        ChatRecorder.Snapshot state = ChatRecorder.snapshot();
        Intent open = new Intent(this, com.royaraqamia.app.shell.ShellActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent openApp = PendingIntent.getActivity(
            this,
            0,
            open,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle(title)
            .setContentText(clock(state.elapsedMs))
            .setContentIntent(openApp)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE);

        if (stopLabel.length() > 0) {
            builder.addAction(0, stopLabel, serviceIntent(ACTION_STOP, 1));
        }
        if (cancelLabel.length() > 0) {
            builder.addAction(0, cancelLabel, serviceIntent(ACTION_CANCEL, 2));
        }
        return builder.build();
    }

    private PendingIntent serviceIntent(String action, int requestCode) {
        Intent intent = new Intent(this, ChatRecorderService.class).setAction(action);
        return PendingIntent.getService(
            this,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private void createChannel(String name) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null) return;
        NotificationChannel existing = manager.getNotificationChannel(CHANNEL_ID);
        if (existing != null) return;
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            name.length() > 0 ? name : CHANNEL_ID,
            NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription("");
        channel.setShowBadge(false);
        channel.enableVibration(false);
        manager.createNotificationChannel(channel);
    }

    private static String clock(long elapsedMs) {
        long seconds = Math.max(0, elapsedMs / 1000);
        return String.format(Locale.US, "%d:%02d", seconds / 60, seconds % 60);
    }

    private static String value(String value) {
        return value == null ? "" : value;
    }
}
