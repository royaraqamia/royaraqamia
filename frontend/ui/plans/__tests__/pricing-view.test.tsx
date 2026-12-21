import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { PlanCatalog, UsageState } from '@/shared/contracts/plans';

const mocks = vi.hoisted(() => ({
  session: { user: null as { id: string } | null, isLoading: false },
  usage: {
    state: null as UsageState | null,
    loading: false,
    fresh: true,
    refreshing: false,
    failed: false,
    reload: vi.fn(),
  },
}));

vi.mock('@/frontend/state/session-provider', () => ({
  useSession: () => mocks.session,
}));

vi.mock('@/frontend/state/plans/use-my-plan', () => ({
  useMyUsage: () => mocks.usage,
}));

vi.mock('@/frontend/shared/constants', () => ({
  getWhatsAppUrl: (message: string) => `https://wa.me/100?text=${encodeURIComponent(message)}`,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
  }),
  usePathname: () => '/pricing',
  useSearchParams: () => new URLSearchParams(),
}));

import { PricingView } from '../pricing-view';

/**
 * A catalog that matches nothing in the seeded migration, so a number showing
 * up here proves the page reads the catalog instead of its own copy. The
 * assistant's two windows and the connected-app ceilings are deliberately
 * unlike the seeded ones for the same reason.
 */
const catalog: PlanCatalog = {
  settings: {
    priceCents: 1200,
    currency: 'USD',
    durationDays: 30,
  },
  limits: [
    { key: 'habits', label: 'العادات', visitorCap: 1, freeCap: 6, proCap: 66, sortOrder: 10 },
    { key: 'expenses', label: 'المصروفات', visitorCap: 1, freeCap: 6, proCap: 66, sortOrder: 20 },
    { key: 'budgets', label: 'الميزانيات', visitorCap: 1, freeCap: 6, proCap: 66, sortOrder: 30 },
    {
      key: 'short_links',
      label: 'الروابط المختصرة',
      visitorCap: 1,
      freeCap: 6,
      proCap: 66,
      sortOrder: 40,
    },
    {
      key: 'community_published',
      label: 'المنشورات المنشورة',
      visitorCap: 0,
      freeCap: 6,
      proCap: 66,
      sortOrder: 50,
    },
    {
      key: 'quran_bookmarks',
      label: 'علامات القرآن',
      visitorCap: 1,
      freeCap: 6,
      proCap: 66,
      sortOrder: 70,
    },
    { key: 'notes', label: 'الملاحظات', visitorCap: 1, freeCap: 6, proCap: 66, sortOrder: 80 },
    {
      key: 'mcp_connected_apps',
      label: 'التَّطبيقات المتَّصلة',
      visitorCap: 0,
      freeCap: 1,
      proCap: 12,
      sortOrder: 90,
    },
    {
      key: 'mcp_inbound_apps',
      label: 'تطبيقات MCP (شهريًّا)',
      visitorCap: 0,
      freeCap: 1,
      proCap: 10,
      sortOrder: 91,
    },
    {
      key: 'mcp_outbound_apps',
      label: 'تطبيقات خارجيَّة (شهريًّا)',
      visitorCap: 0,
      freeCap: 1,
      proCap: 10,
      sortOrder: 92,
    },
  ],
  counters: [
    {
      key: 'chat.agent.turn',
      label: 'طلب للمساعد الذكي',
      window: 'daily',
      visitorCap: 0,
      freeCap: 5,
      proCap: 0,
      secondaryWindow: 'monthly',
      secondaryFreeCap: 30,
      secondaryProCap: 300,
      sortOrder: 5,
    },
    {
      key: 'scanner.scan',
      label: 'تنزيل وسائط',
      window: 'lifetime',
      visitorCap: 1,
      freeCap: 5,
      proCap: 55,
      sortOrder: 10,
    },
  ],
  quotas: [
    {
      key: 'news.story.cards',
      label: 'بطاقات أخبار في الصفحة',
      visitorCap: 1,
      freeCap: 6,
      proCap: 66,
      sortOrder: 10,
    },
  ],
};

function usage(overrides: Partial<UsageState>): UsageState {
  return {
    plan: 'free',
    unlimited: false,
    expiresAt: null,
    counters: [],
    ...overrides,
  };
}

beforeEach(() => {
  mocks.session.user = null;
  mocks.session.isLoading = false;
  mocks.usage.state = null;
  mocks.usage.loading = false;
  mocks.usage.fresh = true;
  mocks.usage.refreshing = false;
});

afterEach(cleanup);

