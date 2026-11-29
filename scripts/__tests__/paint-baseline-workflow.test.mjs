import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The paint gate's two halves live in one workflow (#2021). `E2E: Offline`
 * measures on the runner that enforces the gate and uploads the numbers; only
 * a scheduled run of that workflow may fold them into the committed floor.
 * A pull request reads the floor and never moves it.
 */

const workflow = readFileSync(resolve(process.cwd(), '.github/workflows/e2e-offline.yml'), 'utf8');
const lines = workflow.split('\n');
const start = lines.indexOf('  record-baseline:');
const next = lines.findIndex((line, i) => i > start && /^  [a-z][a-z0-9-]*:$/.test(line));
const recorder = lines.slice(start, next === -1 ? undefined : next).join('\n');
const budget = JSON.parse(readFileSync(resolve(process.cwd(), 'perf/paint-budget.json'), 'utf8'));
const baseline = JSON.parse(
  readFileSync(resolve(process.cwd(), 'perf/paint-baseline.json'), 'utf8')
);

describe('the paint baseline recorder', () => {
  it('is gated to the scheduled main run, never a pull request', () => {
    expect(start).toBeGreaterThan(-1);
    expect(recorder).toContain("if: github.event_name == 'schedule'");
    expect(recorder).not.toMatch(/github\.event_name == 'pull_request'/);
    expect(workflow).toMatch(/^  schedule:$/m);
  });

  it('downloads the paint-measurements artifact before folding it in', () => {
    expect(recorder).toMatch(/uses: actions\/download-artifact@[0-9a-f]{40}/);
    expect(recorder).toContain('name: paint-measurements');
    expect(recorder).toContain(
      'run: npm run perf:paint -- --from node_modules/.playwright/paint-measurements.json'
    );
  });

  it('fails on a missing measurement artifact instead of passing silently', () => {
    expect(recorder).toContain('The measurement artifact is required');
    expect(recorder).toContain('if [ ! -f node_modules/.playwright/paint-measurements.json ]');
    expect(recorder).toContain('exit 1');
  });

  it('measures with PAINT_E2E on the runner that records the floor', () => {
    expect(workflow).toContain("PAINT_E2E: '1'");
    expect(workflow).toContain('PAINT_E2E_OUT: node_modules/.playwright/paint-measurements.json');
    expect(workflow).toContain('name: paint-measurements');
  });

  it('commits a recorded floor with one row per web surface', () => {
    expect(typeof baseline.recorded).toBe('string');
    expect(baseline.recorded).not.toBeNull();
    for (const surface of budget.surfaces.filter((row) => (row.platform ?? 'web') === 'web')) {
      expect(baseline.surfaces[surface.id], surface.id).toBeDefined();
      expect(baseline.surfaces[surface.id].cold).not.toBeNull();
      expect(baseline.surfaces[surface.id].warm).not.toBeNull();
    }
  });

  it('keeps the runner samples behind the floor', () => {
    expect(Array.isArray(baseline.samples)).toBe(true);
    expect(baseline.samples.length).toBeGreaterThan(0);
    for (const sample of baseline.samples) {
      expect(typeof sample.recorded).toBe('string');
    }
  });
});
