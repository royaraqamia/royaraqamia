package com.royaraqamia.app.update

import android.app.ActivityManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.royaraqamia.app.R
import com.royaraqamia.app.shell.DeepLink
import com.royaraqamia.app.shell.ShellActivity

/**
 * Tells the app a verified bundle is waiting for the next launch.
 *
 * In the foreground the shell's ready card is the whole message (a broadcast
 * reaches the frame). With the app closed or in the background there is no card
 * to draw, so a notification says it is ready and its tap reopens the app on the
 * new bundle. No bundle version is shown in either place.
 */
object BundleUpdateNotifier {
    const val ACTION_STAGED = "com.royaraqamia.app.action.BUNDLE_STAGED"
    const val CHANNEL_ID = "shell_bundle_updates"
    const val NOTIFICATION_ID = 7311
    private const val TAG = "ShellBundleNotify"

    fun publishReady(context: Context) {
        val application = context.applicationContext
        if (foregrounded(application)) {
            application.sendBroadcast(
                Intent(ACTION_STAGED).setPackage(application.packageName)
            )
            return
        }
        postNotification(application)
    }

    /** The app is open, so the stale "ready" notification has no job left. */
    fun cancel(context: Context) {
        try {
            NotificationManagerCompat.from(context.applicationContext).cancel(NOTIFICATION_ID)
        } catch (_: Exception) {
            // Notifications unavailable: nothing to cancel.
        }
    }

    private fun postNotification(context: Context) {
        try {
            if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return
            ensureChannel(context)
            val open =
                Intent(context, ShellActivity::class.java)
                    .setAction(Intent.ACTION_VIEW)
                    .setData(Uri.parse("${DeepLink.WEB_ORIGIN}/"))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
            val pending =
                PendingIntent.getActivity(
                    context,
                    0,
                    open,
                    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
                )
            val builder =
                NotificationCompat.Builder(context, CHANNEL_ID)
                    .setSmallIcon(R.mipmap.ic_launcher)
                    .setColor(ContextCompat.getColor(context, R.color.roy_primary))
                    .setContentTitle(context.getString(R.string.shell_bundle_ready_title))
                    .setContentText(context.getString(R.string.shell_bundle_ready_notification))
                    .setContentIntent(pending)
                    .setAutoCancel(true)
            NotificationManagerCompat.from(context).notify(NOTIFICATION_ID, builder.build())
        } catch (error: Exception) {
            // A notification is a convenience; the pending bundle still applies
            // on the next launch, so a refused post is not a failed update.
            Log.w(TAG, "could not post the bundle-ready notification: $error")
        }
    }

    private fun foregrounded(context: Context): Boolean {
        val info = ActivityManager.RunningAppProcessInfo()
        ActivityManager.getMyMemoryState(info)
        return info.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
    }

    private fun ensureChannel(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return
        val channel =
            NotificationChannel(
                CHANNEL_ID,
                context.getString(R.string.shell_bundle_channel_name),
                NotificationManager.IMPORTANCE_DEFAULT,
            )
        channel.description = context.getString(R.string.shell_bundle_channel_description)
        manager.createNotificationChannel(channel)
    }
}
