import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';

import {
  bundleFileName,
  bundleUrlFor,
  bundleVersionFor,
  buildBundleManifest,
  createBundleArchive,
  inspectBundleArchive,
  isSafeBundlePath,
  manifestWithBundle,
  stampBundleEntry,
} from '../lib/android-bundle.mjs';
import { main as bundleMain } from '../android-bundle.mjs';
import { stampManifest } from '../android-publish.mjs';

const GOOD_SHA = 'ab'.repeat(32);

function fixtureDir() {
  const dir = mkdtempSync(join(tmpdir(), 'android-bundle-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>door</title>');
  writeFileSync(join(dir, 'routes.json'), '{"version":1,"documents":[],"bundled":[],"remote":[]}');
  mkdirSync(join(dir, 'news'), { recursive: true });
  writeFileSync(join(dir, 'news', 'index.html'), '<!doctype html><title>news</title>');
  mkdirSync(join(dir, 'assets'), { recursive: true });
  writeFileSync(join(dir, 'assets', 'app-1.js'), 'console.log("one")');
  return dir;
}

function entry(overrides = {}) {
  return {
    version: '1.149.4-abc1234',
    bundleUrl: bundleUrlFor('1.149.4-abc1234'),
    sha256: GOOD_SHA,
    sizeBytes: 1024,
    minShellVersionCode: 21100,
    rollout: 100,
    notes: 'ميزة: تحديث للشاشات',
    releasedAt: '2026-12-14',
    shellVersionCode: 21100,
    ...overrides,
  };
}

describe('bundle versions and names', () => {
  it('names the artifact and URL from the independent bundle version', () => {
    const dir = fixtureDir();
    const version = bundleVersionFor({ packageVersion: '1.149.4', dir });
    expect(version).toMatch(/^1\.149\.4-[0-9a-f]{16}$/);
    expect(bundleVersionFor({ packageVersion: '1.149.4', dir })).toBe(version);
    expect(bundleFileName(version)).toBe(`app-bundle-${version}.zip`);
    expect(bundleUrlFor(version)).toBe(`https://royaraqamia.com/android/app-bundle-${version}.zip`);
    expect(() => bundleFileName('../escape')).toThrow(/bundle version/);
  });

  it('keeps the same version when only the bundle manifest bookkeeping changes', () => {
    const dir = fixtureDir();
    const before = bundleVersionFor({ packageVersion: '1.149.4', dir });
    writeFileSync(join(dir, 'bundle.json'), '{"version":"1.149.4-old"}\n');
    expect(bundleVersionFor({ packageVersion: '1.149.4', dir })).toBe(before);
    writeFileSync(join(dir, 'assets', 'app-1.js'), 'console.log("two")');
    expect(bundleVersionFor({ packageVersion: '1.149.4', dir })).not.toBe(before);
  });

  it('refuses unsafe archive paths', () => {
    expect(isSafeBundlePath('news/index.html')).toBe(true);
    expect(isSafeBundlePath('../escape.html')).toBe(false);
    expect(isSafeBundlePath('/absolute')).toBe(false);
    expect(isSafeBundlePath('a\\b')).toBe(false);
    expect(isSafeBundlePath('a//b')).toBe(false);
  });
});

describe('the bundle archive', () => {
  it('packages capacitor-web with a manifest naming every file hash', async () => {
    const dir = fixtureDir();
    const out = join(
      mkdtempSync(join(tmpdir(), 'android-bundle-out-')),
      'app-bundle-1.149.4-abc1234.zip'
    );
    const archive = await createBundleArchive({
      dir,
      out,
      version: '1.149.4-abc1234',
      minShellVersionCode: 21100,
    });

    expect(archive.files).toBe(4);
    expect(archive.sha256).toMatch(/^[0-9a-f]{64}$/);
    const inspected = await inspectBundleArchive(readFileSync(out));
    expect(inspected.manifest.version).toBe('1.149.4-abc1234');
    expect(inspected.manifest.minShellVersionCode).toBe(21100);
    expect(Object.keys(inspected.manifest.files).sort()).toEqual([
      'assets/app-1.js',
      'index.html',
      'news/index.html',
      'routes.json',
    ]);
  });

  it('is byte-identical when built twice from the same tree', async () => {
    const dir = fixtureDir();
    const scratch = mkdtempSync(join(tmpdir(), 'android-bundle-out-'));
    const first = join(scratch, 'one.zip');
    const second = join(scratch, 'two.zip');
    const a = await createBundleArchive({
      dir,
      out: first,
      version: '1.149.4-abc1234',
      minShellVersionCode: 21100,
    });
    const b = await createBundleArchive({
      dir,
      out: second,
      version: '1.149.4-abc1234',
      minShellVersionCode: 21100,
    });
    expect(a.sha256).toBe(b.sha256);
  });

  it('refuses a directory with no door document or route list', () => {
    const dir = mkdtempSync(join(tmpdir(), 'android-bundle-empty-'));
    writeFileSync(join(dir, 'news.html'), 'x');
    expect(() =>
      buildBundleManifest({ dir, version: '1.0.0-abc', minShellVersionCode: 21100 })
    ).toThrow(/index\.html/);
  });

  it('refuses an archive whose file bytes disagree with its manifest', async () => {
    const dir = fixtureDir();
    const out = join(
      mkdtempSync(join(tmpdir(), 'android-bundle-out-')),
      'app-bundle-1.149.4-abc1234.zip'
    );
    await createBundleArchive({
      dir,
      out,
      version: '1.149.4-abc1234',
      minShellVersionCode: 21100,
    });
    const zip = await JSZip.loadAsync(readFileSync(out));
    zip.file('index.html', 'tampered');
    const tampered = await zip.generateAsync({ type: 'nodebuffer' });
    await expect(inspectBundleArchive(tampered)).rejects.toThrow(/hashes to/);
  });
});

describe('the latest.json bundle entry', () => {
  it('stamps the entry beside the APK fields and preserves them', () => {
    const previous = {
      versionCode: 21100,
      versionName: '1.11.0',
      apkUrl: 'https://royaraqamia.com/android/royaraqamia-1.11.0.apk',
      sha256: GOOD_SHA,
      sizeBytes: 100,
      minSupportedVersionCode: 20000,
      rollout: 100,
      notes: '',
      releasedAt: '2026-12-13',
    };
    const stamped = stampBundleEntry(entry());
    const manifest = manifestWithBundle(previous, stamped);

    expect(manifest.versionCode).toBe(21100);
    expect(manifest.bundle).toEqual(stamped);
    expect(Object.keys(manifest)).toEqual([
      'versionCode',
      'versionName',
      'apkUrl',
      'sha256',
      'sizeBytes',
      'minSupportedVersionCode',
      'rollout',
      'notes',
      'releasedAt',
      'bundle',
    ]);
  });

  it('refuses a bundle floor the tree shell cannot meet or a missing note', () => {
    expect(() => stampBundleEntry(entry({ minShellVersionCode: 21101 }))).toThrow(
      /minShellVersionCode/
    );
    expect(() => stampBundleEntry(entry({ notes: '   ' }))).toThrow(/note/);
    expect(() => stampBundleEntry(entry({ bundleUrl: 'http://example.test/b.zip' }))).toThrow(
      /https/
    );
  });

  it('keeps a bundle entry only when it matches the APK built-in bundle', () => {
    const bundle = stampBundleEntry(entry());
    const previous = {
      versionCode: 21100,
      versionName: '1.11.0',
      apkUrl: 'https://royaraqamia.com/android/royaraqamia-1.11.0.apk',
      sha256: GOOD_SHA,
      sizeBytes: 100,
      minSupportedVersionCode: 20000,
      rollout: 100,
      notes: '',
      releasedAt: '2026-12-13',
      bundle,
    };
    const next = stampManifest({
      previous,
      versionCode: 21101,
      versionName: '1.11.1',
      apkUrl: previous.apkUrl,
      sha256: GOOD_SHA,
      sizeBytes: 101,
      releasedAt: '2026-12-14',
      minSupportedVersionCode: 20000,
      embeddedBundleVersion: bundle.version,
    });
    expect(next.bundle).toEqual(bundle);

    const stale = stampManifest({
      previous,
      versionCode: 21101,
      versionName: '1.11.1',
      apkUrl: previous.apkUrl,
      sha256: GOOD_SHA,
      sizeBytes: 101,
      releasedAt: '2026-12-14',
      minSupportedVersionCode: 20000,
      embeddedBundleVersion: '1.149.4-ffffffffffffffff',
    });
    expect(stale.bundle).toBeUndefined();
  });
});

describe('the bundle publish script', () => {
  it('derives the default version from the compiled content, not a typed commit', async () => {
    const dir = fixtureDir();
    const scratch = mkdtempSync(join(tmpdir(), 'android-bundle-publish-'));
    const manifestPath = join(scratch, 'latest.json');
    writeFileSync(
      manifestPath,
      JSON.stringify({ versionCode: 21100, versionName: '1.11.0', apkUrl: 'https://x.test/a.apk' })
    );
    const expected = bundleVersionFor({ root: process.cwd(), dir });
    const summary = await bundleMain({
      argv: [
        '--json',
        '--notes',
        'ميزة: تحديث للشاشات',
        '--dir',
        dir,
        '--manifest',
        manifestPath,
        '--staging-dir',
        join(scratch, 'out'),
        '--min-shell',
        '21100',
        '--released-at',
        '2026-12-14',
        '--shell-version-code',
        '21100',
      ],
      root: process.cwd(),
      log: () => {},
    });

    expect(summary.version).toBe(expected);
    expect(JSON.parse(readFileSync(manifestPath, 'utf8')).bundle.version).toBe(expected);
  });

  it('writes the archive and stamps latest.json with its real hash and size', async () => {
    const dir = fixtureDir();
    const scratch = mkdtempSync(join(tmpdir(), 'android-bundle-publish-'));
    const manifestPath = join(scratch, 'latest.json');
    const stagingDir = join(scratch, 'out');
    writeFileSync(
      manifestPath,
      JSON.stringify({ versionCode: 21100, versionName: '1.11.0', apkUrl: 'https://x.test/a.apk' })
    );
    let output = '';
    const summary = await bundleMain({
      argv: [
        '--json',
        '--notes',
        'ميزة: تحديث للشاشات',
        '--dir',
        dir,
        '--manifest',
        manifestPath,
        '--staging-dir',
        stagingDir,
        '--version',
        '1.149.4-abc1234',
        '--min-shell',
        '21100',
        '--released-at',
        '2026-12-14',
        '--shell-version-code',
        '21100',
      ],
      root: process.cwd(),
      log: (line) => (output += `${line}\n`),
    });

    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    expect(manifest.versionCode).toBe(21100);
    expect(manifest.bundle.version).toBe('1.149.4-abc1234');
    expect(manifest.bundle.sha256).toBe(summary.sha256);
    expect(manifest.bundle.sizeBytes).toBe(summary.sizeBytes);
    expect(summary.wroteManifest).toBe(true);
    expect(JSON.parse(output.trim()).version).toBe('1.149.4-abc1234');
    const inspected = await inspectBundleArchive(readFileSync(summary.stagedPath));
    expect(inspected.manifest.version).toBe('1.149.4-abc1234');
  });
});
