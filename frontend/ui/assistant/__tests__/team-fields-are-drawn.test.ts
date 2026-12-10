import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * Every field the roster contract ships is drawn (#2328).
 *
 * The hub's payload is per-open and unpriceable by any bundle budget, so a
 * field no card reads is pure cost: `suggestedAsks` travelled on all 215
 * entries — 38% of the roster's raw bytes — for a first screen the product
 * removed. This test is the guard the fix promised: a field may not exist on
 * `TeamSpecialist` unless a component in `frontend/ui/assistant` reads it.
 *
 * Add the drawn field and its reader in the same change, or leave it in the
 * catalogue for the turn and out of the hub's answer.
 */

const here = dirname(fileURLToPath(import.meta.url));
const contractPath = resolve(here, '../../../../shared/contracts/team.ts');
const assistantDir = resolve(here, '..');

function drawnSource(dir: string): string {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        return entry.name === '__tests__' || entry.name === 'node_modules'
          ? []
          : [drawnSource(path)];
      }
      if (!/\.tsx?$/.test(entry.name) || /\.test\.tsx?$/.test(entry.name)) return [];
      return [readFileSync(path, 'utf8')];
    })
    .join('\n');
}

function contractFields(source: string, name: string): string[] {
  const block = new RegExp(
    `export interface ${name}(?: extends [^{]+)? \\{([\\s\\S]*?)\\n\\}`
  ).exec(source);
  const body = block?.[1];
  if (body === undefined) throw new Error(`${name} is not declared in shared/contracts/team.ts`);
  return [...body.matchAll(/^ {2}([A-Za-z][A-Za-z0-9]*)\??:/gm)].map((match) => match[1] ?? '');
}

describe('the roster contract', () => {
  const contract = readFileSync(contractPath, 'utf8');
  // The drawn entry is the catalogue entry plus the member's app state, so a
  // field added to either one is a field the hub pays for.
  const fields = [
    ...new Set([
      ...contractFields(contract, 'TeamCatalogueEntry'),
      ...contractFields(contract, 'TeamSpecialist'),
    ]),
  ];
  const drawn = drawnSource(assistantDir);

  it('declares fields at all, so the scan cannot pass on an empty list', () => {
    expect(fields.length).toBeGreaterThanOrEqual(6);
    expect(fields).toContain('requiredApps');
    expect(fields).toContain('nameAr');
  });

  it('ships no field the hub does not draw', () => {
    const unread = fields.filter((field) => !new RegExp(`\\b${field}\\b`).test(drawn));
    expect(unread).toEqual([]);
  });
});
