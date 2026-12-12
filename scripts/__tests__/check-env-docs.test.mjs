import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

import { envReads, exampleKeys, isScanned, main, readmeKeys, scan } from '../check-env-docs.mjs';

const tempDirs = [];

/** A throwaway tree holding `files` as `{ path: contents }`. Returns its root. */
function tree(files = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'env-docs-'));
  tempDirs.push(dir);
  for (const [name, contents] of Object.entries(files)) {
    const file = join(dir, name);
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, contents);
  }
  return dir;
}

const readme = (...keys) =>
  [
    '# Environment',
    '',
    '| Key | Description |',
    '| --- | --- |',
    ...keys.map((k) => `| \`${k}\` | x |`),
    '',
  ].join('\n');

afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

describe('envReads', () => {
  it('collects process.env reads with their line numbers', () => {
    expect(envReads('const a = process.env.FIRST;\n\nprocess.env.SECOND ?? 1;')).toEqual([
      { key: 'FIRST', line: 1 },
      { key: 'SECOND', line: 3 },
    ]);
  });

  it('does not count a key a comment talks about', () => {
    expect(
      envReads('// process.env.GONE is gone\n * process.env.GONE\n/* process.env.GONE */')
    ).toEqual([]);
  });
});

describe('isScanned', () => {
  it('covers the app, the config and the build file, and skips tests', () => {
    expect(isScanned('app/page.tsx')).toBe(true);
    expect(isScanned('backend/config/env.ts')).toBe(true);
    expect(isScanned('frontend/shared/constants.ts')).toBe(true);
    expect(isScanned('shared/contracts/x.ts')).toBe(true);
    expect(isScanned('proxy.ts')).toBe(true);
    expect(isScanned('next.config.js')).toBe(true);
    expect(isScanned('app/__tests__/page.test.tsx')).toBe(false);
    expect(isScanned('backend/config/generated/app-version.ts')).toBe(false);
    expect(isScanned('docs/architecture.md')).toBe(false);
  });
});

describe('exampleKeys and readmeKeys', () => {
  it('read the same rows the gate compares', () => {
    expect([...exampleKeys('A=1\n# B=2\nC=\n')]).toEqual(['A', 'C']);
    expect([...readmeKeys('| `A` | x |\n| --- | --- |\n| `B` | y |')]).toEqual(['A', 'B']);
  });
});

describe('scan', () => {
  it('maps each key to the lines that read it', () => {
    const dir = tree({
      'app/x.ts': 'process.env.A\n',
      'backend/y.ts': 'const b = process.env.B;\nprocess.env.A;\n',
      'app/__tests__/x.test.ts': 'process.env.SECRET\n',
    });

    const reads = scan(['app/x.ts', 'backend/y.ts', 'app/__tests__/x.test.ts'], dir);

    expect([...reads.keys()].sort()).toEqual(['A', 'B']);
    expect(reads.get('A')).toEqual([
      { file: 'app/x.ts', line: 1 },
      { file: 'backend/y.ts', line: 2 },
    ]);
  });
});

describe('main', () => {
  const run = (dir, files) => {
    const lines = [];
    const code = main({
      cwd: dir,
      files,
      log: (line) => lines.push(line),
      error: (line) => lines.push(line),
    });
    return { code, output: lines.join('\n') };
  };

  it('passes when every read key is in example.env and the README table', () => {
    const dir = tree({
      'example.env': 'DOCUMENTED=\n',
      'README.md': readme('DOCUMENTED'),
      'app/x.ts': 'process.env.DOCUMENTED\n',
    });

    expect(run(dir, ['app/x.ts'])).toEqual({
      code: 0,
      output: expect.stringContaining('read by app code are in both'),
    });
  });

  it('fails when a read key has no example.env row', () => {
    const dir = tree({
      'example.env': '',
      'README.md': readme(),
      'app/x.ts': 'process.env.UNDOCUMENTED\n',
    });

    const { code, output } = run(dir, ['app/x.ts']);

    expect(code).toBe(1);
    expect(output).toContain('missing from example.env');
    expect(output).toContain('app/x.ts:1');
  });

  it('fails when a read key has no README row', () => {
    const dir = tree({
      'example.env': 'HALF=\n',
      'README.md': readme(),
      'app/x.ts': 'process.env.HALF\n',
    });

    const { code, output } = run(dir, ['app/x.ts']);

    expect(code).toBe(1);
    expect(output).toContain('missing from the README environment table');
  });

  it('exempts the keys the platform injects', () => {
    const dir = tree({
      'example.env': '',
      'README.md': readme(),
      'app/x.ts': 'process.env.NODE_ENV\nprocess.env.VERCEL_ENV\nprocess.env.RENDER\n',
    });

    expect(run(dir, ['app/x.ts']).code).toBe(0);
  });

  it('still fails when example.env and the README table drift apart', () => {
    const dir = tree({
      'example.env': 'ONLY_TEMPLATE=\n',
      'README.md': readme('ONLY_README'),
    });

    const { code, output } = run(dir, []);

    expect(code).toBe(1);
    expect(output).toContain('example.env but missing from the README');
    expect(output).toContain('README environment table but missing from example.env');
  });
});
