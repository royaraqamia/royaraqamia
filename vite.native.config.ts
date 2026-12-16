import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type UserConfig } from 'vite';

import { injectNativeCsp, nativeCsp, nativeDocumentBase } from './app-native/native-csp';
import { injectNativeViewport } from './app-native/native-viewport';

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

/**
 * The `NEXT_PUBLIC_*` values Next inlines into every client bundle, inlined here
 * for the same reason: the site's modules read `process.env`, and the WebView
 * has no `process`.
 *
 * They are public by definition — the anon key the browser already carries and
 * the origins it already talks to — so a build without them is a build whose
 * reads cannot answer, not a leak. Everything else stays out by omission.
 */
function publicEnv(): Record<string, string> {
  const names = [
    'NEXT_PUBLIC_SITE_URL',
    'NEXT_PUBLIC_SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
    'NEXT_PUBLIC_VAPID_PUBLIC_KEY',
    'NEXT_PUBLIC_TURNSTILE_SITE_KEY',
    'NEXT_PUBLIC_WHATSAPP_PHONE',
    'NEXT_PUBLIC_SENTRY_DSN',
  ];
  const defined: Record<string, string> = { 'process.env': '({})' };
  for (const name of names)
    defined[`process.env.${name}`] = JSON.stringify(process.env[name] ?? '');
  return defined;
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
    plugins: [
      {
        // The bundle's document has no response headers to carry a policy
        // (#2508), so its own CSP rides a meta tag derived from the site's
        // `buildCsp` with both origins named (ADR-0281).
        name: 'native-csp',
        transformIndexHtml(html) {
          return injectNativeCsp(injectNativeViewport(html), nativeCsp(siteOrigin()));
        },
      },
    ],
    // Assets are addressed from the document's own directory, absolutely: the
    // shell's clean route address (`/news`, `/quran/2`) is not the document's
    // directory, so a relative `./assets` would resolve beside the route
    // instead of beside the document (#2508).
    base: nativeDocumentBase(routePath),
    publicDir: false,
    define: {
      __NATIVE_SITE_ORIGIN__: JSON.stringify(siteOrigin()),
      ...publicEnv(),
    },
    esbuild: {
      jsx: 'automatic',
      target: NATIVE_TARGET,
    },
    resolve: {
      alias: [
        { find: /^@\//, replacement: `${ROOT}/` },
        // Next's client APIs, answered by the app target's own shims (#2504):
        // there is no App Router, no server image optimiser and no Next loader
        // in the WebView. The rules and the reasons live with the shims.
        {
          find: /^next\/link$/,
          replacement: path.join(ROOT, 'app-native', 'shims', 'next-link.tsx'),
        },
        {
          find: /^next\/dynamic$/,
          replacement: path.join(ROOT, 'app-native', 'shims', 'next-dynamic.tsx'),
        },
        {
          find: /^next\/image$/,
          replacement: path.join(ROOT, 'app-native', 'shims', 'next-image.tsx'),
        },
        {
          find: /^next\/navigation$/,
          replacement: path.join(ROOT, 'app-native', 'shims', 'next-navigation.ts'),
        },
      ],
    },
    build: {
      outDir: path.join(ROOT, documentOutDir(routePath)),
      // `unavailable.html` (the WebView's own error page) shares this directory
      // and is not this build's to delete.
      emptyOutDir: false,
      target: NATIVE_TARGET,
      // No source maps in the bundle (#2505). Every document compiles the whole
      // provider stack again, so a map is ~80% of the bytes an APK would carry
      // for a debugging aid nothing on the phone reads: a release WebView has no
      // inspector (`webContentsDebuggingEnabled` is false in production), and
      // the crash reports the owner reads are the shell's Kotlin ones. Phase 2
      // recorded them and deferred the decision; the fourteen documents phase 3
      // adds are what made it: maps alone were 107 MB of a 128 MB bundle.
      sourcemap: false,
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
