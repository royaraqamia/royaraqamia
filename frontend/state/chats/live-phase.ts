import type { ChatAgentPhase } from '@/shared/contracts/chat';

/**
 * Strip the server's ephemeral live phase from a cached row or snapshot.
 *
 * The phase is true only at the instant the server projected it; a cached copy
 * painted on the next cold open can claim a finished turn is still running.
 * Live sources (the in-memory turn registry and the realtime conversation row)
 * paint the phase after a fresh read; cached rows never carry one.
 */
export function withoutLivePhase<T extends { turnPhase?: ChatAgentPhase | null }>(row: T): T {
  if (row.turnPhase === undefined) return row;
  const copy: T = { ...row };
  delete copy.turnPhase;
  return copy;
}
