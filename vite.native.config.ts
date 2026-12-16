import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type UserConfig } from 'vite';

import { injectNativeCsp, nativeCsp } from './app-native/native-csp';
import { injectNativeViewport } from './app-native/native-viewport';

/**
 * The app target (#2503, ADR-0281): the same `frontend/ui/**` tree compiled a
 * second time, as documents the APK carries, into `capacitor-web/`.
 *
 * Every document is one HTML input in a single Vite build, with its assets in
 * the shared `capacitor-web/assets/` directory. `scripts/native-build.mjs` moves
 * each emitted `<entry>/index.html` to the route directory the shell expects
 * afterwards. One build is what lets the documents share the chunks they have in
 * common: the assistant panel, the PDF viewer, the markdown/syntax-highlighting
 * chunks and their CSS were previously emitted once per document (44 copies of
 * the same bytes, ~17 MB of gzip that pushed the APK past the 50 MB storage
 * limit).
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

/** The Vite config for the app target: every document in one shared build. */
export function nativeDocumentsConfig(): UserConfig {
  const manifest = JSON.parse(
    readFileSync(path.join(ROOT, 'app-native', 'routes.json'), 'utf8')
  ) as { documents: Array<{ path: string; entry: string }> };
  const input = Object.fromEntries(
    manifest.documents.map((document) => [
      document.entry,
      path.join(ROOT, 'app-native', 'entries', document.entry, 'index.html'),
    ])
  );

  return {
    root: path.join(ROOT, 'app-native', 'entries'),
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
    // Assets are addressed from the bundle root: the shell's clean route address
    // (`/news`, `/quran/2`) is not the document's directory, and a relative
    // `./assets` would resolve beside the route instead of beside the document
    // (#2508). It is also what lets every document address the one shared asset
    // directory this build emits.
    base: '/',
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
      outDir: path.join(ROOT, 'capacitor-web'),
      // `unavailable.html` and `needs-connection.html` share this directory and
      // are not this build's to delete; `native-build.mjs` cleans it first.
      emptyOutDir: false,
      target: NATIVE_TARGET,
      // No source maps in the bundle (#2505): a release WebView has no
      // inspector (`webContentsDebuggingEnabled` is false in production), and
      // the crash reports the owner reads are the shell's Kotlin ones.
      sourcemap: false,
      rollupOptions: {
        input,
        output: {
          entryFileNames: 'assets/[name]-[hash].js',
          chunkFileNames: 'assets/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash][extname]',
        },
      },
    },
  };
}

export default defineConfig(nativeDocumentsConfig());
