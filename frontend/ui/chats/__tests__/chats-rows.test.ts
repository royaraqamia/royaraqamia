import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  ChatThreadsResponseSchema,
  type ChatAgentPhase,
  type ChatConversationSummary,
} from '@/shared/contracts/chat';
import { agentThreadGroups, chatRowIdentity, chatsSections } from '@/frontend/ui/chats/chats-rows';

/**
 * The Chats tab's rows, pinned against the app (#2013).
 *
 * The body is one list answer, decoded with the contract the route sends; the
 * expected pinned row, open order and per-row identity are the app's answers
 * too (`ChatsRowsTest.kt` reads the same file). This is what makes a specialist
 * that the page interleaves and the app pins — or a mark one client invents —
 * a red test rather than a difference nobody sees while the port is off.
 */
const fixture = JSON.parse(
  readFileSync(path.join(process.cwd(), 'shared/fixtures/parity/chats-rows.json'), 'utf8')
) as {
  assistantName: string;
  body: unknown;
  expect: {
    pinned: string | null;
    open: string[];
    count: number;
    rows: Record<
      string,
      {
        label: string;
        markVariant: number | null;
        markName: string;
        scope: 'acts' | 'advises' | null;
        serverPhase: ChatAgentPhase | null;
      }
    >;
  };
};

const parsed = ChatThreadsResponseSchema.safeParse(fixture.body);

describe('the chats rows both clients project', () => {
  it('decodes the fixture body with the contract the route sends', () => {
    expect(parsed.success, parsed.success ? '' : parsed.error.message).toBe(true);
  });

  const threads = (parsed.success
    ? (parsed.data.threads ?? [])
    : []) as unknown as ChatConversationSummary[];

  it('pins only the general assistant and keeps every other row in the server order', () => {
    const { assistant, open, count } = chatsSections(threads);

    expect(assistant?.id ?? null).toBe(fixture.expect.pinned);
    expect(open.map((thread) => thread.id)).toEqual(fixture.expect.open);
    expect(count).toBe(fixture.expect.count);
  });

  it('groups assistant chats by key with the general assistant pinned', () => {
    const agentThreads = threads.filter((thread) => thread.kind === 'agent');
    const groups = agentThreadGroups(agentThreads, fixture.assistantName);

    expect(groups[0]?.general).toBe(true);
    expect(groups[0]?.label).toBe(fixture.assistantName);
    expect(new Set(groups.map((group) => group.key)).size).toBe(groups.length);
    expect(groups.flatMap((group) => group.threads)).toHaveLength(agentThreads.length);
  });

  it('draws each row the way the app does', () => {
    for (const thread of threads) {
      const expected = fixture.expect.rows[thread.id];
      expect(expected, thread.id).toBeDefined();
      expect(chatRowIdentity(thread, fixture.assistantName), thread.id).toEqual(expected);
    }
  });
});
