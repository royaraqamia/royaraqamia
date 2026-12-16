import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Media3 refuses two live MediaSession instances with the same id in one process.
 * Both playback services defaulted the builder id to the empty string, so the chat
 * audio service created on document mount made the recitation service throw in
 * onCreate. Each service names its own session explicitly.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (name) =>
  readFileSync(
    join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'royaraqamia', 'app', name),
    'utf8'
  );

function sessionId(source, name) {
  const builder = source.slice(source.indexOf('new MediaSession.Builder('));
  expect(builder, `${name} has no MediaSession.Builder`).not.toBe('');
  const match = builder.match(/\.setId\(([^)]+)\)/);
  expect(match, `${name} does not set a MediaSession id`).not.toBeNull();
  const literal = source.match(new RegExp(`String ${match[1]}\\s*=\\s*"([^"]+)"`));
  return literal ? literal[1] : match[1].replace(/^"|"$/g, '');
}

describe('the playback services name their media sessions', () => {
  it('gives the recitation and chat audio sessions distinct non-empty ids', () => {
    const quran = sessionId(read('QuranPlaybackService.java'), 'QuranPlaybackService');
    const chat = sessionId(read('ChatAudioPlaybackService.java'), 'ChatAudioPlaybackService');
    expect(quran.length).toBeGreaterThan(0);
    expect(chat.length).toBeGreaterThan(0);
    expect(quran).not.toBe(chat);
  });
});
