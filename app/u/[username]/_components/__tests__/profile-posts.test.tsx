import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  drafts: [] as unknown[],
  isLoading: false,
  enabled: false,
  sessionUserId: 'user-1' as string | null,
  hasSession: true,
  isUnconfirmed: false,
}));

vi.mock('@/frontend/state/cached-read', () => ({
  useCachedRead: (options: { enabled?: boolean }) => {
    mocks.enabled = options.enabled ?? true;
    return { data: mocks.drafts, isLoading: mocks.isLoading };
  },
}));

vi.mock('@/frontend/state/use-local-identity', () => ({
  useLocalIdentity: () => ({
    identity: 'user:user-1',
    sessionUserId: mocks.sessionUserId,
    hasSession: mocks.hasSession,
    isLoading: false,
    isUnconfirmed: mocks.isUnconfirmed,
  }),
}));

vi.mock('@/frontend/api/blogpress', () => ({
  getOwnUnpublishedPosts: vi.fn(),
}));

vi.mock('../own-unpublished-posts', () => ({
  OwnUnpublishedPosts: ({ posts }: { posts: unknown[] }) => (
    <div data-testid="own-unpublished">drafts:{posts.length}</div>
  ),
}));

import { ProfilePostsSection } from '../profile-posts';

describe('ProfilePostsSection', () => {
  beforeEach(() => {
    mocks.drafts = [{ id: 'draft-1' }, { id: 'scheduled-1' }];
    mocks.isLoading = false;
    mocks.enabled = false;
    mocks.sessionUserId = 'user-1';
    mocks.hasSession = true;
    mocks.isUnconfirmed = false;
  });

  afterEach(cleanup);

  it('shows the owner their own drafts above their published posts', () => {
    render(
      <ProfilePostsSection
        memberId="user-1"
        emptyTitle="لا منشورات"
        emptyDescription="لم ينشر سارة شيئاً"
        hasPublished
      >
        <article>published card</article>
      </ProfilePostsSection>
    );

    expect(screen.getByTestId('own-unpublished')).toHaveTextContent('drafts:2');
    expect(screen.getByText('published card')).toBeInTheDocument();
    expect(mocks.enabled).toBe(true);
  });

  it('never paints the cached owner drafts on another member profile', () => {
    render(
      <ProfilePostsSection
        memberId="user-2"
        emptyTitle="لا منشورات"
        emptyDescription="لم ينشر خالد شيئاً"
        hasPublished
      >
        <article>other member post</article>
      </ProfilePostsSection>
    );

    expect(screen.queryByTestId('own-unpublished')).not.toBeInTheDocument();
    expect(screen.getByText('other member post')).toBeInTheDocument();
    expect(mocks.enabled).toBe(false);
  });

  it('shows the empty state on another member profile with no published posts', () => {
    render(
      <ProfilePostsSection
        memberId="user-2"
        emptyTitle="لا منشورات"
        emptyDescription="لم ينشر خالد شيئاً"
        hasPublished={false}
      >
        {null}
      </ProfilePostsSection>
    );

    expect(screen.queryByTestId('own-unpublished')).not.toBeInTheDocument();
    expect(screen.getByText('لا منشورات')).toBeInTheDocument();
  });

  it('does not report an owner with no published posts as empty while the drafts read is loading', () => {
    mocks.isLoading = true;
    mocks.drafts = [];
    render(
      <ProfilePostsSection
        memberId="user-1"
        emptyTitle="لا منشورات"
        emptyDescription="لم ينشر سارة شيئاً"
        hasPublished={false}
      >
        {null}
      </ProfilePostsSection>
    );

    expect(screen.queryByTestId('own-unpublished')).not.toBeInTheDocument();
    expect(screen.queryByText('لا منشورات')).not.toBeInTheDocument();
  });
});
