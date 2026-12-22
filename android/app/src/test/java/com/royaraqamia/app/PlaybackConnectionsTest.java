package com.royaraqamia.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.app.Application;
import android.content.Context;
import android.os.Bundle;
import android.os.Process;
import androidx.media3.common.Player;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.session.MediaSession;
import androidx.media3.session.SessionCommand;
import androidx.test.core.app.ApplicationProvider;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34, application = Application.class)
public class PlaybackConnectionsTest {
    private static final String ACTION_LOAD = "com.royaraqamia.app.TEST_LOAD";

    @Test
    public void ownControllerReceivesPlayerCommandsAndCustomCommands() {
        Context context = ApplicationProvider.getApplicationContext();
        ExoPlayer player = new ExoPlayer.Builder(context).build();
        MediaSession session = new MediaSession.Builder(context, player)
            .setId("playback-connections-own")
            .build();
        try {
            MediaSession.ControllerInfo own = MediaSession.ControllerInfo.createTestOnlyControllerInfo(
                context.getPackageName(),
                Process.myPid(),
                Process.myUid(),
                1,
                1,
                false,
                Bundle.EMPTY,
                true
            );
            MediaSession.ConnectionResult result =
                PlaybackConnections.accept(context, session, own, ACTION_LOAD);

            assertTrue(result.isAccepted);
            assertTrue(result.availablePlayerCommands.contains(Player.COMMAND_PLAY_PAUSE));
            assertTrue(
                result.availablePlayerCommands.contains(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM)
            );
            assertTrue(
                result.availableSessionCommands.contains(new SessionCommand(ACTION_LOAD, Bundle.EMPTY))
            );
        } finally {
            session.release();
            player.release();
        }
    }

    @Test
    public void foreignControllerDoesNotReceiveCustomCommands() {
        Context context = ApplicationProvider.getApplicationContext();
        ExoPlayer player = new ExoPlayer.Builder(context).build();
        MediaSession session = new MediaSession.Builder(context, player)
            .setId("playback-connections-foreign")
            .build();
        try {
            MediaSession.ControllerInfo foreign = MediaSession.ControllerInfo.createTestOnlyControllerInfo(
                "com.other.app",
                Process.myPid(),
                Process.myUid() + 1,
                1,
                1,
                false,
                Bundle.EMPTY,
                true
            );
            MediaSession.ConnectionResult result =
                PlaybackConnections.accept(context, session, foreign, ACTION_LOAD);

            assertTrue(result.isAccepted);
            assertFalse(result.availablePlayerCommands.contains(Player.COMMAND_PLAY_PAUSE));
            assertFalse(
                result.availableSessionCommands.contains(new SessionCommand(ACTION_LOAD, Bundle.EMPTY))
            );
        } finally {
            session.release();
            player.release();
        }
    }
}
