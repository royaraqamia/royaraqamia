import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { UsageState } from '@/shared/contracts/plans';

const mocks = vi.hoisted(() => ({
  session: {
    user: null as { id: string } | null,
    isLoading: false as boolean,
  },
  usage: {
    state: null as UsageState | null,
    loading: false as boolean,
    fresh: true as boolean,
    refreshing: false as boolean,
    failed: false as boolean,
    reload: vi.fn(),
  },
}));

vi.mock('@/frontend/state/session-provider', () => ({
  useSession: () => mocks.session,
}));

vi.mock('@/frontend/state/plans/use-my-plan', () => ({
  useMyUsage: () => mocks.usage,
}));

import { UsageCard } from '../usage-card';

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
    {
      key: 'scanner.scan',
      label: 'مسح رمز',
      window: 'daily',
      cap: 5,
      used: 1,
      remaining: 4,
    },
  ],
};

beforeEach(() => {
  mocks.session.user = null;
  mocks.session.isLoading = false;
  mocks.usage.state = null;
  mocks.usage.loading = false;
  mocks.usage.fresh = true;
  mocks.usage.refreshing = false;
  mocks.usage.failed = false;
});

afterEach(cleanup);

describe('UsageCard', () => {
  it('renders nothing at all for a visitor', () => {
    const { container } = render(<UsageCard />);

    expect(container).toBeEmptyDOMElement();
  });

  it('states the plan and links to the page that details it', () => {
    mocks.session.user = { id: 'u1' };
    mocks.usage.state = freeState;

    render(<UsageCard />);

    expect(screen.getByText('الاشتراك والاستهلاك')).toBeInTheDocument();
    expect(screen.getByText('الخطَّة المجانيَّة')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /التَّفاصيل والسِّجل/ })).toHaveAttribute(
      'href',
      '/account/plan'
    );
    // A free member is nudged to the page that sells the upgrade.
    expect(screen.getByRole('link', { name: /ترقية الخطَّة/ })).toHaveAttribute('href', '/pricing');
    // The per-item numbers live on `/account/plan` only.
    expect(screen.queryByText('تنزيل وسائط')).not.toBeInTheDocument();
    expect(screen.queryByText('2 / 5')).not.toBeInTheDocument();
  });

  it('drops the upgrade nudge once the plan is paid', () => {
    mocks.session.user = { id: 'u1' };
    mocks.usage.state = {
      ...freeState,
      plan: 'pro',
      counters: [
        {
          key: 'scanner.scan',
          label: 'تنزيل وسائط',
          window: 'lifetime',
          cap: 50,
          used: 2,
          remaining: 48,
        },
      ],
      expiresAt: '2026-11-21T12:00:00.000Z',
    };

    render(<UsageCard />);

    expect(screen.getByText('الخطَّة المدفوعة')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /ترقية الخطَّة/ })).not.toBeInTheDocument();
  });

  it('holds the upgrade link until the allowance read is fresh', () => {
    mocks.session.user = { id: 'u1' };
    mocks.usage.state = freeState;
    mocks.usage.fresh = false;
    const { rerender } = render(<UsageCard />);

    expect(screen.getByRole('link', { name: /التَّفاصيل والسِّجل/ })).toHaveAttribute(
      'href',
      '/account/plan'
    );
    expect(screen.queryByRole('link', { name: /ترقية الخطَّة/ })).not.toBeInTheDocument();

    mocks.usage.fresh = true;
    rerender(<UsageCard />);

    expect(screen.getByRole('link', { name: /ترقية الخطَّة/ })).toHaveAttribute('href', '/pricing');
  });

  it('keeps the plan link when the usage read failed', () => {
    mocks.session.user = { id: 'u1' };
    mocks.usage.failed = true;

    render(<UsageCard />);

    expect(screen.getByRole('link', { name: /التَّفاصيل والسِّجل/ })).toHaveAttribute(
      'href',
      '/account/plan'
    );
    expect(screen.getByRole('button', { name: /إعادة المحاولة/ })).toBeInTheDocument();
    expect(screen.queryByText('الخطَّة المجانيَّة')).not.toBeInTheDocument();
  });

  it('reports an Admin as unlimited', () => {
    mocks.session.user = { id: 'admin-1' };
    mocks.usage.state = { ...freeState, unlimited: true };

    render(<UsageCard />);

    expect(screen.getByText('غير محدود')).toBeInTheDocument();
  });
});