describe('PricingView', () => {
  it("states the free plan's assistant allowance, its two windows from the catalog", () => {
    render(<PricingView catalog={catalog} />);

    expect(screen.getByText('5 طلبات AI يوميًّا، و30 طلبًا شهريًّا.')).toBeInTheDocument();
  });

  it("states the paid plan's assistant allowance, its window from the catalog", () => {
    render(<PricingView catalog={catalog} />);

    expect(screen.getByText('300 طلب AI شهريًّا بلا حد يومي.')).toBeInTheDocument();
  });

  it('states the connected-app ceiling as one number, the catalog’s smaller direction', () => {
    render(<PricingView catalog={catalog} />);

    expect(screen.getByText('يمكنك ربط تطبيق خارجي واحد فقط.')).toBeInTheDocument();
    expect(screen.getByText('يمكنك ربط 10 تطبيقات خارجيَّة.')).toBeInTheDocument();
  });

  it('moves the connected-app number down with a direction that falls behind', () => {
    // The card states one number for a pool with two directions, so it prints the
    // smaller: a card that kept saying ten while a direction allowed three would
    // promise an allowance the database refuses.
    const drifted: PlanCatalog = {
      ...catalog,
      limits: catalog.limits.map((limit) =>
        limit.key === 'mcp_outbound_apps' ? { ...limit, proCap: 3 } : limit
      ),
    };

    render(<PricingView catalog={drifted} />);

    expect(screen.getByText('يمكنك ربط 3 تطبيقات خارجيَّة.')).toBeInTheDocument();
    expect(screen.queryByText(/10 تطبيقات/)).not.toBeInTheDocument();
  });

  it('sells the top-up bundle as a refill of the monthly allowance', () => {
    render(<PricingView catalog={catalog} />);

    expect(screen.getByText(/تعبئة 150 طلبًا/)).toBeInTheDocument();
    expect(screen.getByText(/بـ \$5 فقط/)).toBeInTheDocument();
  });

  it('stops listing the counted actions it no longer promises in numbers', () => {
    render(<PricingView catalog={catalog} />);

    // The bullets are gone on purpose: the plan page states the allowance a member
    // is actually consuming, and a refusal names what is left.
    expect(screen.queryByText(/تنزيلات/)).not.toBeInTheDocument();
    expect(screen.queryByText(/عمليات مسح/)).not.toBeInTheDocument();
    expect(screen.queryByText(/سور/)).not.toBeInTheDocument();
    expect(screen.queryByText(/بطاقات في/)).not.toBeInTheDocument();
    expect(screen.queryByText(/دعم مباشر عبر واتساب/)).not.toBeInTheDocument();
    expect(screen.queryByText(/تحسين خدمات Google/)).not.toBeInTheDocument();

    // Nor is a per-service cap or the per-turn app calls sold here: both are
    // enforced and named where the member meets the wall.
    expect(screen.queryByText(/عنصر من كل خدمة/)).not.toBeInTheDocument();
    expect(screen.queryByText(/رسالة صوتيَّة/)).not.toBeInTheDocument();
    expect(screen.queryByText(/استدعاءات تطبيقات/)).not.toBeInTheDocument();
  });

  it('sends a guest from the free card straight to the sign-in page', () => {
    render(<PricingView catalog={catalog} />);

    // The free card is a door into the product, so it does not spend a dialogue
    // asking the question first; the plans are where signing in returns them.
    const cta = screen.getByRole('link', { name: 'ابدأ مجَّانًا' });
    expect(cta).toHaveAttribute('href', '/auth/login?redirect=/pricing');

    fireEvent.click(cta);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('sends the paid pill to the subscribe form through the same prompt', () => {
    render(<PricingView catalog={catalog} />);

    // No WhatsApp hand-off: the request becomes a row an Admin can answer.
    expect(
      screen.queryAllByRole('link').filter((link) => link.getAttribute('href')?.includes('wa.me'))
    ).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'اشترِك الآن' }));

    expect(screen.getByRole('link', { name: 'تسجيل الدُّخول' })).toHaveAttribute(
      'href',
      '/auth/login?redirect=%2Fpricing%2Fsubscribe'
    );
  });

  it('closes the free card for a member who already has it', () => {
    mocks.session.user = { id: 'u1' };
    mocks.usage.state = usage({ plan: 'free' });
    render(<PricingView catalog={catalog} />);

    expect(screen.getByText('الخطَّة الحاليَّة')).toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByRole('link', { name: 'ابدأ مجَّانًا' })).not.toBeInTheDocument();

    // The paid plan is still theirs to buy.
    expect(screen.getByRole('link', { name: 'اشترِك الآن' })).toBeInTheDocument();
  });

  it('marks the paid plan as current and drops the free card action for a member', () => {
    mocks.session.user = { id: 'u1' };
    mocks.usage.state = usage({ plan: 'pro' });
    render(<PricingView catalog={catalog} />);

    expect(screen.getByText('الخطَّة الحاليَّة')).toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByRole('link', { name: 'اشترِك الآن' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'ابدأ مجَّانًا' })).not.toBeInTheDocument();
  });

  it('uses the cached plan for both pills before a fresh allowance answer', () => {
    mocks.session.user = { id: 'u1' };
    mocks.usage.state = usage({ plan: 'free' });
    mocks.usage.fresh = false;
    render(<PricingView catalog={catalog} />);

    expect(screen.getByText('الخطَّة الحاليَّة')).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('link', { name: 'اشترِك الآن' })).toHaveAttribute(
      'href',
      '/pricing/subscribe'
    );
  });

  it('holds both plan actions pending until there is any allowance answer', () => {
    mocks.session.user = { id: 'u1' };
    mocks.usage.state = null;
    render(<PricingView catalog={catalog} />);

    expect(screen.queryByRole('link', { name: 'اشترِك الآن' })).not.toBeInTheDocument();
    expect(screen.getAllByLabelText('جاري تحديد خطَّتك')).toHaveLength(2);
  });

  it('sells the two plans and nothing else', () => {
    render(<PricingView catalog={catalog} />);

    expect(screen.getByRole('heading', { level: 1, name: 'خطط التَّسعير' })).toBeInTheDocument();
    expect(screen.getByText('موصَى به لك')).toBeInTheDocument();

    // The reference tables, the FAQ and the closing call to action live on
    // `/account/faq` or nowhere; the plans and the visitor line are the page.
    expect(screen.queryByText(/ما يستهلك الرصيد/)).not.toBeInTheDocument();
    expect(screen.queryByText(/ما يمكنك حفظه/)).not.toBeInTheDocument();
    expect(screen.queryByText(/أسئلة شائعة/)).not.toBeInTheDocument();
    expect(screen.queryByText(/جاهز للبدء/)).not.toBeInTheDocument();
  });
});
