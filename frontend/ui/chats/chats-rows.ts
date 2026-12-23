import type { ChatAgentPhase, ChatConversationSummary } from '@/shared/contracts/chat';

/**
 * The rows the Chats tab draws, as arithmetic both clients can run (#2013).
 *
 * `chats-panel.tsx` and the app's `ChatsRows.kt` must answer the same three
 * questions — which row is pinned, which rows are open and in what order, and
 * what each row's identity is — from the same server body. Keeping that in a
 * plain function rather than in the JSX is what lets
 * `shared/fixtures/parity/chats-rows.json` pin the site's answer against the
 * app's, the way the time-ago fixture pins the two calendars.
 *
 * The general assistant is the one agent thread with no specialist key. It is
 * the list's first row always; a specialist is a different assistant, so it is
 * ordered with everybody else by recency rather than pinned (#2011).
 */

export interface ChatsSections {
  /** The general assistant, when the member has one. */
  assistant: ChatConversationSummary | null;
  /** Every other row the list draws, in the server's order. */
  open: ChatConversationSummary[];
  /** What the count line says: each thread once, groups excluded. */
  count: number;
}

export function chatsSections(threads: ChatConversationSummary[]): ChatsSections {
  const assistant = threads.find(isGeneralAssistant) ?? null;
  const open = threads.filter(
    (thread) =>
      !isGeneralAssistant(thread) &&
      thread.kind !== 'group' &&
      (thread.myStatus === 'active' || thread.myStatus === 'declined')
  );

  // The count is the rows the list draws. A paged read appends, so a thread the
  // server ever sends twice is one thread, not two (#2011).
  const count = new Set(
    threads.filter((thread) => thread.kind !== 'group').map((thread) => thread.id)
  ).size;

  return { assistant, open, count };
}

/** The general assistant: an agent thread with no catalogue key. */
export function isGeneralAssistant(thread: ChatConversationSummary): boolean {
  return thread.kind === 'agent' && !thread.specialistKey;
}

/**
 * The same assistant can have many chats (ADR-0234's amendment). One group per
 * catalogue key, with the member's general assistant pinned, gives the Chats
 * tab a single inbox instead of a flat list of numbered duplicates.
 *
 * This is a new read, not a change to `chatsSections`: that function and its
 * fixture are the pair the native list is held against.
 */
export interface AgentThreadGroup {
  key: string | null;
  label: string;
  threads: ChatConversationSummary[];
  general: boolean;
  latestAt: string | null;
}

export function agentThreadGroups(
  threads: readonly ChatConversationSummary[],
  assistantName: string
): AgentThreadGroup[] {
  const byKey = new Map<string | null, ChatConversationSummary[]>();
  for (const thread of threads) {
    if (thread.kind !== 'agent') continue;
    if (thread.myStatus !== 'active' && thread.myStatus !== 'declined') continue;
    const key = thread.specialistKey ?? null;
    const group = byKey.get(key) ?? [];
    group.push(thread);
    byKey.set(key, group);
  }

  return [...byKey.entries()]
    .map(([key, group]) => ({
      key,
      label:
        key === null
          ? assistantName || group[0]?.title || ''
          : (group.find((thread) => thread.specialistName)?.specialistName ??
            group[0]?.title ??
            ''),
      threads: group,
      general: key === null,
      latestAt: group.reduce<string | null>(
        (latest, thread) =>
          !latest || (thread.lastMessageAt ?? '') > latest
            ? (thread.lastMessageAt ?? latest)
            : latest,
        null
      ),
    }))
    .sort((a, b) => {
      if (a.general !== b.general) return a.general ? -1 : 1;
      return (b.latestAt ?? '').localeCompare(a.latestAt ?? '');
    });
}

export interface ChatRowIdentity {
  /** The row's title line. A specialist keeps its numbered title. */
  label: string;
  /** The catalogue's 1-12 face, or null for the assistant's own orb. */
  markVariant: number | null;
  /** The name the mark takes its glyph from; decorative, never drawn as text. */
  markName: string;
  /** The act/advise badge a specialist declares; absent on every other row. */
  scope: 'acts' | 'advises' | null;
  /**
   * The server's phase, drawn only when this device has no fresher live turn.
   * Null on a person's row: their line is the presence stream's.
   */
  serverPhase: ChatAgentPhase | null;
}

/**
 * One row's identity, from the row the server sent and the member's assistant
 * name. A specialist's mark and scope come from the catalogue through the row
 * (#2013); a key whose entry is gone projects null and draws the assistant's
 * mark, never an empty tile.
 */
export function chatRowIdentity(
  thread: ChatConversationSummary,
  assistantName: string
): ChatRowIdentity {
  const label = isGeneralAssistant(thread)
    ? assistantName || thread.title
    : thread.kind === 'direct'
      ? (thread.counterpart?.name ?? thread.counterpart?.username ?? thread.title)
      : thread.title;

  if (thread.kind !== 'agent') {
    return { label, markVariant: null, markName: label, scope: null, serverPhase: null };
  }

  const variant = thread.specialistMarkVariant;
  return {
    label,
    markVariant:
      thread.specialistKey && typeof variant === 'number' && variant >= 1 && variant <= 12
        ? Math.trunc(variant)
        : null,
    markName: thread.specialistKey ? (thread.specialistName ?? label) : label,
    scope: thread.specialistKey ? (thread.specialistScope ?? null) : null,
    serverPhase: thread.turnPhase ?? null,
  };
}
