import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { EXEMPT, scanDocs } from '../check-doc-commands.mjs';

/**
 * The doc-reference gate (issue #1858): a document may name a command that
 * runs, or one recorded in `EXEMPT` with its reason. A placeholder is not a
 * command, and the real docs tree has to be clean under the rule.
 */
const created = [];

async function docsWith(files) {
  const dir = await mkdtemp(join(tmpdir(), 'roy-doc-commands-'));
  created.push(dir);
  for (const [name, body] of Object.entries(files)) {
    const full = join(dir, name);
    await mkdir(join(full, '..'), { recursive: true });
    await writeFile(full, body, 'utf8');
  }
  return dir;
}

afterEach(async () => {
  await Promise.all(created.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const scan = (dir, scripts = new Set(['check:tools']), exempt = EXEMPT) =>
  scanDocs({ dir, scripts, exempt, root: dir });

describe('check:doc-commands', () => {
  it('accepts a command package.json defines', async () => {
    const dir = await docsWith({ 'a.md': 'Run `npm run check:tools` first.\n' });
    expect(scan(dir)).toEqual([]);
  });

  it('flags a command package.json does not define', async () => {
    const dir = await docsWith({ 'a.md': 'Run `npm run check:tools` or `npm run ghost`. \n' });
    expect(scan(dir)).toEqual([{ file: 'a.md', line: 1, name: 'ghost' }]);
  });

  it('accepts a recorded exemption and rejects the same command unrecorded', async () => {
    const dir = await docsWith({ 'a.md': 'Historical: `npm run android:drill`.\n' });
    expect(scan(dir)).toEqual([]);
    expect(scan(dir, new Set(['check:tools']), {})).toEqual([
      { file: 'a.md', line: 1, name: 'android:drill' },
    ]);
  });

  it('reads every Markdown file below the directory, including nested ones', async () => {
    const dir = await docsWith({
      'top.md': 'ok\n',
      'nested/deep/ref.md': '`npm run ghost`\n',
      'nested/ignored.txt': '`npm run ghost`\n',
    });
    expect(scan(dir)).toEqual([{ file: join('nested', 'deep', 'ref.md'), line: 1, name: 'ghost' }]);
  });

  it('skips a placeholder such as npm run check:<name>', async () => {
    const dir = await docsWith({ 'a.md': 'A placeholder: `npm run check:<name>`.\n' });
    expect(scan(dir)).toEqual([]);
  });

  it('is green on the real docs tree', () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8'));
    expect(scanDocs({ scripts: new Set(Object.keys(pkg.scripts)) })).toEqual([]);
  });
});
