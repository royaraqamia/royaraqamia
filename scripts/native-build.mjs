#!/usr/bin/env node
/**
 * `npm run native:build` — the app target (#2503, ADR-0281).
 *
 * Reads `app-native/routes.json`, builds one document per entry with
 * `vite.native.config.ts`, then enforces the recorded asset budget
 * (`app-native/budget.json`). The build is deterministic about what it leaves
 * behind: last build's hashed assets are removed first, and the two WebView
 * pages (`unavailable.html`, `needs-connection.html`) are never touched.
 *
 * It writes only into `capacitor-web/`, which is git-ignored apart from those
 * pages; nothing else in the tree moves.
 */

import { execFileSync } from 'node:child_process';
import { isReleaseBuild, releaseRefusals } from './lib/native-release.mjs';
import { BUNDLE_MANIFEST, bundleVersionFor } from './lib/android-bundle.mjs';
import { buildNativeDrain } from './build-native-drain.mjs';
import { buildNativeMigrate } from './build-native-migrate.mjs';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  cpSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.cwd();
const VITE_BIN = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');

export function readManifest(root = ROOT) {
  return JSON.parse(readFileSync(path.join(root, 'app-native', 'routes.json'), 'utf8'));
}

function clean(root) {
  // Everything this directory holds is generated, apart from the WebView's own
  // error page and the remote route's needs-connection page. Emptying all of
  // it — not only this manifest's documents — is
  // what keeps a document an earlier manifest built from outliving it, which is
  // the shape of a debug instrument surviving into a release.
  const webDir = path.join(root, 'capacitor-web');
  for (const entry of readdirSync(webDir)) {
    if (entry === 'unavailable.html' || entry === 'needs-connection.html') continue;
    rmSync(path.join(webDir, entry), { recursive: true, force: true });
  }
}

function buildDocuments(root) {
  execFileSync(process.execPath, [VITE_BIN, 'build', '--config', 'vite.native.config.ts'], {
    cwd: root,
    stdio: 'inherit',
  });
}

/** Move each emitted `<entry>/index.html` to the route directory the shell expects. */
function placeDocumentHtml(root, manifest) {
  for (const document of manifest.documents) {
    const entryDir = path.join(root, 'capacitor-web', document.entry);
    const from = path.join(entryDir, 'index.html');
    const routeDir = path.join(
      root,
      'capacitor-web',
      document.path === '/' ? '' : document.path.replace(/^\/+|\/+$/g, '')
    );
    const to = path.join(routeDir, 'index.html');
    if (!existsSync(from)) {
      throw new Error(`native build: ${document.entry}/index.html was not emitted`);
    }
    if (path.resolve(from) !== path.resolve(to)) {
      mkdirSync(routeDir, { recursive: true });
      renameSync(from, to);
      const leftover = readdirSync(entryDir);
      if (leftover.length > 0) {
        throw new Error(
          `native build: ${document.entry} emitted files outside index.html: ${leftover.join(', ')}`
        );
      }
      rmSync(entryDir, { recursive: true, force: true });
    }
  }
}

/**
 * The git-ignored public files the bundled screens read directly are generated
 * by the web build's scripts, not committed. A clean checkout that runs only
 * `native:build` (the bundle and APK workflows, and a fresh worktree) would
 * otherwise copy nothing for them: the specialist picker, the PDF viewer and
 * the Scanner's WASM fallback would fail only inside the app.
 */
function ensureGeneratedAssets(root) {
  for (const script of [
    'sync-zxing-wasm.mjs',
    'copy-pdf-worker.mjs',
    'build-specialist-catalogue.mjs',
  ]) {
    execFileSync(process.execPath, [path.join(root, 'scripts', script)], {
      cwd: root,
      stdio: 'inherit',
    });
  }
}

/**
 * The faces and the reading corpus the documents name (#2504, #2505).
 *
 * `app/tokens.css` declares `/fonts/Aref Ruqaa/...` and the surfaces name the
 * Quran and IBM Plex files the same way. The shell serves `capacitor-web/` at
 * `https://localhost/`, so that directory has to hold them or every document
 * paints in a fallback face — the site's typography is part of the screen, not a
 * decoration the bundle may drop.
 *
 * `public/quran` is copied for the same reason: the site serves the text, the
 * boundaries, the Tafsir and the search index from those URLs, and the app
 * target's documents read them from the bundle (ADR-0057, #2505). One copy, the
 * same paths, no network.
 */
