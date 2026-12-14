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
import { isReleaseBuild, releaseRefusals } from './lib/native-release.mjs';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.cwd();
const VITE_BIN = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');

export function readManifest(root = ROOT) {
  return JSON.parse(readFileSync(path.join(root, 'app-native', 'routes.json'), 'utf8'));
}

function clean(root) {
  // Everything this directory holds is generated, apart from the WebView's own
  // error page. Emptying all of it — not only this manifest's documents — is
  // what keeps a document an earlier manifest built from outliving it, which is
  // the shape of a debug instrument surviving into a release.
  const webDir = path.join(root, 'capacitor-web');
  for (const entry of readdirSync(webDir)) {
    if (entry === 'unavailable.html') continue;
    rmSync(path.join(webDir, entry), { recursive: true, force: true });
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

  // A release APK carries the app, never an instrument (#2530). The filter is
  // what makes that true of the output; the refusal is the second read, so a
  // manifest that marked the door `instrument` cannot ship by accident.
  // A release APK shows the app at `/`, never the instrument (#2530). The
  // instrument still rides the bundle — the owner's phone is the only place
  // phases 6 to 10 read it — so the door is the whole of this refusal.
  if (isReleaseBuild()) {
    const refusals = releaseRefusals({ manifest });
    if (refusals.length > 0) {
      console.error('native build: this release bundle must not ship');
      for (const refusal of refusals) console.error(`  ${refusal}`);
      process.exit(1);
    }
  }

  // Everything this directory holds is generated, apart from the WebView's own
  // error page. Emptying all of it — not only this manifest's documents — is
  // what keeps a document an earlier manifest built from outliving it.
  clean(ROOT);
  for (const document of manifest.documents) buildDocument(ROOT, document.entry);

  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'check-native-budget.mjs')], {
    cwd: ROOT,
    stdio: 'inherit',
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
