/** The coding-agent contract's values, apart from its schemas. */

import type { CodingPlanCaps } from './coding-agent';

/**
 * Where the work happens. `github` is one repository, `local` is a folder on
 * the member's own device (ADR-0222), and `group` is an explicit set of
 * repositories that share one installation (ADR-0223). A group is a workspace
 * kind, not an execution kind: its task still runs in the Actions plane.
 */
export const CODING_WORKSPACE_KINDS = ['github', 'local', 'group'] as const;

/** How a task executes. A group runs on GitHub; only its repo set differs. */
export const CODING_EXECUTION_KINDS = ['github', 'local'] as const;

export const CODING_TASK_MODES = ['plan', 'edit', 'full'] as const;

export const CODING_TASK_STATUSES = [
  'queued',
  'running',
  'awaiting_plan',
  'awaiting_push',
  'completed',
  'failed',
  'cancelled',
] as const;

export const CODING_STEP_KINDS = [
  'plan',
  'edit',
  'test',
  'commit',
  'push',
  'pull_request',
  'review',
  'reviewer',
] as const;

export const CODING_STEP_STATUSES = [
  'proposed',
  'running',
  'applied',
  'rejected',
  'failed',
] as const;

/** Per-repository state inside a task. One row per repository in the set. */
export const CODING_REPO_STATUSES = ['queued', 'running', 'completed', 'failed'] as const;

export const CODING_PLAN_CAPS: Record<'free' | 'pro', CodingPlanCaps> = {
  free: {
    tasksPerMonth: 3,
    runnerMinutes: 15,
    maxInputTokens: 200_000,
    maxOutputTokens: 30_000,
  },
  pro: {
    tasksPerMonth: 40,
    runnerMinutes: 30,
    maxInputTokens: 500_000,
    maxOutputTokens: 50_000,
  },
};

/**
 * The sentence a member reads when code work is proposed before a GitHub
 * installation exists (ADR-0219 decision 2, #2016). A specialist that declares
 * the coding plane is drawn as «يتطلب ربط GitHub» and refused here, rather than
 * failing inside a task the member already confirmed.
 */
export const CODING_GITHUB_REQUIRED = 'يتطلب ربط GitHub قبل تشغيل مهمة برمجية.';

/**
 * The month's cap in one wording: the service refuses with it and the composer
 * draws it, so the member never reads two different numbers for one bound.
 */
export const CODING_TASKS_SPENT = 'بلغت الحد الأعلى للمهام لهذا الشهر.';

export const CODING_FAILURE_CODES = [
  'plan_rejected',
  'push_rejected',
  'budget_exhausted',
  'runner_timeout',
  'runner_failed',
  'checks_failed',
  'repo_unavailable',
  'repo_set_invalid',
] as const;
