#!/usr/bin/env node
/**
 * `npm run native:build` — the app target (#2503, ADR-0281).
 *
 * Reads `app-native/routes.json`, builds one document per entry with
 * `vite.native.config.ts`, then enforces the recorded asset budget
 * (`app-native/budget.json`). The build is deterministic about what it leaves
 * behind: last build's hashed assets are removed first, and `unavailable.html`
 * — the WebView's own error page — is never touched.
 *
 * It writes only into `capacitor-web/`, which is git-ignored apart from
 * `unavailable.html`; nothing else in the tree moves.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.cwd();
const VITE_BIN = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');

/** The directories and files this build owns inside `capacitor-web/`. */
const GENERATED = ['assets', 'index.html'];

function outDirFor(routePath) {
  const trimmed = routePath.replace(/^\/+|\/+$/g, '');
  return trimmed.length === 0 ? 'capacitor-web' : path.join('capacitor-web', trimmed);
}

export function readManifest(root = ROOT) {
  return JSON.parse(readFileSync(path.join(root, 'app-native', 'routes.json'), 'utf8'));
}

function clean(root, documents) {
  const webDir = path.join(root, 'capacitor-web');
  for (const name of GENERATED) rmSync(path.join(webDir, name), { recursive: true, force: true });
  for (const document of documents) {
    const dir = outDirFor(document.path);
    if (dir === 'capacitor-web') continue;
    rmSync(path.join(root, dir), { recursive: true, force: true });
  }
}

function buildDocument(root, entry) {
  execFileSync(process.execPath, [VITE_BIN, 'build', '--config', 'vite.native.config.ts'], {
    cwd: root,
    env: { ...process.env, NATIVE_DOCUMENT: entry },
    stdio: 'inherit',
  });
}

function main() {
  const manifest = readManifest();
  if (!Array.isArray(manifest.documents) || manifest.documents.length === 0) {
    throw new Error('app-native/routes.json names no documents to build');
  }
  if (!existsSync(path.join(ROOT, 'capacitor-web', 'unavailable.html'))) {
    throw new Error('capacitor-web/unavailable.html is missing; it is not this build’s to create');
  }

  clean(ROOT, manifest.documents);
  for (const document of manifest.documents) buildDocument(ROOT, document.entry);

  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'check-native-budget.mjs')], {
    cwd: ROOT,
    stdio: 'inherit',
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
