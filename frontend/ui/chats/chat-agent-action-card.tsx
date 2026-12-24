'use client';

import {
  chatAgentActionSentence,
  chatAgentToolIsAdmin,
  chatAgentActionIsOpen,
} from '@/shared/contracts/chat-agent-actions-constants';
import { useState } from 'react';

import { cn } from '@/frontend/shared/cn';
import { Button } from '@/frontend/ui/primitives/button';
import type { ChatAgentAction, ChatAgentActionStatus } from '@/shared/contracts/chat-agent-actions';

/**
 * The proposal (ADR-0113, #818): the tool in the member's words, the arguments
 * it was given, and the two answers. Nothing here writes anything — the buttons
 * ask the server, and the server runs the write as this member.
 *
 * A resolved card keeps its words and says what it became; a refusal shows the
 * service's own sentence, which is the reason the write did not happen.
 *
 * Its own component because proposals belong to the assistant's thread: the app
 * draws a member's thread natively and hands the assistant's back to the
 * document, so the reference for the ported thread is the thread without them.
 */
/** The card's words, from the assistant panel's one copy source (ADR-0098). */
export type ActionCardLabels = Record<ChatAgentActionStatus, string> & {
  confirm: string;
  reject: string;
  /** The visible admin mark an operator's confirm carries (ADR-0180, decision 10). */
  adminMark: string;
};

export function ActionCard({
  action,
  labels,
  onResolve,
}: {
  action: ChatAgentAction;
  labels: ActionCardLabels;
  onResolve: (actionId: string, answer: 'confirm' | 'reject') => Promise<string | null>;
}) {
  const [busy, setBusy] = useState(false);
  const open = chatAgentActionIsOpen(action.status);
  const reason = typeof action.result?.error === 'string' ? action.result.error : null;
  /**
   * What the write resolved, in the member's words. A reminder names the
   * wall-clock instant the server stored, which the pre-run card could not know
   * (#1445); a tool without one leaves this null.
   */
  const confirmation =
    typeof action.result?.confirmation === 'string' ? action.result.confirmation : null;

  const resolve = async (answer: 'confirm' | 'reject') => {
    setBusy(true);
    try {
      await onResolve(action.id, answer);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="w-full max-w-[85%] rounded-2xl border border-border/70 bg-card/80 px-3 py-2 text-sm shadow-xs">
      {chatAgentToolIsAdmin(action.tool) && (
        // The one thing an admin's confirm must never be is indistinguishable
        // from a routine one (ADR-0180, decision 10).
        <span className="mb-1 inline-block rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-400">
          {labels.adminMark}
        </span>
      )}
      <p className="font-bold leading-relaxed text-foreground">
        {chatAgentActionSentence(action.tool, action.args, action.appName)}
      </p>
      <p
        className={cn(
          'mt-1 text-[11px]',
          action.status === 'applied'
            ? 'text-emerald-600 dark:text-emerald-400'
            : action.status === 'failed'
              ? 'text-destructive'
              : 'text-muted-foreground'
        )}
      >
        {labels[action.status]}
      </p>
      {reason && <p className="mt-1 text-xs leading-relaxed text-destructive">{reason}</p>}
      {!reason && confirmation && (
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{confirmation}</p>
      )}

      {open && (
        <div className="mt-2 flex gap-2">
          <Button
            type="button"
            variant="hero"
            size="sm"
            disabled={busy}
            onClick={() => void resolve('confirm')}
          >
            {labels.confirm}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void resolve('reject')}
          >
            {labels.reject}
          </Button>
        </div>
      )}
    </div>
  );
}
