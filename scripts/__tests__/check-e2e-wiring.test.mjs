import { describe, expect, it } from 'vitest';

import { matchesGlob, parseOfflineStep, parseSpecFlags, validate } from '../check-e2e-wiring.mjs';

const SOURCE = "const ENABLED = process.env.A_E2E === '1';\n";

function workflow({
  paths = ['frontend/api/notes/**', 'e2e/a.spec.ts'],
  env = { A_E2E: "${{ secrets.E2E_TEST_EMAIL != '' && '1' || '0' }}" },
  run = [
    'set -euo pipefail',
    'mapfile -t specs < <(node scripts/check-e2e-wiring.mjs --specs)',
    'npx playwright test "${specs[@]}" --project=existing-tests',
  ],
} = {}) {
  const isBlock = run.length > 1;
  const runLines = isBlock
    ? ['        run: |', ...run.map((line) => `          ${line}`)]
    : [`        run: ${run[0]}`];
  const envLines = Object.entries(env).map(([key, value]) => `          ${key}: ${value}`);
  return [
    'name: test',
    'on:',
    '  pull_request:',
    '    paths:',
    ...paths.map((path) => `      - '${path}'`),
    'jobs:',
    '  offline:',
    '    steps:',
    '      - name: Offline suite',
    ...runLines,
    '        env:',
    ...envLines,
    '      - name: Upload failure artifacts',
    '        if: failure()',
    '',
  ].join('\n');
}

function manifest(overrides = {}) {
  return {
    schemaVersion: 1,
    specs: [
      {
        spec: 'e2e/a.spec.ts',
        env: 'A_E2E',
        sources: ['frontend/api/notes/**'],
      },
    ],
    excluded: [{ spec: 'e2e/excluded.spec.ts', reason: 'documented exclusion' }],
    ...overrides,
  };
}

const specFiles = ['e2e/a.spec.ts', 'e2e/excluded.spec.ts'];
const trackedFiles = ['e2e/a.spec.ts', 'e2e/excluded.spec.ts', 'frontend/api/notes/pull.ts'];
const readSpec = (spec) => (spec === 'e2e/a.spec.ts' ? SOURCE : '');

const check = ({ manifest: m = manifest(), workflow: w = workflow() } = {}) =>
  validate({ manifest: m, workflow: w, specFiles, readSpec, trackedFiles });

describe('offline E2E wiring check', () => {
  it('accepts a manifest whose specs, env flags, paths and invocation agree', () => {
    expect(check()).toEqual([]);
  });

  it('accepts an explicit invocation that lists every manifest spec', () => {
    const w = workflow({
      run: ['npx playwright test e2e/a.spec.ts --project=existing-tests'],
    });
    expect(check({ workflow: w })).toEqual([]);
  });

  it('fails a spec that is neither wired nor excluded with a reason', () => {
    const m = manifest({ excluded: [] });
    expect(check({ manifest: m })).toEqual([
      'e2e/offline-suite.json: "e2e/excluded.spec.ts" is neither in the offline manifest nor excluded with a reason',
    ]);
  });

  it('fails a paths entry that matches no tracked file', () => {
    const w = workflow({
      paths: ['frontend/api/notes/**', 'e2e/a.spec.ts', 'e2e/blogpress-offline.spec.ts'],
    });
    expect(check({ workflow: w })).toEqual([
      '.github/workflows/e2e-offline.yml: paths entry "e2e/blogpress-offline.spec.ts" matches no tracked file',
    ]);
  });

  it('fails a manifest source glob the workflow paths filter does not list', () => {
    const m = manifest({
      specs: [
        {
          spec: 'e2e/a.spec.ts',
          env: 'A_E2E',
          sources: ['frontend/api/notes/**', 'frontend/api/linksnap/**'],
        },
      ],
    });
    expect(check({ manifest: m })).toEqual([
      '.github/workflows/e2e-offline.yml: paths filter does not list "frontend/api/linksnap/**" (source of "e2e/a.spec.ts")',
    ]);
  });

  it('fails a spec path missing from the workflow paths filter', () => {
    const w = workflow({ paths: ['frontend/api/notes/**'] });
    expect(check({ workflow: w })).toEqual([
      '.github/workflows/e2e-offline.yml: paths filter does not list "e2e/a.spec.ts"',
    ]);
  });

  it('fails a workflow env block missing or disabling the flag the spec reads', () => {
    const missing = workflow({
      env: { NEXT_PUBLIC_WHATSAPP_PHONE: "'1'" },
    });
    expect(check({ workflow: missing })).toEqual([
      '.github/workflows/e2e-offline.yml: env block lacks "A_E2E", required by "e2e/a.spec.ts"',
    ]);

    const disabled = workflow({ env: { A_E2E: "'0'" } });
    expect(check({ workflow: disabled })).toEqual([
      '.github/workflows/e2e-offline.yml: env "A_E2E" is set to \'0\', which never enables "e2e/a.spec.ts"',
    ]);
  });

  it('fails a manifest env flag that contradicts the flag the spec reads', () => {
    const m = manifest({
      specs: [{ spec: 'e2e/a.spec.ts', env: 'B_E2E', sources: ['frontend/api/notes/**'] }],
    });
    expect(check({ manifest: m })).toEqual([
      'e2e/offline-suite.json: "e2e/a.spec.ts" declares env flag "B_E2E" but reads A_E2E',
      '.github/workflows/e2e-offline.yml: env block lacks "B_E2E", required by "e2e/a.spec.ts"',
      '.github/workflows/e2e-offline.yml: env sets "A_E2E" but no wired spec reads it',
    ]);
  });

  it('fails an explicit invocation that omits a manifest spec', () => {
    const w = workflow({ run: ['npx playwright test --project=existing-tests'] });
    expect(check({ workflow: w })).toEqual([
      '.github/workflows/e2e-offline.yml: Playwright invocation omits manifest spec "e2e/a.spec.ts"',
    ]);
  });

  it('fails an excluded row without a reason and a spec listed twice', () => {
    const noReason = manifest({
      excluded: [{ spec: 'e2e/excluded.spec.ts', reason: '  ' }],
    });
    expect(check({ manifest: noReason })).toEqual([
      'e2e/offline-suite.json: excluded "e2e/excluded.spec.ts" gives no reason',
    ]);

    const both = manifest({
      excluded: [{ spec: 'e2e/a.spec.ts', reason: 'also listed' }],
    });
    expect(check({ manifest: both })).toContain(
      'e2e/offline-suite.json: "e2e/a.spec.ts" is both wired and excluded'
    );
  });

  it('matches the trigger globs the suite needs against real source paths', () => {
    expect(matchesGlob('frontend/api/notes/pull.ts', 'frontend/api/notes/**')).toBe(true);
    expect(matchesGlob('frontend/api/linksnap/local-store.ts', 'frontend/api/linksnap/**')).toBe(
      true
    );
    expect(matchesGlob('frontend/api/blogpress/pull.ts', 'frontend/api/blogpress/**')).toBe(true);
    expect(
      matchesGlob('app/community/[slug]/_components/post-comments.tsx', 'app/community/**')
    ).toBe(true);
    expect(matchesGlob('frontend/api/spendtrack/pull.ts', 'frontend/api/notes/**')).toBe(false);
  });

  it('parses the step env and spec flags from real YAML shapes', () => {
    const step = parseOfflineStep(workflow());
    expect(step.env.A_E2E).toBe("${{ secrets.E2E_TEST_EMAIL != '' && '1' || '0' }}");
    expect(step.run).toContain('npx playwright test');
    expect(parseSpecFlags(SOURCE)).toEqual(['A_E2E']);
  });
});