function copyAssets(root) {
  const fonts = path.join(root, 'public', 'fonts');
  if (existsSync(fonts))
    cpSync(fonts, path.join(root, 'capacitor-web', 'fonts'), { recursive: true });

  const quran = path.join(root, 'public', 'quran');
  if (existsSync(quran))
    cpSync(quran, path.join(root, 'capacitor-web', 'quran'), { recursive: true });

  // The top nav's brand mark is a root-relative public asset on the site; the
  // bundled document draws the same Navbar, so the file has to be beside the
  // documents or every screen shows a broken image.
  const logo = path.join(root, 'public', 'logo.webp');
  if (existsSync(logo)) cpSync(logo, path.join(root, 'capacitor-web', 'logo.webp'));

  // The static assets the bundled screens fetch directly from their own origin.
  // They are public files on the site, so they do not travel through the
  // cross-origin API transport: the specialist catalogue is read by the new-chat
  // picker, the PDF worker by the file viewer, and the ZXing binary by the
  // scanner's WASM fallback. Leaving them out makes those screens fail only in
  // the APK.
  const catalogue = path.join(root, 'public', 'catalogue.json');
  if (existsSync(catalogue)) cpSync(catalogue, path.join(root, 'capacitor-web', 'catalogue.json'));
  const catalogueDir = path.join(root, 'public', 'catalogue');
  if (existsSync(catalogueDir)) {
    cpSync(catalogueDir, path.join(root, 'capacitor-web', 'catalogue'), { recursive: true });
  }
  const pdfjs = path.join(root, 'public', 'pdfjs');
  if (existsSync(pdfjs))
    cpSync(pdfjs, path.join(root, 'capacitor-web', 'pdfjs'), { recursive: true });
  for (const file of ['pdf.worker.min.mjs', 'zxing_reader.wasm']) {
    const source = path.join(root, 'public', file);
    if (existsSync(source)) cpSync(source, path.join(root, 'capacitor-web', file));
  }

  // The shell's deep-link split reads the same manifest as the web target
  // (#2508): an owned route opens the bundle document this build emitted, and
  // a route whose document is not in the APK stays on the live origin. Copied
  // rather than retyped into Kotlin, so the two sides cannot disagree about
  // which routes are local.
  cpSync(
    path.join(root, 'app-native', 'routes.json'),
    path.join(root, 'capacitor-web', 'routes.json')
  );
}

async function main() {
  const manifest = readManifest();
  if (!Array.isArray(manifest.documents) || manifest.documents.length === 0) {
    throw new Error('app-native/routes.json names no documents to build');
  }
  if (!existsSync(path.join(ROOT, 'capacitor-web', 'unavailable.html'))) {
    throw new Error('capacitor-web/unavailable.html is missing; it is not this build’s to create');
  }
  if (!existsSync(path.join(ROOT, 'capacitor-web', 'needs-connection.html'))) {
    throw new Error(
      'capacitor-web/needs-connection.html is missing; it is not this build’s to create'
    );
  }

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
  // error page and the remote route's needs-connection page. Emptying all of
  // it — not only this manifest's documents — is
  // what keeps a document an earlier manifest built from outliving it.
  clean(ROOT);
  buildDocuments(ROOT);
  placeDocumentHtml(ROOT, manifest);
  ensureGeneratedAssets(ROOT);
  copyAssets(ROOT);
  await buildNativeDrain(ROOT);
  await buildNativeMigrate(ROOT);

  // The built-in bundle's name (#2511, ADR-0282). A phone running the APK's own
  // copy reports this version in diagnostics and is not offered the same bundle
  // from `latest.json`. Packaging rewrites this manifest inside the published zip
  // with the floor and file hashes while keeping the same version.
  writeFileSync(
    path.join(ROOT, 'capacitor-web', BUNDLE_MANIFEST),
    `${JSON.stringify(
      { version: bundleVersionFor({ root: ROOT, dir: path.join(ROOT, 'capacitor-web') }) },
      null,
      2
    )}\n`
  );

  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'check-native-budget.mjs')], {
    cwd: ROOT,
    stdio: 'inherit',
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`native build: ${error.message}`);
    process.exit(1);
  });
}
