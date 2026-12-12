import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The runtime stage gets an explicit list of files, not the build tree, and
 * `next start` loads `next.config.js` before it listens. So a `require` or a
 * `readFileSync` added to the config is a file the container must also carry;
 * without it the server exits with MODULE_NOT_FOUND and `restart:
 * unless-stopped` turns that into a crash loop (#2415: the CSP module was
 * required at boot, copied nowhere, and the image published green). The
 * Dockerfile also loads the config once inside the runtime stage, which proves
 * the list is complete for the whole class, not for the reads this file parses
 * (#2426).
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** The lines of the Dockerfile's runtime stage. */
export function runtimeStage(dockerfile) {
  const lines = dockerfile.split('\n');
  const start = lines.findIndex((line) => /^FROM\s+\S+\s+AS\s+runtime\s*$/.test(line));
  if (start === -1) throw new Error('Dockerfile has no runtime stage');
  return lines.slice(start);
}

/** The paths the runtime stage copies into the image, relative to /app. */
export function runtimeSources(dockerfile) {
  return runtimeStage(dockerfile)
    .map((line) => /^COPY --from=build \/app\/(\S+) \S+$/.exec(line))
    .filter(Boolean)
    .map((match) => match[1]);
}

/** The line that loads the config inside the image, if the image still keeps one. */
export function loadsConfigInImage(dockerfile) {
  return runtimeStage(dockerfile).some((line) =>
    /^RUN\s+NEXT_PUBLIC_WHATSAPP_PHONE=\S+\s+node\s+-e\s+["']require\(['"]\.\/next\.config\.js['"]\)["']\s*$/.test(
      line
    )
  );
}

/** The files `next.config.js` requires or reads at startup, relative to /app. */
export function configReads(source) {
  const reads = new Set();
  const required = /require\(\s*['"]\.\/([^'"]+)['"]\s*\)/g;
  for (const match of source.matchAll(required)) reads.add(match[1]);
  const joined = /join\(\s*__dirname\s*,\s*((?:['"][^'"]+['"]\s*,?\s*)+)\)/g;
  for (const match of source.matchAll(joined)) {
    const parts = [...match[1].matchAll(/['"]([^'"]+)['"]/g)].map((part) => part[1]);
    reads.add(parts.join('/'));
  }
  return [...reads];
}

/** A read is satisfied by its own copy, or by a copy of a directory above it. */
export function missingReads(reads, sources) {
  return reads.filter(
    (read) =>
      !sources.some((source) => {
        const copied = source.replace(/\/$/, '');
        return read === copied || read.startsWith(`${copied}/`);
      })
  );
}

describe('the runtime image carries what next.config.js reads', () => {
  it('copies every file the config requires or reads', () => {
    const sources = runtimeSources(readFileSync(join(ROOT, 'Dockerfile'), 'utf8'));
    const reads = configReads(readFileSync(join(ROOT, 'next.config.js'), 'utf8'));

    expect(reads).toContain('shared/contracts/csp.cjs');
    expect(missingReads(reads, sources)).toEqual([]);
  });

  it('fails on a required file the runtime stage does not copy', () => {
    const reads = configReads(
      "const { buildCsp } = require('./shared/contracts/csp.cjs');\n" +
        "const version = require('./package.json').version;\n"
    );

    expect(missingReads(reads, ['package.json', 'backend/config/generated', '.next'])).toEqual([
      'shared/contracts/csp.cjs',
    ]);
  });

  it('reads a directory copy as covering the files under it', () => {
    const reads = configReads(
      "readFileSync(join(__dirname, 'backend', 'config', 'generated', 'app-version.ts'))\n"
    );

    expect(reads).toEqual(['backend/config/generated/app-version.ts']);
    expect(missingReads(reads, ['backend/config/generated'])).toEqual([]);
  });
});

describe('the image loads its own config before it can be published', () => {
  it('runs the config once inside the runtime stage', () => {
    expect(loadsConfigInImage(readFileSync(join(ROOT, 'Dockerfile'), 'utf8'))).toBe(true);
  });

  it('does not count a load that belongs to the build stage', () => {
    const dockerfile = [
      'FROM node:22-bookworm-slim AS build',
      'RUN NEXT_PUBLIC_WHATSAPP_PHONE=0 node -e "require(\'./next.config.js\')"',
      'FROM node:22-bookworm-slim AS runtime',
      'CMD ["npm", "start"]',
      '',
    ].join('\n');

    expect(loadsConfigInImage(dockerfile)).toBe(false);
  });
});
