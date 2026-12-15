/**
 * The app bundle channel (ADR-0282, #2511).
 *
 * A bundle is `app-bundle-<version>.zip`: the compiled `capacitor-web/**` plus
 * `bundle.json`, which names the bundle's version, the minimum shell it can run
 * on and the SHA-256 of every file inside. The zip's own hash, size and URL are
 * what `public/android/latest.json` carries beside the APK entry.
 *
 * The bundle version is independent of the shell's `versionCode`. It is the site
 * version plus a hash of the compiled `capacitor-web/**` content, so a copy fix
 * merged on `main` produces a new bundle and a new version without an APK release,
 * while a shell built from the same content carries the same version as its
 * built-in copy even when only bookkeeping commits separate the two builds.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import JSZip from 'jszip';

export const BUNDLE_MANIFEST = 'bundle.json';
/** Where a published bundle is served from, beside the APK on our own origin. */
export const BUNDLE_ORIGIN = 'https://royaraqamia.com/android';
export const BUNDLE_STORAGE_BUCKET = 'android';
export const BUNDLE_ENTRY_KEYS = [
  'version',
  'bundleUrl',
  'sha256',
  'sizeBytes',
  'minShellVersionCode',
  'rollout',
  'notes',
  'releasedAt',
];

/** A filename-safe version embedded in `app-bundle-<version>.zip`. */
export const BUNDLE_VERSION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** The fixed date every zip entry carries, so a rebuild is byte-identical. */
const ZIP_DATE = new Date(Date.UTC(2020, 0, 1, 0, 0, 0));

export function validateBundleVersion(version) {
  if (!BUNDLE_VERSION_PATTERN.test(String(version ?? ''))) {
    throw new Error(
      `a bundle version is 1-64 letters, digits, dots, dashes or underscores, got ${JSON.stringify(version)}`
    );
  }
  return String(version);
}

export function bundleFileName(version) {
  validateBundleVersion(version);
  return `app-bundle-${version}.zip`;
}

export function bundleUrlFor(version) {
  return `${BUNDLE_ORIGIN}/${bundleFileName(version)}`;
}

export function sha256Buffer(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function sha256File(file) {
  return sha256Buffer(readFileSync(file));
}

export function readPackageVersion(root = process.cwd()) {
  try {
    const version = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;
    return String(version ?? '');
  } catch {
    return '';
  }
}

/** The content identity of a built bundle: paths and bytes, excluding `bundle.json`. */
export function bundleContentHash({ dir }) {
  if (!existsSync(dir)) {
    throw new Error(`${dir} has no built app target to name a bundle from`);
  }
  const hash = createHash('sha256');
  for (const relative of bundleFiles(dir)) {
    if (relative === BUNDLE_MANIFEST) continue;
    hash.update(`${relative}\0`);
    hash.update(readFileSync(path.join(dir, relative)));
    hash.update('\0');
  }
  return hash.digest('hex');
}

/**
 * The version of the bundle built from this directory: `<packageVersion>-<content>`.
 * The content half moves only when the compiled app changes, not when a commit
 * merely updates a manifest, so an APK built after a bundle publish carries the
 * same built-in version the manifest already names.
 */
export function bundleVersionFor({
  root = process.cwd(),
  dir = path.join(root, 'capacitor-web'),
  packageVersion = readPackageVersion(root),
} = {}) {
  const base = String(packageVersion ?? '').trim() || '0.0.0';
  const suffix = bundleContentHash({ dir }).slice(0, 16);
  return validateBundleVersion(`${base}-${suffix}`);
}

/** Whether an archive path is a relative path with no traversal or absolute root. */
export function isSafeBundlePath(value) {
  if (typeof value !== 'string' || value.length === 0) return false;
  if (value.startsWith('/') || value.includes('\\')) return false;
  const parts = value.split('/');
  if (parts.some((part) => part === '' || part === '.' || part === '..')) return false;
  return !value.includes('\0');
}

function bundleFiles(dir, base = dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...bundleFiles(full, base));
    } else if (entry.isFile()) {
      files.push(path.relative(base, full).split(path.sep).join('/'));
    }
  }
  return files.sort();
}

/** The manifest a bundle carries: version, floor and the hash of every file. */
export function buildBundleManifest({ dir, version, minShellVersionCode }) {
  validateBundleVersion(version);
  if (!Number.isInteger(minShellVersionCode) || minShellVersionCode <= 0) {
    throw new Error(
      `minShellVersionCode must be a positive integer, got ${JSON.stringify(minShellVersionCode)}`
    );
  }
  if (!existsSync(path.join(dir, 'index.html'))) {
    throw new Error(`${dir} has no index.html; build the app target before packaging a bundle`);
  }
  if (!existsSync(path.join(dir, 'routes.json'))) {
    throw new Error(
      `${dir} has no routes.json; a bundle without its route list cannot route links`
    );
  }
  const files = {};
  for (const relative of bundleFiles(dir)) {
    if (relative === BUNDLE_MANIFEST) continue;
    if (!isSafeBundlePath(relative)) {
      throw new Error(`bundle contains an unsafe path: ${JSON.stringify(relative)}`);
    }
    files[relative] = sha256File(path.join(dir, relative));
  }
  return { version, minShellVersionCode, files };
}

