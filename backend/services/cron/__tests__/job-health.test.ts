import { describe, expect, it } from 'vitest';

import type { ScheduledJobHealthRow } from '@/backend/repositories/cron/job-health-repository';
import { evaluateJobHealth, formatAge } from '@/backend/services/cron/job-health';

const NOW = new Date('2026-11-22T12:00:00.000Z');
const HOUR = 60 * 60;

function row(overrides: Partial<ScheduledJobHealthRow> = {}): ScheduledJobHealthRow {
  return {
    jobid: 5,
    jobname: 'daily-habit-recovery-nudge',
    schedule: '0 8 * * *',
    last_success: '2026-11-22T08:00:00.000Z',
    last_failure: null,
    failures_7d: 0,
    expected_interval_seconds: 26 * HOUR,
    owner: 'habitflow',
    ...overrides,
  };
}

describe('scheduled job health', () => {
  it('passes a job inside its declared interval', () => {
    const report = evaluateJobHealth([row()], NOW);

    expect(report.healthy).toBe(true);
    expect(report.problems).toEqual([]);
    expect(report.jobs[0]).toMatchObject({ jobid: 5, ageSeconds: 4 * HOUR });
  });

  it('fails a stale job, naming it and its age in the body', () => {
    const report = evaluateJobHealth([row({ last_success: '2026-11-19T08:00:00.000Z' })], NOW);

    expect(report.healthy).toBe(false);
    expect(report.problems).toMatchObject([
      {
        jobid: 5,
        jobname: 'daily-habit-recovery-nudge',
        reason: 'stale',
      },
    ]);
    const problem = report.problems[0]!;
    expect(problem.detail).toContain('daily-habit-recovery-nudge');
    expect(problem.detail).toContain('3 days');
    expect(problem.detail).toContain('26 hours');
  });

  it('fails a job that never succeeded in the retention window', () => {
    const report = evaluateJobHealth([row({ last_success: null })], NOW);

    expect(report.problems).toMatchObject([{ jobid: 5, reason: 'never_succeeded' }]);
  });

  it('fails an expected job whose cron row vanished', () => {
    const report = evaluateJobHealth([row({ jobname: null, last_success: null })], NOW);

    expect(report.problems).toMatchObject([{ jobid: 5, reason: 'not_scheduled' }]);
  });

  it('fails a live job that never declared an expectation', () => {
    const report = evaluateJobHealth([row({ expected_interval_seconds: null })], NOW);

    expect(report.problems).toMatchObject([{ jobid: 5, reason: 'no_expectation' }]);
  });

  it('fails when no expectations were found at all', () => {
    const report = evaluateJobHealth([], NOW);

    expect(report.healthy).toBe(false);
    expect(report.problems).toMatchObject([{ reason: 'no_contract' }]);
  });

  it('fails when due scheduled assistant tasks remain past the drain', () => {
    const report = evaluateJobHealth([row()], NOW, {
      dueCount: 3,
      oldestDueAt: '2026-11-22T09:00:00.000Z',
    });

    expect(report.healthy).toBe(false);
    expect(report.agentTasks).toEqual({
      dueCount: 3,
      oldestDueAt: '2026-11-22T09:00:00.000Z',
      oldestDueAgeSeconds: 3 * HOUR,
    });
    expect(report.problems).toMatchObject([{ jobname: 'agent-tasks', reason: 'agent-backlog' }]);
    expect(report.problems[0]?.detail).toContain('3 due row(s)');
    expect(report.problems[0]?.detail).toContain('3 hours ago');
  });

  it('fails when the catalogue probe queue backlog is growing', () => {
    const report = evaluateJobHealth([row()], NOW, undefined, {
      dueCount: 69488,
      oldestEligibleAt: '2026-11-14T00:00:00.000Z',
      arrivalsPerDay: 962,
      drainedPerDay: 200,
      lastDrainedAt: '2026-11-22T04:45:00.000Z',
      storeVisible: 130,
      unverified: 69488,
    });

    expect(report.healthy).toBe(false);
    expect(report.problems).toMatchObject([
      { jobname: 'mcp-catalog-probe-queue', reason: 'catalog-probe-backlog' },
    ]);
    expect(report.problems[0]?.detail).toContain('69488 due row(s)');
    expect(report.problems[0]?.detail).toContain('962.0/day vs drain 200.0/day');
    expect(report.catalogProbeQueue.storeVisible).toBe(130);
  });

  it('fails when the catalogue probe queue drain is stale', () => {
    const report = evaluateJobHealth([row()], NOW, undefined, {
      dueCount: 10,
      oldestEligibleAt: '2026-11-20T00:00:00.000Z',
      arrivalsPerDay: 1,
      drainedPerDay: 2,
      lastDrainedAt: '2026-11-20T00:00:00.000Z',
      storeVisible: 130,
      unverified: 10,
    });

    expect(report.problems).toMatchObject([
      { jobname: 'mcp-catalog-probe-queue', reason: 'catalog-probe-backlog' },
    ]);
    expect(report.problems[0]?.detail).toContain('last drain 2 days ago');
  });

  it('passes a probe queue that drains at least as fast as it arrives', () => {
    const report = evaluateJobHealth([row()], NOW, undefined, {
      dueCount: 100,
      oldestEligibleAt: '2026-11-22T04:00:00.000Z',
      arrivalsPerDay: 962,
      drainedPerDay: 1000,
      lastDrainedAt: '2026-11-22T04:45:00.000Z',
      storeVisible: 130,
      unverified: 69488,
    });

    expect(report.healthy).toBe(true);
    expect(report.problems).toEqual([]);
    expect(report.catalogProbeQueue).toMatchObject({
      dueCount: 100,
      storeVisible: 130,
      unverified: 69488,
    });
  });

  it('formats ages with ASCII digits at every boundary', () => {
    expect(formatAge(45)).toBe('45 seconds');
    expect(formatAge(90)).toBe('1 minutes');
    expect(formatAge(3 * HOUR)).toBe('3 hours');
    expect(formatAge(34 * 24 * HOUR)).toBe('34 days');
  });
});
