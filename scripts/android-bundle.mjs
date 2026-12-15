#!/usr/bin/env node
/**
 * Packages and stamps an app bundle update (ADR-0282, #2511).
 *
 * `capacitor-web/**` is zipped as `app-bundle-<version>.zip` with its own
 * `bundle.json` manifest, its hash and size recorded in
 * `public/android/latest.json` beside the APK entry. The bytes are immutable
 * and served from our own origin, so a rollback republishes an earlier entry
 * rather than rewriting a version.
 *
 * Usage:
 *   node scripts/android-bundle.mjs --notes "…"
 *   node scripts/android-bundle.mjs --version 1.149.4-abc1234 --min-shell 21100 --rollout 10 --json
 *   node scripts/android-bundle.mjs --dry-run
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  BUNDLE_MANIFEST,
  BUNDLE_STORAGE_BUCKET,
  bundleFileName,
  bundleUrlFor,
  bundleVersionFor,
  createBundleArchive,
  manifestText,
  manifestWithBundle,
  stampBundleEntry,
  validateBundleVersion,
} from './lib/android-bundle.mjs';
import { parseShellVersion } from './android-shell-version.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function today() {
  return new Date().toISOString().slice(0, 10);
}

function valueOf(argv, flag) {
  const at = argv.indexOf(flag);
  return at === -1 ? undefined : argv[at + 1];
}

function readJson(file) {
  const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  return JSON.parse(text);
}

export async function main({
  argv = process.argv.slice(2),
  root = ROOT,
  log = console.log,
  note = (...parts) => console.error(...parts),
} = {}) {
  const json = argv.includes('--json');
  const dryRun = argv.includes('--dry-run');
  const out = json ? note : log;
  const dir = path.resolve(valueOf(argv, '--dir') ?? path.join(root, 'capacitor-web'));
  const manifestPath = path.resolve(
    valueOf(argv, '--manifest') ?? path.join(root, 'public', 'android', 'latest.json')
  );
  const stagingDir = path.resolve(
    valueOf(argv, '--staging-dir') ??
      path.join(root, 'android', 'app', 'build', 'outputs', 'bundle')
  );

  const previous = readJson(manifestPath);
  const shellCode =
    valueOf(argv, '--shell-version-code') === undefined
      ? parseShellVersion(
          readFileSync(path.join(root, 'android', 'shell-version.properties'), 'utf8')
        )
      : Number(valueOf(argv, '--shell-version-code'));

  let version = valueOf(argv, '--version');
  if (!version) {
    const builtManifest = path.join(dir, BUNDLE_MANIFEST);
    if (existsSync(builtManifest)) {
      const existing = readJson(builtManifest);
      if (typeof existing?.version === 'string' && existing.version.trim()) {
        version = existing.version.trim();
      }
    }
  }
  version = version ? validateBundleVersion(version) : bundleVersionFor({ root });

  const minShell =
    valueOf(argv, '--min-shell') === undefined ? shellCode : Number(valueOf(argv, '--min-shell'));
  const rollout =
    valueOf(argv, '--rollout') === undefined ? 100 : Number(valueOf(argv, '--rollout'));
  const releasedAt = valueOf(argv, '--released-at') ?? today();
  const notes = valueOf(argv, '--notes') ?? '';
  const bundleUrl = valueOf(argv, '--url') ?? bundleUrlFor(version);
  const asset = bundleFileName(version);
  const stagedPath = path.join(stagingDir, asset);

  const entryInput = {
    version,
    bundleUrl,
    sha256: '0'.repeat(64),
    sizeBytes: 1,
    minShellVersionCode: minShell,
    rollout,
    notes,
    releasedAt,
    shellVersionCode: shellCode,
  };
  // Validate the metadata before spending time zipping the bundle.
  stampBundleEntry(entryInput);

  if (dryRun) {
    const summary = {
      version,
      bundleUrl,
      minShellVersionCode: minShell,
      rollout,
      notes: notes.trim(),
      releasedAt,
      asset,
      stagedPath: null,
      storageBucket: BUNDLE_STORAGE_BUCKET,
      wroteManifest: false,
      dryRun: true,
    };
    if (json) log(JSON.stringify(summary));
    else {
      log(`bundle ${version} (min shell ${minShell}, rollout ${rollout}%)`);
      log(`would stage ${stagedPath}`);
      log('--dry-run: nothing written.');
    }
    return summary;
  }

  const archive = await createBundleArchive({
    dir,
    out: stagedPath,
    version,
    minShellVersionCode: minShell,
  });
  if (archive.manifest.version !== version) {
    throw new Error(`archive manifest is ${archive.manifest.version}, expected ${version}`);
  }
  const entry = stampBundleEntry({
    ...entryInput,
    sha256: archive.sha256,
    sizeBytes: archive.sizeBytes,
  });
  const nextManifest = manifestWithBundle(previous, entry);
  mkdirSync(path.dirname(manifestPath), { recursive: true });
  writeFileSync(manifestPath, manifestText(nextManifest));

  const summary = {
    version: entry.version,
    bundleUrl: entry.bundleUrl,
    sha256: entry.sha256,
    sizeBytes: entry.sizeBytes,
    minShellVersionCode: entry.minShellVersionCode,
    rollout: entry.rollout,
    notes: entry.notes,
    releasedAt: entry.releasedAt,
    asset,
    stagedPath,
    storageBucket: BUNDLE_STORAGE_BUCKET,
    wroteManifest: true,
    files: archive.files,
  };
  if (json) log(JSON.stringify(summary));
  else {
    out(`bundle         ${entry.version}`);
    out(`min shell      ${entry.minShellVersionCode} (${entry.rollout}% rollout)`);
    out(`sha256         ${entry.sha256}`);
    out(`size           ${entry.sizeBytes} bytes (${archive.files} files)`);
    out(`published URL  ${entry.bundleUrl}`);
    out(`staged         ${stagedPath}`);
    out(`stamped        ${manifestPath}`);
    out('');
    out('Publish the bytes first, then land the manifest commit:');
    out(
      `  curl -sS -X POST "$SUPABASE_URL/storage/v1/object/${BUNDLE_STORAGE_BUCKET}/${asset}" \\`
    );
    out('    -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" \\');
    out('    -H "Content-Type: application/octet-stream" \\');
    out('    -H "cache-control: max-age=31536000" -H "x-upsert: false" \\');
    out(`    --data-binary @"${stagedPath}"`);
  }
  return summary;
}

const invokedDirectly =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  main()
    .then(() => {
      process.exitCode = 0;
    })
    .catch((error) => {
      console.error(`android bundle: ${error.message}`);
      process.exitCode = 1;
    });
}