/** Builds the deterministic zip and returns its manifest, hash and size. */
export async function createBundleArchive({
  dir,
  out,
  version,
  minShellVersionCode,
  compression = 'DEFLATE',
}) {
  const manifest = buildBundleManifest({ dir, version, minShellVersionCode });
  const zip = new JSZip();
  for (const relative of Object.keys(manifest.files)) {
    zip.file(relative, readFileSync(path.join(dir, relative)), {
      date: ZIP_DATE,
      compression,
      compressionOptions: { level: 9 },
      createFolders: false,
    });
  }
  zip.file(BUNDLE_MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`, {
    date: ZIP_DATE,
    compression,
    compressionOptions: { level: 9 },
    createFolders: false,
  });
  const buffer = await zip.generateAsync({ type: 'nodebuffer', platform: 'UNIX' });
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, buffer);
  return {
    manifest,
    sha256: sha256Buffer(buffer),
    sizeBytes: buffer.length,
    files: Object.keys(manifest.files).length,
  };
}

/**
 * Reads an archive back and verifies it against its own manifest. Used by the
 * tests and by a publish check before the bytes are uploaded.
 */
export async function inspectBundleArchive(input) {
  const zip = await JSZip.loadAsync(input);
  const manifestFile = zip.file(BUNDLE_MANIFEST);
  if (!manifestFile) throw new Error(`archive has no ${BUNDLE_MANIFEST}`);
  const manifest = JSON.parse(await manifestFile.async('string'));
  validateBundleVersion(manifest.version);
  if (!Number.isInteger(manifest.minShellVersionCode) || manifest.minShellVersionCode <= 0) {
    throw new Error('bundle manifest has no usable minShellVersionCode');
  }
  const files = manifest.files && typeof manifest.files === 'object' ? manifest.files : null;
  if (!files || Object.keys(files).length === 0) {
    throw new Error('bundle manifest lists no files');
  }
  if (!Object.hasOwn(files, 'index.html')) {
    throw new Error('bundle manifest does not list index.html');
  }
  const archivePaths = Object.keys(zip.files).filter((name) => !zip.files[name].dir);
  const expected = new Set([...Object.keys(files), BUNDLE_MANIFEST]);
  for (const name of archivePaths) {
    if (!expected.has(name)) throw new Error(`archive carries an unlisted file: ${name}`);
  }
  for (const [name, hash] of Object.entries(files)) {
    if (!isSafeBundlePath(name)) throw new Error(`bundle manifest has an unsafe path: ${name}`);
    const entry = zip.file(name);
    if (!entry) throw new Error(`archive is missing ${name}`);
    const actual = sha256Buffer(await entry.async('nodebuffer'));
    if (actual !== hash) {
      throw new Error(`${name} hashes to ${actual}, the bundle manifest says ${hash}`);
    }
  }
  return { manifest, files };
}

function isManifestDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

/** The `bundle` entry `public/android/latest.json` carries beside the APK. */
export function stampBundleEntry({
  version,
  bundleUrl,
  sha256,
  sizeBytes,
  minShellVersionCode,
  rollout = 100,
  notes,
  releasedAt,
  shellVersionCode,
}) {
  validateBundleVersion(version);
  if (!/^https:\/\/\S+$/.test(bundleUrl ?? '')) {
    throw new Error(`bundleUrl must be an https URL, got ${JSON.stringify(bundleUrl)}`);
  }
  if (!/^[0-9a-f]{64}$/.test(String(sha256))) {
    throw new Error(`sha256 must be 64 hex characters, got ${JSON.stringify(sha256)}`);
  }
  if (!Number.isInteger(sizeBytes) || sizeBytes <= 0) {
    throw new Error(`sizeBytes must be a positive integer, got ${JSON.stringify(sizeBytes)}`);
  }
  if (!Number.isInteger(minShellVersionCode) || minShellVersionCode <= 0) {
    throw new Error(
      `minShellVersionCode must be a positive integer, got ${JSON.stringify(minShellVersionCode)}`
    );
  }
  if (Number.isInteger(shellVersionCode) && minShellVersionCode > shellVersionCode) {
    throw new Error(
      `minShellVersionCode ${minShellVersionCode} is above this tree's shell ${shellVersionCode}: ` +
        'no shell that could run this bundle asks for it'
    );
  }
  if (!Number.isInteger(rollout) || rollout < 0 || rollout > 100) {
    throw new Error(`rollout must be an integer from 0 to 100, got ${JSON.stringify(rollout)}`);
  }
  if (!isManifestDate(releasedAt)) {
    throw new Error(
      `releasedAt must be a real date as YYYY-MM-DD, got ${JSON.stringify(releasedAt)}`
    );
  }
  const note = String(notes ?? '').trim();
  if (!note) {
    throw new Error('a bundle release needs a note, in Arabic, saying what a user notices');
  }
  return {
    version,
    bundleUrl,
    sha256,
    sizeBytes,
    minShellVersionCode,
    rollout,
    notes: note,
    releasedAt,
  };
}

/** The manifest with the old bundle entry replaced, keeping the APK fields in place. */
export function manifestWithBundle(previous, bundle) {
  const next = {};
  for (const [key, value] of Object.entries(previous ?? {})) {
    if (key === 'bundle') continue;
    next[key] = value;
  }
  if (bundle) next.bundle = bundle;
  return next;
}

export function manifestText(manifest) {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}
