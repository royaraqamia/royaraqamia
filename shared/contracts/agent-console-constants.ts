/** The agent-console contract's values, apart from its schemas. */

import {
  AGENT_AUDIT_CAUSE_COPY,
  AGENT_AUDIT_OUTCOME_COPY,
} from '@/shared/contracts/agent-action-audit-constants';
import type { AgentConsoleOrigin, AgentConsoleTurnState } from './agent-console';

/** A turn and a run are different things; the operator sees both. */
export const AGENT_CONSOLE_ORIGINS = ['member', 'run'] as const;

export const AGENT_CONSOLE_TURN_STATES = [
  'queued',
  'running',
  'settled',
  'failed',
  'cancelled',
] as const;

export const AGENT_CONSOLE_TASK_STATUSES = [
  'active',
  'paused',
  'running',
  'failed',
  'done',
] as const;

export const AGENT_CONSOLE_PAGE_SIZE = 25;

export const AGENT_CONSOLE_MAX_PAGE_SIZE = 50;

/** A failure the service cannot name is still one sentence, never raw error text. */
export const AGENT_CONSOLE_UNKNOWN_FAILURE = 'تعذّر تحديد سبب الفشل.';

/** The words are the ones the member's own audit and turn screens already read. */
export const AGENT_CONSOLE_STATE_COPY: Record<AgentConsoleTurnState, string> = {
  queued: 'بانتظار التنفيذ',
  running: 'قيد التنفيذ',
  settled: 'انتهى',
  failed: 'فشل',
  cancelled: 'تمَّ الإلغاء',
};

export const AGENT_CONSOLE_ORIGIN_COPY: Record<AgentConsoleOrigin, string> = {
  member: 'محادثة عضو',
  run: 'تشغيل مجدول',
};

export const AGENT_CONSOLE_CAUSE_COPY = AGENT_AUDIT_CAUSE_COPY;

export const AGENT_CONSOLE_OUTCOME_COPY = AGENT_AUDIT_OUTCOME_COPY;
