import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * What the shell may do on the launch thread (#1639, ADR-0275).
 *
 * The process's own start is 0.84 s on the reference phone and every millisecond
 * of main-thread work inside it competes with the WebView's first parse. The one
 * call that used to do real work there was `SyncScheduler.ensurePeriodic`, whose
 * `WorkManager.getInstance` initialises the library's database and schedulers:
 * it now goes through the off-thread helper, and this test keeps both activities
 * on that path.
 *
 * Checked as source text, like `webview-settings.test.mjs`: the shell has no
 * host-side test that builds an Android activity.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (path) => readFileSync(join(ROOT, path), 'utf8');

const MAIN_ACTIVITY = 'android/app/src/main/java/com/royaraqamia/app/MainActivity.java';
const SHELL_ACTIVITY = 'android/app/src/main/kotlin/com/royaraqamia/app/shell/ShellActivity.kt';
const SCHEDULER = 'android/app/src/main/kotlin/com/royaraqamia/app/sync/SyncScheduler.kt';

describe('the shell launch thread', () => {
  it('enqueues the sync floor through the off-thread helper', () => {
    for (const path of [MAIN_ACTIVITY, SHELL_ACTIVITY]) {
      const source = read(path);
      expect(source).toContain('ensurePeriodicOffThread');
    }
  });

  it('never calls the blocking enqueue from an activity', () => {
    for (const path of [MAIN_ACTIVITY, SHELL_ACTIVITY]) {
      expect(read(path)).not.toMatch(/ensurePeriodic\s*\(\s*this\s*\)/);
    }
  });

  it('replays the page-start callback the bridge was too late for', () => {
    // `onPageStarted` fires inside Capacitor's `super.onCreate`, before the perf
    // interface exists: the activity keeps the instant and hands it over (#1639).
    const source = read(MAIN_ACTIVITY);
    expect(source).toContain('pageStartedAtMs = System.currentTimeMillis()');
    expect(source).toMatch(/phaseAt\("started",\s*pageStartedAtMs\)/);
  });

  it('listens for the launch page start before the bridge is built', () => {
    // A listener added after `super.onCreate` never hears the launch document,
    // so the builder carries one whose only job is that instant (#1639).
    const source = read(MAIN_ACTIVITY);
    const listener = source.indexOf('bridgeBuilder.addWebViewListener');
    const superCall = source.indexOf('super.onCreate(savedInstanceState)');
    expect(listener).toBeGreaterThan(0);
    expect(listener).toBeLessThan(superCall);
  });

  it('runs the enqueue on a thread of its own', () => {
    const source = read(SCHEDULER);
    const helper = source.slice(source.indexOf('fun ensurePeriodicOffThread'));
    expect(helper).toMatch(/Thread\(\{[^}]*ensurePeriodic\(/);
  });
});
