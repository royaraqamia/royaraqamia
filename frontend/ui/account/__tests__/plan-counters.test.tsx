import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import type {
  MyPlan,
  OwnedItemState,
  UsageCounterState,
  UsageState,
} from '@/shared/contracts/plans';

const mocks = vi.hoisted(() => ({
  session: {
    user: { id: 'u1' } as { id: string } | null,
    isLoading: false,
  },
  page: {
    plan: null as MyPlan | null,
    loading: false,
    failed: false,
    reload: vi.fn(),
    usage: null as UsageState | null,
  },
}));

vi.mock('@/frontend/state/session-provider', () => ({
  useSession: () => mocks.session,
}));

vi.mock('@/frontend/state/plans/use-my-plan', () => ({
  usePlanPage: () => mocks.page,
}));

import { PLAN_CARD_COPY } from '../plan-card-copy';
import { aiRequestBars, PlanView } from '../plan-view';

function counter(
  key: string,
  label: string,
  used: number,
  cap: number,
  window: UsageCounterState['window'] = 'daily'
): UsageCounterState {
  return {
    key: key as UsageCounterState['key'],
    label,
    window,
    used,
    cap,
    remaining: Math.max(cap - used, 0),
  };
}

const aiDaily = counter('chat.agent.turn', 'سؤال للمساعد الذكي', 7, 10);
const aiMonthly = counter('chat.agent.turn.monthly', 'سؤال للمساعد الذكي', 3, 30, 'monthly');
const otherCounters = [
  counter('quran.surah.read', 'قراءة سورة في اليوم', 3, 5),
  counter('keyboard.rewrite', 'إعادة صياغة من لوحة المفاتيح', 0, 5),
  counter('scanner.scan', 'مسح رمز', 1, 5),
];

const limits: OwnedItemState[] = [
  { key: 'mcp_inbound_apps', label: 'تطبيقات MCP (شهريًّا)', cap: 1, used: 1, remaining: 0 },
  {
    key: 'mcp_outbound_apps',
    label: 'تطبيقات خارجيَّة (شهريًّا)',
    cap: 1,
    used: 0,
    remaining: 1,
  },
];

function state(counters: UsageCounterState[]): UsageState {
  return { plan: 'free', unlimited: false, expiresAt: null, counters };
}

function plan(counters: UsageCounterState[]): MyPlan {
  return { state: state(counters), limits, activations: [] };
}

beforeEach(() => {
  mocks.session.user = { id: 'u1' };
  mocks.session.isLoading = false;
  mocks.page.plan = plan([...otherCounters, aiMonthly, aiDaily]);
  mocks.page.usage = state([...otherCounters, aiMonthly, aiDaily]);
  mocks.page.loading = false;
  mocks.page.failed = false;
});

afterEach(cleanup);

describe('aiRequestBars', () => {
  it('takes the two assistant windows and ignores every other counter', () => {
    const bars = aiRequestBars([...otherCounters, aiMonthly, aiDaily]);

    expect(bars.map((bar) => [bar.label, bar.used, bar.cap, bar.share])).toEqual([
      [PLAN_CARD_COPY.dailyWindowLabel, 7, 10, 70],
      [PLAN_CARD_COPY.monthlyWindowLabel, 3, 30, 10],
    ]);
  });

  it('ignores an Admin placeholder of zero and a counter in another window', () => {
    const bars = aiRequestBars([
      counter('chat.agent.turn', 'سؤال', 0, 0),
      counter('chat.agent.turn.monthly', 'سؤال', 3, 30, 'monthly'),
      counter('mcp.call', 'استدعاء', 1, 5, 'lifetime'),
    ]);

    expect(bars.map((bar) => bar.label)).toEqual([PLAN_CARD_COPY.monthlyWindowLabel]);
  });
});

describe('PlanView counters', () => {
  it('draws one AI block with a bar per window and no reset sentence', () => {
    render(<PlanView />);

    const block = screen.getByRole('region', { name: PLAN_CARD_COPY.aiRequestsTitle });
    const rows = within(block).getAllByRole('listitem');
    expect(rows).toHaveLength(2);

    expect(rows[0]).toHaveTextContent(PLAN_CARD_COPY.dailyWindowLabel);
    expect(rows[0]).toHaveTextContent('7 / 10');
    expect(rows[0]).toHaveTextContent('70%');
    expect(rows[1]).toHaveTextContent(PLAN_CARD_COPY.monthlyWindowLabel);
    expect(rows[1]).toHaveTextContent('3 / 30');
    expect(rows[1]).toHaveTextContent('10%');

    const labels = within(block)
      .getAllByRole('progressbar')
      .map((bar) => bar.getAttribute('aria-label'));
    expect(labels).toEqual([
      `${PLAN_CARD_COPY.aiRequestsTitle} ${PLAN_CARD_COPY.dailyWindowLabel}`,
      `${PLAN_CARD_COPY.aiRequestsTitle} ${PLAN_CARD_COPY.monthlyWindowLabel}`,
    ]);
    expect(new Set(labels).size).toBe(rows.length);

    // The daily block is about the plan, not a second activity log.
    expect(screen.queryByText('قراءة سورة في اليوم')).not.toBeInTheDocument();
    expect(screen.queryByText('إعادة صياغة من لوحة المفاتيح')).not.toBeInTheDocument();
    expect(screen.queryByText('مسح رمز')).not.toBeInTheDocument();
  });

  it('draws the two MCP caps with their monthly labels as standing meters', () => {
    render(<PlanView />);

    expect(screen.getByRole('progressbar', { name: 'تطبيقات MCP (شهريًّا)' })).toHaveAttribute(
      'aria-valuenow',
      '100'
    );
    expect(
      screen.queryByRole('progressbar', { name: 'تطبيقات خارجيَّة (شهريًّا)' })
    ).not.toBeInTheDocument();
  });

  it('still shows the plan and its meters when the counters read failed', () => {
    mocks.page.usage = null;

    render(<PlanView />);

    expect(
      screen.queryByRole('region', { name: PLAN_CARD_COPY.aiRequestsTitle })
    ).not.toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'تطبيقات MCP (شهريًّا)' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: PLAN_CARD_COPY.historyTitle })).toBeInTheDocument();
  });
});
