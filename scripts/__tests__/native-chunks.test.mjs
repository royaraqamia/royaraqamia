import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The native target compiles every document in one Vite build into one shared
 * `capacitor-web/assets/` directory, then `scripts/native-build.mjs` moves each
 * emitted `<entry>/index.html` to its route directory.
 *
 * The per-document builds duplicated shared lazy chunks (the assistant panel,
 * PDF viewer, markdown and syntax highlighting) once per document — about 17 MB
 * of gzip — which pushed the release APK past Supabase Storage's 50 MB free-plan
 * upload limit. The layout is the fix, so it is pinned here; the build itself
 * runs in CI with the budget gate.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const vite = readFileSync(join(ROOT, 'vite.native.config.ts'), 'utf8');
const builder = readFileSync(join(ROOT, 'scripts/native-build.mjs'), 'utf8');

describe('the bundled target shares one asset directory (#2512)', () => {
  it('builds all documents in one Vite build at the bundle root', () => {
    expect(vite).toContain("root: path.join(ROOT, 'app-native', 'entries')");
    expect(vite).toContain("base: '/'");
    expect(vite).toContain("outDir: path.join(ROOT, 'capacitor-web')");
    expect(vite).toContain('const input = Object.fromEntries(');
    expect(vite).toContain('rollupOptions: {');
    expect(vite).toContain("entryFileNames: 'assets/[name]-[hash].js'");
    expect(vite).toContain("chunkFileNames: 'assets/[name]-[hash].js'");
    expect(vite).toContain("assetFileNames: 'assets/[name]-[hash][extname]'");
    expect(vite).not.toContain('NATIVE_DOCUMENT');
  });

  it('places every emitted entry HTML at its route directory', () => {
    expect(builder).toContain('buildDocuments(ROOT)');
    expect(builder).toContain('placeDocumentHtml(ROOT, manifest)');
    expect(builder).toContain('was not emitted');
    expect(builder).toContain('emitted files outside index.html');
    expect(builder).not.toContain('for (const document of manifest.documents) buildDocument');
  });
});
