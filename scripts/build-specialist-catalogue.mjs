#!/usr/bin/env node
/**
 * Emits the roster's static half (#2328).
 *
 * `backend/services/chat/specialist-catalogue-document.ts` is the single source:
 * it imports the three content waves and the app registry, and nothing else. A
 * build could not run it directly (the repository is TypeScript with `@/`
 * aliases), so this script bundles it with the esbuild that already ships in
 * devDependencies, imports the bundle, and writes two files:
 *
 *   public/catalogue/specialists.<hash>.json  the document, served immutable
 *   public/catalogue.json                     the pointer, served no-cache
 *
 * The hash is the content's own SHA-256 prefix, so a deploy that changes the
 * catalogue is a new URL and nothing else invalidates the old bytes. The
 * document carries no member data — `GET /api/chats/specialists` answers the
 * connected ids that the hub merges into it.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

import { build } from 'esbuild';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ENTRY = join(ROOT, 'backend', 'services', 'chat', 'specialist-catalogue-document.ts');
const OUT_DIR = join(ROOT, 'public', 'catalogue');
const MANIFEST = join(ROOT, 'public', 'catalogue.json');
const PREFIX = 'specialists';

async function loadSource() {
  const bundle = join(tmpdir(), `specialist-catalogue-${process.pid}.mjs`);
  await build({
    entryPoints: [ENTRY],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: bundle,
    alias: { '@': ROOT },
    logLevel: 'warning',
  });
  try {
    const module = await import(pathToFileURL(bundle).href);
    return module.catalogueSpecialists();
  } finally {
    rmSync(bundle, { force: true });
  }
}

const specialists = await loadSource();
if (!Array.isArray(specialists) || specialists.length === 0) {
  throw new Error('the catalogue document is empty; refusing to publish it');
}

const body = JSON.stringify(specialists);
const version = createHash('sha256').update(body).digest('hex').slice(0, 12);
const document = JSON.stringify({ version, specialists });
const path = `/catalogue/${PREFIX}.${version}.json`;

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(join(OUT_DIR, `${PREFIX}.${version}.json`), document);
writeFileSync(MANIFEST, `${JSON.stringify({ version, path })}\n`);

// A deploy does not have to carry the previous version's bytes.
for (const name of readdirSync(OUT_DIR)) {
  if (name.startsWith(`${PREFIX}.`) && name !== `${PREFIX}.${version}.json`) {
    rmSync(join(OUT_DIR, name), { force: true });
  }
}

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;
const raw = Buffer.byteLength(document);
const gz = gzipSync(Buffer.from(document)).length;
console.log(
  `specialist catalogue: ${specialists.length} entries, ${kb(raw)} raw / ${kb(gz)} gzip → ${path}`
);
if (!existsSync(MANIFEST)) throw new Error('the manifest was not written');
