import { describe, expect, it, vi } from 'vitest';

import { assistantOpening, assistantOpeningLead } from '@/backend/services/chat/assistant-opening';
import { damascusDateKey } from '@/shared/time';

describe('the assistant first screen (#1859)', () => {
  it('leads with today’s unfinished habits when the member has them', async () => {
    const today = damascusDateKey();
    const deps = {
      habits: {
        createService: () => ({
          service: {
            getAllHabits: vi.fn(async () => [
              { id: 'a', name: 'a', frequency: 'daily', archived: false },
              { id: 'b', name: 'b', frequency: 'daily', archived: false },
            ]),
            getLogs: vi.fn(async () => [{ habitId: 'a', date: today, completed: true }]),
          },
        }),
      },
      spendtrack: { createService: () => ({ getTotalExpenses: vi.fn(async () => 0) }) },
    };

    const lead = await assistantOpeningLead('user-1', {} as never, deps as never);
    expect(lead).toBe('عندك عادة واحدة لم تُنجز اليوم');
  });

  it('falls back to the month’s spending when there are no habits to report', async () => {
    const deps = {
      habits: {
        createService: () => ({
          service: { getAllHabits: vi.fn(async () => []), getLogs: vi.fn(async () => []) },
        }),
      },
      spendtrack: { createService: () => ({ getTotalExpenses: vi.fn(async () => 1234) }) },
    };

    const lead = await assistantOpeningLead('user-1', {} as never, deps as never);
    expect(lead).toBe('مصروفاتك هذا الشهر 1,234');
  });

  it('answers with the lead alone, or null when neither product has data', async () => {
    const deps = {
      habits: {
        createService: () => ({
          service: { getAllHabits: vi.fn(async () => []), getLogs: vi.fn(async () => []) },
        }),
      },
      spendtrack: { createService: () => ({ getTotalExpenses: vi.fn(async () => 0) }) },
    };

    await expect(assistantOpening('user-1', {} as never, deps as never)).resolves.toEqual({
      lead: null,
    });
  });

  it('drops a read that fails rather than failing the screen', async () => {
    const today = damascusDateKey();
    const deps = {
      habits: {
        createService: () => ({
          service: {
            getAllHabits: vi.fn(async () => [
              { id: 'a', name: 'a', frequency: 'daily', archived: false },
            ]),
            getLogs: vi.fn(async () => [{ habitId: 'a', date: today, completed: false }]),
          },
        }),
      },
      spendtrack: {
        createService: () => ({
          getTotalExpenses: async () => {
            throw new Error('no spendtrack');
          },
        }),
      },
    };

    // The habits read answered before spendtrack failed, so its line stands.
    await expect(assistantOpening('user-1', {} as never, deps as never)).resolves.toEqual({
      lead: 'عندك عادة واحدة لم تُنجز اليوم',
    });
  });
});
