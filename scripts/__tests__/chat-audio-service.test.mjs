import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Chat audio's two load-bearing rules (issue #2231), checked as source text.
 *
 * A media3 controller must be built and used on the looper that built it, and
 * a private chat clip must never be written to the device. The controller's
 * thread has no host-side double, like the recitation's (#626); the no-cache
 * rule is easiest to hold at the source of the service that could break it.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8');

const PLUGIN = read(
  'android',
  'app',
  'src',
  'main',
  'java',
  'com',
  'royaraqamia',
  'app',
  'ChatAudioPlayerPlugin.java'
);
const SERVICE = read(
  'android',
  'app',
  'src',
  'main',
  'java',
  'com',
  'royaraqamia',
  'app',
  'ChatAudioPlaybackService.java'
);
const MANIFEST = read('android', 'app', 'src', 'main', 'AndroidManifest.xml');

function bodyOf(text, signature) {
  const declaration = text.indexOf(signature);
  expect(declaration, `no \`${signature}\``).toBeGreaterThan(-1);
  const open = text.indexOf('{', declaration);
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    if (text[index] === '{') depth += 1;
    else if (text[index] === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(open, index + 1);
    }
  }
  throw new Error(`${signature} does not close`);
}

function postedRanges(body) {
  const ranges = [];
  const marker = 'main.post(';
  let from = 0;
  for (;;) {
    const at = body.indexOf(marker, from);
    if (at < 0) return ranges;
    let depth = 0;
    let index = at + marker.length - 1;
    for (; index < body.length; index += 1) {
      if (body[index] === '(') depth += 1;
      else if (body[index] === ')') {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    ranges.push([at, index]);
    from = index + 1;
  }
}

const isPosted = (ranges, at) => ranges.some(([start, end]) => at > start && at < end);

function pluginMethods(text) {
  const methods = [];
  const pattern = /@PluginMethod\s+public void (\w+)\([^)]*\)\s*\{/g;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const open = text.indexOf('{', match.index + match[0].length - 1);
    let depth = 0;
    let index = open;
    for (; index < text.length; index += 1) {
      if (text[index] === '{') depth += 1;
      else if (text[index] === '}') {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    methods.push({ name: match[1], body: text.slice(open, index + 1) });
  }
  return methods;
}

const withoutComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

describe('the chat audio controller’s thread', () => {
  it('connects controllers with the platform commands and the chat custom commands', () => {
    const connect = bodyOf(SERVICE, 'public MediaSession.ConnectionResult onConnect(');
    expect(connect).toContain('PlaybackConnections.accept(');
    expect(connect).not.toContain('super.onConnect');
    expect(connect).not.toContain('Player.Commands.EMPTY');
  });

  it('touches the controller from a plugin method only inside a main post', () => {
    const offenders = [];
    for (const method of pluginMethods(PLUGIN)) {
      const body = withoutComments(method.body);
      const posted = postedRanges(body);
      for (const match of body.matchAll(/\bcontroller(Future)?\b/g)) {
        if (!isPosted(posted, match.index)) offenders.push(`${method.name}: ${match[0]}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('hands every action one post and builds the controller once on main', () => {
    expect(
      bodyOf(PLUGIN, 'private void withController(PluginCall call, WithController action)')
        .replace(/\s+/g, ' ')
        .trim()
    ).toBe('{ main.post(() -> runWithController(call, action)); }');
    expect(PLUGIN.match(/new MediaController\.Builder\(/g) ?? []).toHaveLength(1);
    expect(PLUGIN).toContain('new Handler(Looper.getMainLooper())');
    expect(PLUGIN).toContain('ContextCompat.getMainExecutor(getContext())');
  });

  it('drops a half-connected or superseded controller', () => {
    const build = bodyOf(PLUGIN, 'private ListenableFuture<MediaController> ensureController()');
    expect(build).toMatch(/catch \(Exception ignored\) \{[\s\S]*releaseController\(\);/);
    expect(build).toContain('if (controllerFuture != future)');
  });
});

describe('a chat clip is a stream, not a file', () => {
  it('never gives the service a store, a cache or a download path', () => {
    expect(withoutComments(SERVICE)).not.toMatch(
      /\bFile\b|filesDir|CacheDataSource|QuranAudioStore|download/i
    );
    expect(SERVICE).toContain('ChatAudioQueue.from(');
    expect(SERVICE).toContain('ACTION_REFRESH');
  });

  it('keeps the media service alive with the app swiped away', () => {
    expect(MANIFEST).toMatch(
      /<service\s+android:name="\.ChatAudioPlaybackService"[\s\S]*?android:stopWithTask="false"/
    );
    expect(MANIFEST).toContain('android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK');
  });
});
