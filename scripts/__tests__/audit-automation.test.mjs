import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const helpers = require('../audit/github-helpers.cjs');
const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

const STALE_MS = 26 * 60 * 60 * 1000;
const maintainability = {
  name: 'Maintainability Audit',
  scheduleHourUtc: 14,
  scheduleMinuteUtc: 10,
};

describe('the audit publisher protects identifiers while redacting contact details', () => {
  it('keeps the date in a title, which is how a report is dated', () => {
    expect(helpers.redact('audit(ui-ux): a finding (2026-11-20)')).toBe(
      'audit(ui-ux): a finding (2026-11-20)'
    );
  });

  it('keeps an ISO timestamp, where a trailing word boundary would fail', () => {
    expect(helpers.redact('captured 2026-11-20T14:30:00Z from production')).toBe(
      'captured 2026-11-20T14:30:00Z from production'
    );
  });

  it('rewrites a runner-local capture path to the artifact root', () => {
    expect(helpers.redact('capture `/tmp/audit-evidence/door.json`')).toBe(
      'capture `audit-evidence/door.json`'
    );
  });

  it('keeps a dated evidence line and an openable migration filename', () => {
    const body = [
      'baseline recorded 2026-11-19 in `docs/mobile/visual-gate.json`',
      '`supabase/migrations/20261119143000_habit_reminders_use_damascus_clock.sql:40`',
    ].join('\n');
    expect(helpers.redact(body)).toBe(body);
  });

  it('still redacts email, phone, tokens and credentials', () => {
    // Assembled at runtime: a token-shaped literal in test source is itself a
    // finding for gitleaks, which scans every added line of this branch.
    const credential = 'g' + 'hp_abcdefghijklmnopqrstuvwxyz123456';
    const jwt = [
      'ey' + 'JhbGciOiJIUzI1NiJ9',
      'ey' + 'JzdWIiOiIxMjM0NTY3ODkwIn0',
      'abcdefghij',
    ].join('.');
    const redacted = helpers.redact(
      ['member@example.com', '+963968478904', credential, jwt].join(' ')
    );
    expect(redacted).toContain('[email redacted]');
    expect(redacted).toContain('[number redacted]');
    expect(redacted).toContain('[secret redacted]');
    expect(redacted).toContain('[token redacted]');
    expect(redacted).not.toContain('member@example.com');
    expect(redacted).not.toContain('+963968478904');
  });

  it('keeps the legacy report title so old logs are not mistaken for findings', () => {
    expect(helpers.legacyReportTitle('ui-ux')).toBe('audit(ui-ux): daily report log (rolling)');
    expect(helpers.reportMarker).toBeUndefined();
    expect(helpers.utcDate(Date.parse('2026-11-20T23:59:00Z'))).toBe('2026-11-20');
  });
});

describe('the heartbeat clock starts when a workflow was introduced, not at now', () => {
  const introduced = Date.parse('2026-11-19T08:32:56Z');

  it('expects the first scheduled tick after introduction', () => {
    expect(helpers.firstExpectedAt(maintainability, introduced).toISOString()).toBe(
      '2026-11-19T14:10:00.000Z'
    );
  });

  it('does not call a workflow lapsed before its first slot was due (#1654)', () => {
    const now = Date.parse('2026-11-19T14:06:12Z');
    expect(helpers.isLapsed(null, maintainability, now, STALE_MS, introduced)).toBe(false);
  });

  it('does call a workflow that never ran lapsed 26 hours after its first slot', () => {
    const now = Date.parse('2026-11-20T17:11:00Z');
    expect(helpers.isLapsed(null, maintainability, now, STALE_MS, introduced)).toBe(true);
  });

  it('waits when the introduction commit cannot be read', () => {
    const now = Date.parse('2030-01-01T00:00:00Z');
    expect(helpers.isLapsed(null, maintainability, now, STALE_MS, null)).toBe(false);
  });

  it('still judges a workflow with a heartbeat by the heartbeat age', () => {
    const now = Date.parse('2026-11-20T15:00:00Z');
    expect(
      helpers.isLapsed('2026-11-20T14:00:00Z', maintainability, now, STALE_MS, introduced)
    ).toBe(false);
    expect(
      helpers.isLapsed('2026-11-19T12:00:00Z', maintainability, now, STALE_MS, introduced)
    ).toBe(true);
  });
});

