import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8');
/** Comments explain the legacy call; only code may not invoke it. */
const withoutComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

const HELPER = read(
  'android',
  'app',
  'src',
  'main',
  'java',
  'com',
  'royaraqamia',
  'app',
  'PlaybackConnections.java'
);
const NOTIFICATIONS = read(
  'android',
  'app',
  'src',
  'main',
  'java',
  'com',
  'royaraqamia',
  'app',
  'PlaybackNotifications.java'
);

describe('the shared playback connection result', () => {
  it('derives controller capabilities from the platform accepted defaults', () => {
    expect(HELPER).toContain(
      'new MediaSession.ConnectionResult.AcceptedResultBuilder(session, controller).build()'
    );
    expect(HELPER).toContain('.setAvailableSessionCommands(commands.build())');
    expect(HELPER).toContain(
      '.setAvailablePlayerCommands(MediaSession.ConnectionResult.DEFAULT_PLAYER_COMMANDS)'
    );
    expect(withoutComments(HELPER)).not.toContain('super.onConnect');
    expect(HELPER).not.toContain('Player.Commands.EMPTY');
  });

  it('keeps custom commands for this app while limiting foreign controllers', () => {
    expect(HELPER).toContain('isOwnController(context, controller)');
    expect(HELPER).toContain('controller.getUid() == Process.myUid()');
    expect(HELPER).toContain('controller.isPackageNameVerified()');
  });
});

describe('playback notification permission', () => {
  it('requests POST_NOTIFICATIONS on Android 13+ before media starts', () => {
    expect(NOTIFICATIONS).toContain('Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU');
    expect(NOTIFICATIONS).toContain('Manifest.permission.POST_NOTIFICATIONS');
    expect(NOTIFICATIONS).toContain('ActivityCompat.requestPermissions(');
  });
});
