import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { formatMarkdown, summarizeDrift } from '../perf-weight-drift.mjs';

const SCRIPT = join(import.meta.dirname, '..', 'perf-weight-drift.mjs');
const KB = 1024;

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'perf-weight-drift-'));
  return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

function report(routes, failures = []) {
  return { origin: 'https://royaraqamia.com', routes, failures };
}

function measured(route, jsBytes, extra = {}) {
  return {
    route,
    surface: 'audit',
    finalUrl: `https://royaraqamia.com${route}`,
    budgetRoute: null,
    summary: { js: { raw: jsBytes, gzip: jsBytes, count: 1 } },
    ...extra,
  };
}

describe('perf-weight-drift', () => {
  it('prices a live measurement with the same budget rule as perf:check', () => {
    const summary = summarizeDrift(report([measured('/assistant', 274433)]), {
      default: { jsGzipKb: 260 },
      routes: { '/assistant': { jsGzipKb: 268 } },
    });
    expect(summary.ok).toBe(false);
    expect(summary.drift).toEqual(['/assistant']);
    expect(summary.rows[0]).toMatchObject({
      route: '/assistant',
      jsGzipKb: 268.001,
      budgetKb: 268,
      headroomKb: -0.001,
      over: true,
    });
    expect(summary.rows[0].violations[0].metric).toBe('jsGzipKb');
  });

  it('prices a redirect against the document it actually served', () => {
    const summary = summarizeDrift(
      report([measured('/verify/[code]', 300 * KB, { budgetRoute: '/verify/invalid' })]),
      { routes: { '/verify/[code]': { jsGzipKb: 1 }, '/verify/invalid': { jsGzipKb: 297 } } }
    );
    expect(summary.rows[0].priced).toBe('/verify/invalid');
    expect(summary.rows[0].budgetKb).toBe(297);
    expect(summary.ok).toBe(false);
  });

  it('expands a dynamic budget key through the surface samples', () => {
    const summary = summarizeDrift(
      report([measured('/quran/1', 250 * KB)]),
      { routes: { '/quran/[surah]': { jsGzipKb: 260 } } },
      { '/quran/[surah]': ['/quran/1', '/quran/2'] }
    );
    expect(summary.rows[0].budgetKb).toBe(260);
    expect(summary.ok).toBe(true);
  });

  it('reports a route that could not be priced as drift', () => {
    const summary = summarizeDrift(
      report([], [{ route: '/mcp/apps', surface: 'mcp-apps', message: '503 for /mcp/apps' }]),
      {}
    );
    expect(summary.drift).toEqual(['/mcp/apps']);
    expect(summary.rows[0]).toMatchObject({ over: true, error: '503 for /mcp/apps' });
  });

  it('renders a table with headroom, verdicts and escaped errors', () => {
    const summary = summarizeDrift(
      report(
        [measured('/', 250 * KB), measured('/assistant', 274433)],
        [{ route: '/broken', surface: 'x', message: '404 | C:\\temp\\gone' }]
      ),
      { default: { jsGzipKb: 260 }, routes: { '/assistant': { jsGzipKb: 268 } } }
    );
    const table = formatMarkdown(summary);
    expect(table).toContain('| `/` | 250.0 KB | 260 | +10.0 KB | OK |');
    expect(table).toContain('jsGzipKb 268.0/268');
    expect(table).toContain('404 \\| C:\\\\temp\\\\gone');
  });
});

describe('perf-weight-drift CLI', () => {
  it('writes the audit record and exits 0 even when a route is over budget', () => {
    const { root, cleanup } = fixture();
    try {
      writeFileSync(
        join(root, 'report.json'),
        JSON.stringify(report([measured('/assistant', 274433)]))
      );
      writeFileSync(join(root, 'budget.json'), '{"routes":{"/assistant":{"jsGzipKb":268}}}');
      writeFileSync(join(root, 'surfaces.json'), '{"weightSamples":{}}');

      const result = spawnSync(
        process.execPath,
        [
          SCRIPT,
          '--report',
          join(root, 'report.json'),
          '--budget',
          join(root, 'budget.json'),
          '--surfaces',
          join(root, 'surfaces.json'),
          '--output',
          join(root, 'summary.json'),
          '--markdown',
          join(root, 'summary.md'),
        ],
        { encoding: 'utf8' }
      );
      expect(result.status).toBe(0);
      const summary = JSON.parse(readFileSync(join(root, 'summary.json'), 'utf8'));
      expect(summary.ok).toBe(false);
      expect(summary.drift).toEqual(['/assistant']);
      expect(readFileSync(join(root, 'summary.md'), 'utf8')).toContain('| Route | JS gzip');
    } finally {
      cleanup();
    }
  });

  it('accepts a BOM and emits one JSON document in --json mode', () => {
    const { root, cleanup } = fixture();
    try {
      writeFileSync(
        join(root, 'report.json'),
        `\uFEFF${JSON.stringify(report([measured('/assistant', 274433)]))}`
      );
      writeFileSync(join(root, 'budget.json'), '{"routes":{"/assistant":{"jsGzipKb":268}}}');
      writeFileSync(join(root, 'surfaces.json'), '{"weightSamples":{}}');

      const result = spawnSync(
        process.execPath,
        [
          SCRIPT,
          '--report',
          join(root, 'report.json'),
          '--budget',
          join(root, 'budget.json'),
          '--surfaces',
          join(root, 'surfaces.json'),
          '--json',
        ],
        { encoding: 'utf8' }
      );
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout).drift).toEqual(['/assistant']);
    } finally {
      cleanup();
    }
  });

  it('reads the UTF-16LE report a PowerShell redirect writes', () => {
    const { root, cleanup } = fixture();
    try {
      const reportFile = join(root, 'report.json');
      writeFileSync(
        reportFile,
        Buffer.concat([
          Buffer.from([0xff, 0xfe]),
          Buffer.from(JSON.stringify(report([measured('/assistant', 274433)])), 'utf16le'),
        ])
      );
      writeFileSync(join(root, 'budget.json'), '{"routes":{"/assistant":{"jsGzipKb":268}}}');
      writeFileSync(join(root, 'surfaces.json'), '{"weightSamples":{}}');

      const result = spawnSync(
        process.execPath,
        [
          SCRIPT,
          '--report',
          reportFile,
          '--budget',
          join(root, 'budget.json'),
          '--surfaces',
          join(root, 'surfaces.json'),
          '--json',
        ],
        { encoding: 'utf8' }
      );
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout).drift).toEqual(['/assistant']);
    } finally {
      cleanup();
    }
  });

  it('refuses to price without a report', () => {
    const result = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('--report');
  });
});