describe('the workflows keep the guard and the dead-man switch connected', () => {
  const runner = read('.github/actions/audit-runner/action.yml');
  const health = read('.github/workflows/issue-automation-health.yml');

  it('checks out the repository before loading the shared helper', () => {
    expect(health).toContain('uses: actions/checkout@');
    expect(health).toContain(
      "require(process.env.GITHUB_WORKSPACE + '/scripts/audit/github-helpers.cjs')"
    );
  });

  it('counts findings only and stands down after a successful clean run', () => {
    expect(runner).toContain('const total = todayFindings.length;');
    expect(runner).toContain('if (!force && (total >= 1 || earlierSuccess))');
    expect(runner).toContain('Date.parse(run.updated_at) >= startOfDayUtc.getTime()');
    expect(runner).not.toContain("candidate.kind === 'report'");
  });

  it('prefeeds recent finding issues so rotation still works', () => {
    expect(runner).toContain('payload.recentFindings');
    expect(runner).toContain('slice(0, 5)');
    expect(runner).toContain("state: 'all',");
    expect(read('.github/opencode/audits/_base.md')).toContain('recentFindings');
  });

  it('links every entry to the run and its retained evidence artifact', () => {
    expect(runner).toContain('description: body + provenance');
    expect(runner).toContain(
      'const checked = Array.isArray(payload.checked) ? payload.checked : [];'
    );
    expect(runner).toContain("audit-evidence-' + domain + '-' + context.runId");
    expect(runner).toContain('retention-days: 90');
    expect(read('.github/opencode/audits/_base.md')).toContain('audit-evidence/<file>');
  });

  it('uses the schedule-aware lapsed predicate and knows each audit tick', () => {
    expect(health).toContain('helpers.isLapsed(');
    expect(health).toContain('helpers.firstExpectedAt(');
    expect(health).not.toContain('lapsed: !beat');
    for (const minute of ['10', '11', '12', '13', '14']) {
      expect(health, minute).toContain(`scheduleHourUtc: ${minute}, scheduleMinuteUtc: 10`);
    }
    expect(health).not.toContain('audit-product.yml');
  });

  it('wakes the implementer and the watchdog from a clock they do not share', () => {
    // #2329: the implementer's 12:45 slot produced no run on 2026-12-09, and the
    // watchdog that should have caught it had one run in the whole two-day window.
    // Both are dispatched by pg_cron now (ADR 0261), and both keep GitHub's schedule
    // as the no-config backstop.
    const dispatch = read(
      'supabase/migrations/20270301000000_dispatch_the_implementer_and_its_watchdog.sql'
    );
    const implementer = read('.github/workflows/issue-implementer.yml');
    expect(dispatch).toContain("'dispatch-issue-implementer'");
    expect(dispatch).toContain("'45 12 * * *'");
    expect(dispatch).toContain("'issue-implementer.yml', 'main'");
    expect(dispatch).toContain("'dispatch-issue-automation-health'");
    expect(dispatch).toContain("'0 5,11,17,23 * * *'");
    expect(dispatch).toContain("'issue-automation-health.yml', 'main'");
    // A live job with no expectation row is a `no_expectation` failure on
    // /api/cron/job-health, so both rows are planted by name in the same file.
    expect(dispatch).toContain("('dispatch-issue-implementer', interval '26 hours', 'platform')");
    expect(dispatch).toMatch(/\(\s*'dispatch-issue-automation-health',\s*interval '7 hours'/);
    // The backstops stay: a fork or a fresh clone has no pg_cron.
    expect(implementer).toMatch(/^\s*- cron: '45 12 \* \* \*'$/m);
    expect(health).toMatch(/^\s*- cron: '0 5,11,17,23 \* \* \*'$/m);
  });
});
