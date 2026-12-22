package com.royaraqamia.app;

import android.content.Context;
import android.os.Bundle;
import android.os.Process;
import androidx.annotation.Nullable;
import androidx.media3.session.MediaSession;
import androidx.media3.session.SessionCommand;
import androidx.media3.session.SessionCommands;

/**
 * The controller handshake shared by the recitation and chat-audio sessions.
 *
 * Both sessions advertise custom commands (`load`, `loadSurah`, `keep`, …) while
 * the transport stays the platform's own. A connection result must start from
 * the accepted defaults for this controller: calling the deprecated
 * {@code Callback.super.onConnect} returns the legacy "not implemented" result
 * whose session and player command sets are empty. Copying that result silently
 * removed play/pause/seek from every controller, so the services could start a
 * stream but the page could never pause it and the media notification could not
 * drive it. Build from {@link MediaSession.ConnectionResult.AcceptedResultBuilder}
 * instead and add custom commands only for this app's own controller.
 */
final class PlaybackConnections {
    private PlaybackConnections() {}

    static MediaSession.ConnectionResult accept(
        Context context,
        MediaSession session,
        MediaSession.ControllerInfo controller,
        String... customActions
    ) {
        MediaSession.ConnectionResult defaults =
            new MediaSession.ConnectionResult.AcceptedResultBuilder(session, controller).build();
        if (!isOwnController(context, controller)) {
            return defaults;
        }
        // Trust in the framework's legacy check can be false for a same-UID
        // controller on an OEM build even though the command surface here is
        // this app's own. Give it the full standard command set explicitly.
        SessionCommands.Builder commands =
            MediaSession.ConnectionResult.DEFAULT_SESSION_COMMANDS.buildUpon();
        if (customActions != null) {
            for (String action : customActions) {
                if (action != null && !action.isEmpty()) {
                    commands.add(new SessionCommand(action, Bundle.EMPTY));
                }
            }
        }
        return new MediaSession.ConnectionResult.AcceptedResultBuilder(session, controller)
            .setAvailableSessionCommands(commands.build())
            .setAvailablePlayerCommands(MediaSession.ConnectionResult.DEFAULT_PLAYER_COMMANDS)
            .build();
    }

    private static boolean isOwnController(
        Context context,
        @Nullable MediaSession.ControllerInfo controller
    ) {
        if (controller == null) return false;
        if (controller.getUid() == Process.myUid()) return true;
        return controller.isPackageNameVerified()
            && context.getPackageName().equals(controller.getPackageName());
    }
}
