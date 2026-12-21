import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const ROOT = fileURLToPath(new URL('.', import.meta.url));

/**
 * The isolated document renderer bundle (ADR-0297 Phase 3). It compiles only
 * the standalone renderer entry and the pure markdown/Office modules it
 * imports — never the site shell, providers, Capacitor or the React viewer —
 * into `android/fileviewer/src/main/assets/document/`, where the
 * `:fileviewer` process serves it from its intercepted virtual origin.
 */
export default defineConfig({
  root: path.join(ROOT, 'viewer-document'),
  base: './',
  publicDir: false,
  esbuild: {
    jsx: 'automatic',
    target: 'chrome111',
  },
  resolve: {
    alias: [{ find: /^@\//, replacement: `${ROOT}/` }],
  },
  build: {
    outDir: path.join(ROOT, 'android', 'fileviewer', 'src', 'main', 'assets', 'document'),
    emptyOutDir: true,
    target: 'chrome111',
    sourcemap: false,
    assetsInlineLimit: 0,
    rollupOptions: {
      input: path.join(ROOT, 'viewer-document', 'index.html'),
      output: {
        entryFileNames: 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
});
