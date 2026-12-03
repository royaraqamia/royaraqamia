import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

/*
 * The hub's order is a product decision, not a styling detail: on a phone the
 * roster sits between the search and the posts, so it is reachable without a
 * long scroll past the feed. The children are stubs because this file asserts
 * ordering; their own suites cover what they draw.
 */
vi.mock('@/app/community/_components/community-search', () => ({
  CommunitySearch: () => <div data-testid="hub-search" />,
}));

vi.mock('@/app/community/_components/community-index-results', () => ({
  CommunityIndexResults: () => <div data-testid="hub-feed" />,
}));

vi.mock('@/app/community/_components/community-members-responsive', () => ({
  ResponsiveCommunityMembersStrip: ({ members }: { members: unknown[] }) => (
    <div data-testid="hub-roster-strip" data-count={members.length} />
  ),
  ResponsiveCommunityMembersPanel: ({ members }: { members: unknown[] }) => (
    <div data-testid="hub-roster-panel" data-count={members.length} />
  ),
}));

import { CommunityHubBody } from '../community-hub-body';

function precedes(first: HTMLElement, second: HTMLElement): boolean {
  return Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
}

describe('CommunityHubBody', () => {
  it('puts the roster between the search and the posts on a phone', () => {
    render(
      <CommunityHubBody
        posts={[]}
        nextCursor={null}
        members={[{ id: 'u-1', username: 'ahmad' } as never]}
        membersNextCursor={null}
      />
    );

    const search = screen.getByTestId('hub-search');
    const strip = screen.getByTestId('hub-roster-strip');
    const feed = screen.getByTestId('hub-feed');
    const panel = screen.getByTestId('hub-roster-panel');

    expect(precedes(search, strip)).toBe(true);
    expect(precedes(strip, feed)).toBe(true);
    expect(precedes(feed, panel)).toBe(true);
  });

  it('hands the roster an empty list when there is no supply, so it draws nothing', () => {
    render(<CommunityHubBody posts={[]} nextCursor={null} members={[]} membersNextCursor={null} />);

    // The roster components return null for an empty list (their own suite), so
    // an empty supply leaves the page with no roster at all.
    expect(screen.getByTestId('hub-roster-strip')).toHaveAttribute('data-count', '0');
  });
});
