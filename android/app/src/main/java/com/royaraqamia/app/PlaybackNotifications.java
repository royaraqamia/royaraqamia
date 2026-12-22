package com.royaraqamia.app;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

/**
 * Asks for Android 13's runtime notification permission when playback begins.
 *
 * The media3 foreground notification is what keeps a recitation or voice note
 * in the system's media controls and alive after the task is swiped away. On
 * API 33+ posting it needs POST_NOTIFICATIONS; without the request the playback
 * itself still starts, but the notification never appears and OEM task killers
 * have nothing marking the service as foreground.
 */
final class PlaybackNotifications {
    private static final int REQUEST_CODE = 0x524f; // "RO"
    private static boolean asked;

    private PlaybackNotifications() {}

    static void ensure(Activity activity) {
        if (activity == null || asked) return;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return;
        asked = true;
        activity.runOnUiThread(() -> {
            if (activity.isFinishing() || activity.isDestroyed()) return;
            if (ContextCompat.checkSelfPermission(activity, Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED) {
                return;
            }
            ActivityCompat.requestPermissions(
                activity,
                new String[] { Manifest.permission.POST_NOTIFICATIONS },
                REQUEST_CODE
            );
        });
    }
}
