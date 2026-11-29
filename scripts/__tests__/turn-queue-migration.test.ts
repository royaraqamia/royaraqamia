import { readFileSync } from 'fs';
import { resolve } from 'path';
import { afterEach, describe, expect, it } from 'vitest';

import { turnQueueConfig } from '@/backend/config/turn-queue';
import { waitingBand } from '@/shared/contracts/turn-queue';

const SQL = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20270126000000_turn_queue.sql'),
  'utf8'
);
const flat = SQL.replace(/--[^\n]*/g, ' ')
  .replace(/\s+/g, ' ')
  .toLowerCase();

const KEYS = ['TURN_POOL_SIZE', 'TURN_QUEUE_MAX', 'TURN_ALERT_PCT', 'TURN_METRICS_MS'];

afterEach(() => {
  for (const key of KEYS) delete process.env[key];
});

describe("the turn queue's configuration (#2007)", () => {
  it('pins the VPS pool at 16 and derives a bounded queue from it', () => {
    expect(turnQueueConfig()).toMatchObject({
      poolSize: 16,
      queueMax: 128,
      alertPct: 80,
    });
  });

  it('reads a raised pool from the environment, not from a typed constant', () => {
    process.env.TURN_POOL_SIZE = '24';
    expect(turnQueueConfig()).toMatchObject({ poolSize: 24, queueMax: 192 });
  });

  it('keeps the position a band rather than an exact number', () => {
    expect(waitingBand(8, 16)).toBe('soon');
    expect(waitingBand(40, 16)).toBe('queued');
    expect(waitingBand(100, 16)).toBe('long');
  });
});

describe('the ceiling and fair admission migration (#2007)', () => {
  it('moves the project ceiling to 5,000 and Pro to 50 in configuration, not code', () => {
    expect(flat).toContain('alter column chat_agent_project_daily_turns set default 5000');
    expect(flat).toContain('chat_agent_project_daily_turns = 5000');
    expect(flat).toContain('set pro_cap = 50');
  });

  it('claims one turn per member per pass with skip locked', () => {
    expect(flat).toContain('p_excluded_members uuid[]');
    expect(flat).toContain('not (t.member_id = any(coalesce(p_excluded_members');
    expect(flat).toContain('for update skip locked');
  });

  it('enforces the 2 / 4 semaphore at enqueue and reports queue depth', () => {
    expect(flat).toContain('before insert on public.agent_turns');
    expect(flat).toContain("coalesce(origin, 'member') = 'member'");
    expect(flat).toContain("when v_plan = 'pro' then 4 else 2 end");
    expect(flat).toContain("errcode = '53402'");
    expect(flat).toContain('function public.agent_turn_queue_stats()');
  });
});
