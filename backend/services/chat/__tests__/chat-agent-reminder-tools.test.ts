import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { chatAgentTool, type ChatAgentToolContext } from '@/backend/services/chat/chat-agent-tools';
import { toolsDepsFor } from '@/backend/services/chat/__tests__/support/tools-deps';
import {
  AGENT_REMINDER_BUDGET,
  AGENT_REMINDER_TIME_INVALID,
} from '@/backend/shared/domain/agent-task';
import { chatAgentActionSentence } from '@/shared/contracts/chat-agent-actions';

/**
 * The reminder's creation path (ADR-0184 decisions 8 and 10, #1445).
 *
 * The tool is a tier-1 write, so it is a card first; what these tests pin is
 * that the card can name the member's sentence and the time they named, and
 * that the row the server writes snapshots their zone and the exact instant.
 */

const NOW = new Date('2026-03-28T12:00:00Z');

const repository = {
  create: vi.fn(async () => ({ id: 'task-1' })),
  timeZone: vi.fn(async (): Promise<string | null> => 'Europe/Berlin'),
  lastSeenAt: vi.fn(async (): Promise<string | null> => null),
};

const createRepository = vi.fn(() => repository);
const deps = toolsDepsFor({ tasks: { createRepository: createRepository as never } });

function turnContext(): ChatAgentToolContext {
  return { userId: 'user-1', supabase: {} as never, ip: '127.0.0.1', deps };
}

/** Call a tool that returns an unknown payload, without repeating the cast. */
async function runReminder(args: Record<string, unknown>) {
  return (await chatAgentTool('create_reminder')!.run(args, turnContext())) as Record<
    string,
    unknown
  > & { error?: string };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  repository.create.mockResolvedValue({ id: 'task-1' });
  repository.timeZone.mockResolvedValue('Europe/Berlin');
});

afterEach(() => {
  vi.useRealTimers();
});

describe('create_reminder (#1445)', () => {
  it('writes a zero-budget reminder row at the instant the member named', async () => {
    // 13:00 in Berlin on 28 March; two hours later is 15:00 CET, 14:00 UTC.
    const result = await runReminder({ text: 'اشرب الماء.', after_minutes: 120 });

    expect(result).toMatchObject({
      reminder_id: 'task-1',
      at: '2026-03-28T14:00:00.000Z',
      time: '3:00 م',
      day: '2026-03-28',
      day_offset: 0,
      timezone: 'Europe/Berlin',
    });
    expect(createRepository).toHaveBeenCalledWith(expect.anything());
    expect(repository.create).toHaveBeenCalledWith({
      userId: 'user-1',
      kind: 'reminder',
      prompt: 'اشرب الماء.',
      schedule: '2026-03-28T14:00:00.000Z',
      timezone: 'Europe/Berlin',
      nextRunAt: new Date('2026-03-28T14:00:00.000Z'),
      budget: AGENT_REMINDER_BUDGET,
      createdBy: 'member',
    });
  });

  it('reads tomorrow’s 06:00 at its wall-clock instant across a spring-forward', async () => {
    const result = await runReminder({ text: 'قبل الفطور.', at: '06:00', day_offset: 1 });

    expect(result).toMatchObject({
      at: '2026-03-29T04:00:00.000Z',
      time: '6:00 ص',
      day: '2026-03-29',
      day_offset: 1,
    });
  });

  it('falls back to the default zone when the profile has none', async () => {
    repository.timeZone.mockResolvedValue(null);

    await runReminder({ text: 'تذكير.', after_minutes: 30 });

    expect(repository.create).toHaveBeenCalledWith(
      expect.objectContaining({ timezone: 'Asia/Damascus' })
    );
  });

  it('refuses a named day whose time has passed, in the member’s words', async () => {
    // 19:00 in Berlin: today at 18:00 is already gone.
    vi.setSystemTime(new Date('2026-03-28T18:00:00Z'));
    const result = await runReminder({ text: 'تذكير.', at: '18:00', day_offset: 0 });

    expect(result).toEqual({ error: AGENT_REMINDER_TIME_INVALID });
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('is a tier-1 card whose sentence holds the member’s words and their time', () => {
    const tool = chatAgentTool('create_reminder')!;
    expect(tool).toMatchObject({ kind: 'write', tier: 1, product: 'assistant' });

    expect(
      chatAgentActionSentence('create_reminder', {
        text: 'اشرب الماء.',
        after_minutes: 120,
      })
    ).toBe('جدولة تذكير — «اشرب الماء.» — بعد ساعتين');

    expect(
      chatAgentActionSentence('create_reminder', {
        text: 'قبل الفطور.',
        at: '06:00',
        day_offset: 1,
      })
    ).toBe('جدولة تذكير — «قبل الفطور.» — غداً الساعة 6:00 ص');
  });

  it('confirms with the time the server actually stored, in the member’s zone', () => {
    const tool = chatAgentTool('create_reminder')!;

    expect(tool.confirmation?.({ time: '3:00 م', day_offset: 0 })).toBe(
      'سأذكّرك الساعة 3:00 م بتوقيتك المحلي.'
    );
    expect(tool.confirmation?.({ time: '6:00 ص', day_offset: 1 })).toBe(
      'سأذكّرك غداً الساعة 6:00 ص بتوقيتك المحلي.'
    );
    expect(tool.confirmation?.({})).toBeNull();
  });
});
