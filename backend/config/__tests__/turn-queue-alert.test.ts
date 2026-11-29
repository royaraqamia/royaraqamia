import { describe, expect, it, vi } from 'vitest';

import { createTurnCeilingAlerter } from '@/backend/config/turn-queue-alert';

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

function make(allowed = true) {
  const fanOut = vi.fn(async () => 1);
  const check = vi.fn(async () => allowed);
  const capture = vi.fn();
  const alert = createTurnCeilingAlerter(fanOut as never, {
    checkRateLimit: check as never,
    capture,
  });
  return { alert, fanOut, check, capture };
}

describe('the 80% ceiling alert (#2007)', () => {
  it('warns once a day and alerts the Admin audience with the seeded numbers', async () => {
    const { alert, fanOut, check, capture } = make();

    alert({ used: 4000, limit: 5000, resetsAt: '2026-11-30T00:00:00.000Z' });
    await tick();

    expect(check).toHaveBeenCalledWith('turn-ceiling:2026-11-30', 1, 86_400_000, {
      failClosed: false,
    });
    expect(capture).toHaveBeenCalledTimes(1);
    expect(fanOut).toHaveBeenCalledWith({
      type: 'system_announcement',
      title: 'تنبيه: سقف أدوار المساعد',
      body: 'استُخدمت 4000 من 5000 دوراً اليوم. راجع التكلفة قبل رفع السقف.',
      metadata: { used: 4000, limit: 5000, resetsAt: '2026-11-30T00:00:00.000Z' },
    });
  });

  it('stays quiet when the day already had its alert', async () => {
    const { alert, fanOut, capture } = make(false);

    alert({ used: 4100, limit: 5000, resetsAt: '2026-11-30T00:00:00.000Z' });
    await tick();

    expect(fanOut).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
  });
});
