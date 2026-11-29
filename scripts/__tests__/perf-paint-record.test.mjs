import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The recorder turns runner artifacts into the committed floor (#2021). A
 * single runner sample moves by more than the gate's tolerance, so the floor
 * has to be a statistic of the recent window, with those samples kept.
 */

const ROOT = resolve(process.cwd());
const SCRIPT = join(ROOT, 'scripts', 'perf-paint.mjs');

function sandbox() {
  const dir = mkdtempSync(join(tmpdir(), 'perf-paint-'));
  mkdirSync(join(dir, 'scripts'), { recursive: true });
  mkdirSync(join(dir, 'perf'), { recursive: true });
  mkdirSync(join(dir, 'node_modules', '.playwright'), { recursive: true });
  copyFileSync(SCRIPT, join(dir, 'scripts', 'perf-paint.mjs'));
  copyFileSync(join(ROOT, 'perf', 'paint-budget.json'), join(dir, 'perf', 'paint-budget.json'));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

function measurement(surfaces, recorded) {
  return JSON.stringify({ version: 1, recorded, surfaces, report: [] }, null, 2);
}

function habitflow(warm) {
  return { habitflow: { cold: 900, warm, tap: null } };
}

function quran(warm) {
  return { quran: { cold: 900, warm, tap: null } };
}

function record(dir, file, body) {
  const path = join(dir, 'node_modules', '.playwright', `${file}.json`);
  writeFileSync(path, body, 'utf8');
  return spawnSync(process.execPath, [join(dir, 'scripts', 'perf-paint.mjs'), '--from', path], {
    encoding: 'utf8',
  });
}

function baseline(dir) {
  return JSON.parse(readFileSync(join(dir, 'perf', 'paint-baseline.json'), 'utf8'));
}

describe('perf:paint --from', () => {
  it('fails when the measurement file is missing', () => {
    const { dir, cleanup } = sandbox();
    try {
      const result = spawnSync(
        process.execPath,
        [join(dir, 'scripts', 'perf-paint.mjs'), '--from', 'node_modules/.playwright/absent.json'],
        { encoding: 'utf8' }
      );
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('does not exist');
    } finally {
      cleanup();
    }
  });

  it('fails when the file carries no complete measurement', () => {
    const { dir, cleanup } = sandbox();
    try {
      const result = record(dir, 'empty', measurement({}, '2026-11-29'));
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('no complete measurement');
    } finally {
      cleanup();
    }
  });

  it('records the upper decile of the recent runner samples', () => {
    const { dir, cleanup } = sandbox();
    try {
      for (const [file, warm, day] of [
        ['one', 120, '2026-11-27'],
        ['two', 150, '2026-11-28'],
        ['three', 180, '2026-11-29'],
      ]) {
        expect(record(dir, file, measurement(habitflow(warm), day)).status).toBe(0);
      }

      const file = baseline(dir);
      expect(file.recorded).toBe('2026-11-29');
      expect(file.surfaces.habitflow.warm).toBe(180);
      expect(file.samples).toHaveLength(3);
      expect(file.samples.map((sample) => sample.recorded)).toEqual([
        '2026-11-27',
        '2026-11-28',
        '2026-11-29',
      ]);
    } finally {
      cleanup();
    }
  });

  it('keeps the latest ten samples and preserves a surface a run could not measure', () => {
    const { dir, cleanup } = sandbox();
    try {
      for (let index = 1; index <= 10; index += 1) {
        const day = `2026-11-${String(index).padStart(2, '0')}`;
        const surfaces = { ...habitflow(100 + index), ...quran(100 + index) };
        expect(record(dir, `sample-${index}`, measurement(surfaces, day)).status).toBe(0);
      }
      // A run without the account secrets cannot measure the owned surface.
      // Its earlier samples still hold the floor, and the oldest sample ages out.
      expect(record(dir, 'sample-11', measurement(quran(200), '2026-11-11')).status).toBe(0);
      const file = baseline(dir);
      expect(file.recorded).toBe('2026-11-11');
      expect(file.samples).toHaveLength(10);
      expect(file.samples[0].recorded).toBe('2026-11-02');
      expect(file.samples[9].surfaces.habitflow).toBeUndefined();
      expect(file.surfaces.habitflow.warm).toBeGreaterThanOrEqual(109);
    } finally {
      cleanup();
    }
  });
});
