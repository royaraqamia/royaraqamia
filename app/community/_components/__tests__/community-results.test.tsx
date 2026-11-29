import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { CommunityResults } from '../community-results';

const emptyFeed = {
  path: '/community/following',
  posts: [],
  nextCursor: null,
  query: '',
  onLoadMore: () => {},
  isLoadingMore: false,
};

describe('CommunityResults', () => {
  it('sends a guest straight to the sign-in page, with the feed as the destination', () => {
    render(<CommunityResults {...emptyFeed} emptyKind="guest" />);

    // The empty state's next step is a link to the sign-in page — not a
    // dialogue that asks the same question first (#2045).
    expect(screen.getByRole('link', { name: 'تسجيل الدُّخول' })).toHaveAttribute(
      'href',
      '/auth/login?redirect=/community/following'
    );
  });

  it.each(['none', 'no-follows', 'guest'] as const)(
    'offers the public hub from the %s empty state',
    (emptyKind) => {
      render(<CommunityResults {...emptyFeed} emptyKind={emptyKind} />);

      expect(screen.getByRole('link', { name: 'عرض جميع المنشورات' })).toHaveAttribute(
        'href',
        '/community'
      );
    }
  );

  it('offers the hub from a search that found nothing', () => {
    render(<CommunityResults {...emptyFeed} query="غير موجود" />);

    expect(screen.getByRole('link', { name: 'عرض جميع المنشورات' })).toHaveAttribute(
      'href',
      '/community'
    );
  });
});
