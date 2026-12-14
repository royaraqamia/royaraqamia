import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type UserConfig } from 'vite';

/**
 * The app target (#2503, ADR-0281): the same `frontend/ui/**` tree compiled a
 * second time, as documents the APK carries, into `capacitor-web/`.
 *
 * One document per build, chosen by `NATIVE_DOCUMENT` — the entry name in
 * `app-native/routes.json` — because each document answers a real URL path
 * (`/`, `/news`, …) and Vite's `root` is what decides where the emitted
 * `index.html` lands. `scripts/native-build.mjs` loops the manifest's documents
 * through this config.
 *
 * What the target must not do is compile a server module: there is no RSC here,
 * no Server Action and no request object. `scripts/check-native-graph.mjs` is
 * the gate that keeps an entry from reaching one.
 */

const ROOT = fileURLToPath(new URL('.', import.meta.url));

/** The WebView floor the site is already built for (`capacitor.config.ts`). */
export const NATIVE_TARGET = 'chrome111';

/** The live origin the bundle's reads address. The same value the site inlines. */
export function siteOrigin(): string {
  try {
    return new URL(process.env.NEXT_PUBLIC_SITE_URL ?? 'https://royaraqamia.com').origin;
  } catch {
    return 'https://royaraqamia.com';
  }
}

/** Where one document's files land under `capacitor-web/`. */
export function documentOutDir(routePath: string): string {
  const trimmed = routePath.replace(/^\/+|\/+$/g, '');
  return trimmed.length === 0 ? 'capacitor-web' : path.join('capacitor-web', trimmed);
}

/** The Vite config for one document of the app target. */
export function nativeDocumentConfig(entry: string, routePath: string): UserConfig {
  return {
    root: path.join(ROOT, 'app-native', 'entries', entry),
    // Assets are addressed relatively so `https://localhost/<path>/index.html`
    // resolves them beside itself, on every document.
    base: './',
    publicDir: false,
    define: {
      __NATIVE_SITE_ORIGIN__: JSON.stringify(siteOrigin()),
    },
    esbuild: {
      jsx: 'automatic',
      target: NATIVE_TARGET,
    },
    resolve: {
      alias: [{ find: /^@\//, replacement: `${ROOT}/` }],
    },
    build: {
      outDir: path.join(ROOT, documentOutDir(routePath)),
      // `unavailable.html` (the WebView's own error page) shares this directory
      // and is not this build's to delete.
      emptyOutDir: false,
      target: NATIVE_TARGET,
      sourcemap: true,
      rollupOptions: {
        output: {
          entryFileNames: 'assets/[name]-[hash].js',
          chunkFileNames: 'assets/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash][extname]',
        },
      },
    },
  };
}

const documents = (
  JSON.parse(readFileSync(path.join(ROOT, 'app-native', 'routes.json'), 'utf8')) as {
    documents: Array<{ path: string; entry: string }>;
  }
).documents;

const selected = process.env.NATIVE_DOCUMENT ?? documents[0]?.entry;
const document = documents.find((candidate) => candidate.entry === selected);

if (!document) {
  throw new Error(
    `NATIVE_DOCUMENT=${selected} names no document in app-native/routes.json (${documents
      .map((candidate) => candidate.entry)
      .join(', ')})`
  );
}

export default defineConfig(nativeDocumentConfig(document.entry, document.path));
