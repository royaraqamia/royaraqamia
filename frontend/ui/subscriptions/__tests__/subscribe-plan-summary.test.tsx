import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

import { SubscribePlanSummary } from '../subscribe-plan-summary';

afterEach(cleanup);

describe('SubscribePlanSummary', () => {
  it('opens the card with the page heading, like the other form pages', () => {
    render(<SubscribePlanSummary price="$10" />);

    expect(
      screen.getByRole('heading', { level: 1, name: 'الاشتراك في الخطَّة المدفوعة' })
    ).toBeInTheDocument();
  });

  it('closes the card with a labelled fee, the price, and its period', () => {
    render(<SubscribePlanSummary price="$10" />);

    expect(screen.getByText('رسوم الاستثمار')).toBeInTheDocument();
    expect(screen.getByText('$10')).toBeInTheDocument();
    expect(screen.getByText('شهريًّا')).toBeInTheDocument();
  });

  it('says nothing the pricing page stopped selling', () => {
    render(<SubscribePlanSummary price="$10" />);

    // The pricing card no longer states the per-service cap, so this card does not
    // either: two pages selling different versions of the same plan is the drift
    // this test exists to catch.
    expect(screen.queryByText(/عنصر من كل خدمة/)).not.toBeInTheDocument();
    expect(screen.queryByText(/خصم/)).not.toBeInTheDocument();
    expect(screen.queryByText(/تطبيقات/)).not.toBeInTheDocument();
    expect(screen.queryByText(/رسالة صوتيَّة/)).not.toBeInTheDocument();
  });
});
