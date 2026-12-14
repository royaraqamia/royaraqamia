import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The launch skeleton is gone with the bundled document (#2512): the APK serves
 * its own first frame, so there is no remote wait to cover with placeholder
 * chrome. The launch callbacks that feed the perf timeline stay, and this file
 * keeps both facts: no skeleton resource or path returns, and the document
 * callbacks still log and report on the fork-relative timeline.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const RES = join(ROOT, 'android', 'app', 'src', 'main', 'res');
const MAIN = join(
  ROOT,
  'android',
  'app',
  'src',
  'main',
  'java',
  'com',
  'royaraqamia',
  'app',
  'MainActivity.java'
);
const activity = readFileSync(MAIN, 'utf8');

describe('the launch skeleton path is gone (#2512)', () => {
  it('has no skeleton layout, drawables or colours left behind', () => {
    expect(existsSync(join(RES, 'layout', 'shell_skeleton.xml'))).toBe(false);
    for (const drawable of [
      'shell_skeleton_bar.xml',
      'shell_skeleton_card.xml',
      'shell_skeleton_dot.xml',
      'shell_skeleton_pill.xml',
    ]) {
      expect(existsSync(join(RES, 'drawable', drawable))).toBe(false);
    }
    const colors = readFileSync(join(RES, 'values', 'colors.xml'), 'utf8');
    expect(colors).not.toContain('roy_skeleton_');
    expect(colors).not.toContain('launch skeleton');
  });

  it('leaves no skeleton method, view or offscreen flag in MainActivity', () => {
    expect(activity).not.toContain('shell_skeleton');
    expect(activity).not.toContain('installLaunchSkeleton');
    expect(activity).not.toContain('releaseSkeleton');
    expect(activity).not.toContain('SKELETON_');
    expect(activity).not.toContain('setOffscreenPreRaster');
  });
});

describe('the launch callbacks remain', () => {
  it('log the document’s start, load and commit, with the about: guard', () => {
    expect(activity).toContain('installLaunchCallbacks()');
    expect(activity).toContain('logLaunch("page started")');
    expect(activity).toContain('logLaunch("page loaded")');
    expect(activity).toContain('logLaunch("page committed")');
    const listener = activity.slice(activity.indexOf('onPageCommitVisible'));
    expect(listener.indexOf('url.startsWith("about:")')).toBeLessThan(
      listener.indexOf('logLaunch("page committed")')
    );
  });

  it('report the phases to the perf bridge and remove the listener after commit', () => {
    expect(activity).toContain('perfBridge.phase("started")');
    expect(activity).toContain('perfBridge.phase("loaded")');
    expect(activity).toContain('perfBridge.phase("committed")');
    expect(activity).toContain('view.post(() -> bridge.removeWebViewListener(this))');
  });
});
