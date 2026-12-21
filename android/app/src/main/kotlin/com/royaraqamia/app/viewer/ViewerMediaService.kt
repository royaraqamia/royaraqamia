package com.royaraqamia.app.viewer

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.DefaultMediaNotificationProvider
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import com.royaraqamia.app.R

/**
 * The device viewer's own media session (ADR-0297 Phase 2). It owns an
 * ExoPlayer so local audio and video keep playing with the screen off or the
 * task removed, and the platform draws the notification from the session.
 * Existing Quran and chat-audio services keep their ids and channels.
 */
class ViewerMediaService : MediaSessionService() {
    private var player: ExoPlayer? = null
    private var session: MediaSession? = null

    override fun onCreate() {
        super.onCreate()

        val attributes =
            AudioAttributes.Builder()
                .setUsage(C.USAGE_MEDIA)
                .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
                .build()
        val exoPlayer =
            ExoPlayer.Builder(this)
                .setAudioAttributes(attributes, true)
                .setHandleAudioBecomingNoisy(true)
                .build()
        exoPlayer.setWakeMode(C.WAKE_MODE_LOCAL)
        player = exoPlayer

        val mediaSession =
            MediaSession.Builder(this, exoPlayer)
                .setId(SESSION_ID)
                .setSessionActivity(openAppIntent())
                .build()
        session = mediaSession

        createChannel()
        setMediaNotificationProvider(
            DefaultMediaNotificationProvider.Builder(this)
                .setChannelId(CHANNEL_ID)
                .setChannelName(R.string.viewer_media_channel_name)
                .setNotificationId(NOTIFICATION_ID)
                .build()
        )
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? =
        session

    /** A swipe away is a background request while playing; idle stops the service. */
    override fun onTaskRemoved(rootIntent: Intent?) {
        val current = player
        if (current != null && current.isPlaying) return
        stopSelf()
    }

    override fun onDestroy() {
        session?.release()
        session = null
        player?.release()
        player = null
        super.onDestroy()
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = getSystemService(NotificationManager::class.java) ?: return
        val channel =
            NotificationChannel(
                CHANNEL_ID,
                getString(R.string.viewer_media_channel_name),
                NotificationManager.IMPORTANCE_LOW,
            )
        channel.description = getString(R.string.viewer_media_channel_description)
        channel.setShowBadge(false)
        manager.createNotificationChannel(channel)
    }

    private fun openAppIntent(): PendingIntent {
        val launch =
            packageManager.getLaunchIntentForPackage(packageName)?.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
                ?: Intent().setPackage(packageName)
        return PendingIntent.getActivity(
            this,
            0,
            launch,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    companion object {
        const val SESSION_ID = "viewer-media-playback"
        const val CHANNEL_ID = "viewer_media_playback"
        const val NOTIFICATION_ID = 7611
    }
}
