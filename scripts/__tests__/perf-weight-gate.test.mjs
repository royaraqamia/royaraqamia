import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Issue #2071: the pull-request gate reads the build; the origin is audited. */
const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

describe('the live weight gate is a scheduled audit', () => {
  const quality = read('.github/workflows/code-quality.yml');
  const audit = read('.github/workflows/perf-weight-audit.yml');
  const budget = JSON.parse(read('perf/budget.json'));

  it('leaves perf:check as the weight gate on pull requests', () => {
    expect(quality).toContain('run: npm run perf:check');
    expect(quality).not.toContain('npm run perf:weight');
    expect(quality).not.toContain('Surface weight budget');
  });

  it('runs the live measurement on a schedule, never on a pull request', () => {
    expect(audit).toMatch(/^\s*- cron: '41 4 \* \* \*'$/m);
    expect(audit).toContain('workflow_dispatch:');
    expect(audit).not.toContain('pull_request:');
    expect(audit).toContain('issues: write');
    expect(audit).toContain('node scripts/perf-baseline.mjs --live --json');
    expect(audit).toContain('node scripts/perf-weight-drift.mjs');
  });

  it('records the number and reconciles one drift issue', () => {
    expect(audit).toContain('--output "$RUNNER_TEMP/live-weight-summary.json"');
    expect(audit).toContain('--markdown "$RUNNER_TEMP/live-weight-summary.md"');
    expect(audit).toContain('retention-days: 90');
    expect(audit).toContain('$GITHUB_STEP_SUMMARY');
    expect(audit).toContain('github.paginate(github.rest.issues.listForRepo');
    expect(audit).toContain("const LABEL = 'opencode:alert'");
    expect(audit).toContain('github.rest.issues.create({');
    expect(audit).toContain('github.rest.issues.createLabel(');
    expect(audit).toContain("state: 'closed'");
    expect(audit).toContain('SUMMARY_PATH');
  });

  it('prices the prerendered assistant shell in the blocking gate', () => {
    expect(budget.note).toContain('live ceiling');
    expect(budget.measure).toContain('/assistant');
    expect(budget.routes['/assistant'].jsGzipKb).toBe(268);
    expect(read('app/assistant/page.tsx')).not.toContain('force-dynamic');
    expect(read('app/assistant/page.tsx')).toContain('prerendered');
  });

  it('records the decision in an ADR', () => {
    const adr = read('docs/adr/0240-the-live-weight-check-is-an-audit-not-a-gate.md');
    expect(adr).toContain('## Decision');
    expect(adr).toContain('perf-weight-audit.yml');
    expect(adr).toContain('no longer fails on deployed weight');
  });

  it('prices every matrix document from the branch build before the runtime gate (#2248)', () => {
    const runner = read('scripts/perf-runtime-ci.mjs');
    const quality = read('.github/workflows/code-quality.yml');

    expect(quality).toContain('npm run perf:runtime:ci');
    expect(runner).toContain("'perf-baseline.mjs'");
    expect(runner).toContain("'--live'");
    expect(runner).toContain("'--check'");
    expect(runner).toContain("'--origin'");
    expect(runner).toContain('ORIGIN');
    expect(budget.note).toContain('perf-runtime-ci.mjs');
  });
});
