import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { MyPlan, OwnedItemState, UsageState } from '@/shared/contracts/plans';

const mocks = vi.hoisted(() => ({
  session: {
    user: null as { id: string } | null,
    isLoading: false as boolean,
  },
  page: {
    plan: null as MyPlan | null,
    loading: false as boolean,
    failed: false as boolean,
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
import { PlanView } from '../plan-view';

const freeState: UsageState = {
  plan: 'free',
  unlimited: false,
  expiresAt: null,
  counters: [
    {
      key: 'scanner.scan',
      label: 'تنزيل وسائط',
      window: 'lifetime',
      cap: 5,
      used: 2,
      remaining: 3,
    },
  ],
};

const freeLimits: OwnedItemState[] = [
  {
    key: 'mcp_inbound_apps',
    label: 'تطبيقات MCP (شهريًّا)',
    cap: 5,
    used: 1,
    remaining: 4,
  },
  {
    key: 'mcp_outbound_apps',
    label: 'تطبيقات خارجيَّة (شهريًّا)',
    cap: 1,
    used: 0,
    remaining: 1,
  },
];

beforeEach(() => {
  mocks.session.user = null;
  mocks.session.isLoading = false;
  mocks.page.plan = null;
  mocks.page.loading = false;
  mocks.page.failed = false;
});

afterEach(cleanup);

describe('PlanView', () => {
  it('points a guest at sign-in instead of an empty history', () => {
    render(<PlanView />);

    expect(screen.getByText('سجِّل الدُّخول لعرض اشتراكك')).toBeInTheDocument();
    expect(screen.queryByText(PLAN_CARD_COPY.historyTitle)).not.toBeInTheDocument();
  });

  it('draws the plan and every activation without standing meters', () => {
    mocks.session.user = { id: 'u1' };
    mocks.page.plan = {
      state: { ...freeState, plan: 'pro', expiresAt: '2026-11-21T12:00:00.000Z' },
      limits: freeLimits,
      activations: [
        {
          id: 'a1',
          plan: 'pro',
          amountCents: 1200,
          currency: 'USD',
          method: 'shamcash',
          note: 'تحويل',
          activatedAt: '2026-10-21T12:00:00.000Z',
          expiresAt: '2026-11-21T12:00:00.000Z',
        },
      ],
    };

    render(<PlanView />);

    // Owned-item caps are not drawn here: only the AI counters stay on the card.
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.queryByText(PLAN_CARD_COPY.capAxis)).not.toBeInTheDocument();
    expect(screen.queryByText('تطبيقات MCP (شهريًّا)')).not.toBeInTheDocument();
    expect(screen.queryByText('1 / 5')).not.toBeInTheDocument();
    expect(screen.queryByText('20%')).not.toBeInTheDocument();

    expect(screen.getByText('الخطَّة المدفوعة')).toBeInTheDocument();
    expect(screen.getByText('$12')).toBeInTheDocument();
    expect(screen.getByText('ShamCash')).toBeInTheDocument();
    expect(screen.getByText('«تحويل»')).toBeInTheDocument();
  });

  it('names the plan for a member holding nothing and still draws no standing meter', () => {
    mocks.session.user = { id: 'u1' };
    mocks.page.plan = {
      state: freeState,
      limits: freeLimits.map((item) => ({ ...item, used: 0, remaining: item.cap })),
      activations: [],
    };

    render(<PlanView />);

    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.queryByText(PLAN_CARD_COPY.capAxis)).not.toBeInTheDocument();
    expect(screen.getByText(PLAN_CARD_COPY.planFree)).toBeInTheDocument();
    expect(
      screen.getByText(PLAN_CARD_COPY.historyEmpty.replace('{plan}', PLAN_CARD_COPY.planFree))
    ).toBeInTheDocument();
  });

  it('keeps the payment note off the page', () => {
    mocks.session.user = { id: 'u1' };
    mocks.page.plan = { state: freeState, limits: freeLimits, activations: [] };

    render(<PlanView />);

    expect(screen.queryByText(/يدويّ بعد تأكيد الدَّفعة/)).not.toBeInTheDocument();
  });

  it('reports an Admin as unlimited, with no bar to fill', () => {
    mocks.session.user = { id: 'admin-1' };
    mocks.page.plan = {
      state: { ...freeState, unlimited: true },
      limits: freeLimits,
      activations: [],
    };

    render(<PlanView />);

    expect(screen.getAllByText('غير محدود').length).toBeGreaterThan(0);
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    // An Admin has no payments to show, but they are not on the free plan.
    expect(screen.getByText(/خطتك غير محدودة، ولم يُسجَّل أي دفع/)).toBeInTheDocument();
    expect(screen.queryByText(/أنت على الخط/)).not.toBeInTheDocument();
  });

  it('offers the retry when the read failed and there is nothing to show', () => {
    mocks.session.user = { id: 'u1' };
    mocks.page.failed = true;

    render(<PlanView />);

    expect(screen.getByRole('alert')).toHaveTextContent('تعذّر تحميل بيانات اشتراكك.');
    expect(screen.getByRole('button', { name: /إعادة المحاولة/ })).toBeInTheDocument();
  });
});
