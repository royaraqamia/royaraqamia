import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';

import type { FollowToggleResponse } from '@/shared/contracts/follows';

const mocks = vi.hoisted(() => ({
  getFollowState: vi.fn(),
  publishFollowCounts: vi.fn(),
  router: { refresh: vi.fn() },
  identity: {
    value: {
      identity: 'user:u-1',
      sessionUserId: 'u-1' as string | null,
      hasSession: true,
      isLoading: false,
      isUnconfirmed: false,
    },
  },
}));

vi.mock('@/frontend/api/follows', () => ({
  getFollowState: (...args: unknown[]) => mocks.getFollowState(...args),
  followMember: vi.fn(),
  unfollowMember: vi.fn(),
  unblockMember: vi.fn(),
}));

vi.mock('@/frontend/shared/follow-live', () => ({
  publishFollowCounts: (...args: unknown[]) => mocks.publishFollowCounts(...args),
  useFollowCounts: (initial: unknown) => initial,
}));

vi.mock('@/frontend/state/use-local-identity', () => ({
  useLocalIdentity: () => mocks.identity.value,
}));

vi.mock('next/navigation', () => ({ useRouter: () => mocks.router }));

import { ProfileFollowBadge, ProfileFollowButton } from '@/frontend/ui/shared/profile-follow-state';

type LocalIdentity = typeof mocks.identity.value;

function asViewer(overrides: Partial<LocalIdentity> = {}) {
  mocks.identity.value = {
    identity: 'user:u-1',
    sessionUserId: 'u-1',
    hasSession: true,
    isLoading: false,
    isUnconfirmed: false,
    ...overrides,
  };
}

function answer(overrides: Partial<FollowToggleResponse> = {}): FollowToggleResponse {
  return {
    success: true,
    state: 'not_following',
    counts: { followers: 3, following: 4 },
    followsYou: false,
    ...overrides,
  };
}

/** The tab regaining focus, which is what asks the standing read again. */
async function returnToTab() {
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
  });
}

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  asViewer();
});

/**
 * The profile's standing left the server render when the document became
 * public (ADR-0255's 2026-12-13 amendment). These are the properties that make
 * that safe: the control is pending rather than guessed, the answer is the
 * server's, and the read is asked again on every mount so a cached copy is
 * never painted as the standing.
 */
describe('ProfileFollowButton', () => {
  it('stands pending until the server answers the standing', () => {
    mocks.getFollowState.mockReturnValue(new Promise(() => {}));

    const { container } = render(<ProfileFollowButton username="pending-sara" memberId="m-1" />);

    expect(container.querySelector('[data-visual="profile-follow-pending"]')).not.toBeNull();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('draws the server’s answer, not a guess', async () => {
    mocks.getFollowState.mockResolvedValue(answer({ state: 'following', followsYou: true }));

    render(<ProfileFollowButton username="sara" memberId="m-1" />);

    expect(await screen.findByRole('button', { name: 'إلغاء المتابعة @sara' })).toBeEnabled();
    expect(mocks.getFollowState).toHaveBeenCalledWith('sara');
  });

  it('leaves the counts to the document and the write, not to a read that may be older', async () => {
    mocks.getFollowState.mockResolvedValue(answer({ counts: { followers: 9, following: 2 } }));

    render(<ProfileFollowButton username="sara" memberId="m-1" />);

    await screen.findByRole('button', { name: 'متابعة @sara' });
    expect(mocks.publishFollowCounts).not.toHaveBeenCalled();
  });

  it('never paints a previous answer from the device: a remount asks again', async () => {
    mocks.getFollowState.mockResolvedValue(answer({ state: 'following' }));

    render(<ProfileFollowButton username="sara" memberId="m-1" />);
    await screen.findByRole('button', { name: 'إلغاء المتابعة @sara' });
    cleanup();

    mocks.getFollowState.mockResolvedValue(answer({ state: 'not_following' }));
    render(<ProfileFollowButton username="sara" memberId="m-1" />);

    expect(await screen.findByRole('button', { name: 'متابعة @sara' })).toBeEnabled();
    expect(mocks.getFollowState).toHaveBeenCalledTimes(2);
  });

  it('follows another tab’s change when the focus read answers', async () => {
    mocks.getFollowState.mockResolvedValueOnce(answer({ state: 'following' }));
    render(<ProfileFollowButton username="focus-flip" memberId="m-1" />);
    expect(await screen.findByRole('button', { name: 'إلغاء المتابعة @focus-flip' })).toBeEnabled();

    // Another tab unfollowed; this one regains focus and the server says so.
    mocks.getFollowState.mockResolvedValueOnce(answer({ state: 'not_following' }));
    await returnToTab();

    expect(await screen.findByRole('button', { name: 'متابعة @focus-flip' })).toBeEnabled();
    expect(mocks.getFollowState).toHaveBeenCalledTimes(2);
  });

  it('stands pending while the focus read is in flight, not on its last answer', async () => {
    mocks.getFollowState.mockResolvedValueOnce(answer({ state: 'following' }));
    const { container } = render(<ProfileFollowButton username="focus-pending" memberId="m-1" />);
    expect(
      await screen.findByRole('button', { name: 'إلغاء المتابعة @focus-pending' })
    ).toBeEnabled();

    // The revalidation never answers: the pre-write button must not stay up.
    mocks.getFollowState.mockReturnValue(new Promise(() => {}));
    await returnToTab();

    expect(container.querySelector('[data-visual="profile-follow-pending"]')).not.toBeNull();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('draws the owner as «أنت» without reading a standing', () => {
    render(<ProfileFollowButton username="sara" memberId="u-1" />);

    expect(screen.getByText('أنت')).toBeInTheDocument();
    expect(mocks.getFollowState).not.toHaveBeenCalled();
  });

  it('gives a guest the follow button and no read', () => {
    asViewer({ sessionUserId: null, hasSession: false });

    render(<ProfileFollowButton username="sara" memberId="m-1" />);

    expect(screen.getByRole('button', { name: 'متابعة @sara' })).toBeInTheDocument();
    expect(mocks.getFollowState).not.toHaveBeenCalled();
  });

  it('draws the cached standing for an unconfirmed member offline', async () => {
    mocks.getFollowState.mockResolvedValueOnce(answer({ state: 'following' }));
    const first = render(<ProfileFollowButton username="offline-sara" memberId="m-1" />);
    await screen.findByRole('button', { name: 'إلغاء المتابعة @offline-sara' });
    first.unmount();

    asViewer({ sessionUserId: null, hasSession: false, isUnconfirmed: true });
    mocks.getFollowState.mockRejectedValue(new Error('offline'));
    render(<ProfileFollowButton username="offline-sara" memberId="m-1" />);

    expect(
      await screen.findByRole('button', { name: 'إلغاء المتابعة @offline-sara' })
    ).toBeEnabled();
  });
});

describe('ProfileFollowBadge', () => {
  it('draws the reverse edge the read answered', async () => {
    mocks.getFollowState.mockResolvedValue(answer({ followsYou: true }));

    render(<ProfileFollowBadge username="sara" memberId="m-1" />);

    expect(await screen.findByText('يتابعك')).toBeInTheDocument();
  });

  it('draws nothing while the focus read is in flight', async () => {
    mocks.getFollowState.mockResolvedValueOnce(answer({ followsYou: true }));
    render(<ProfileFollowBadge username="badge-refresh" memberId="m-1" />);
    expect(await screen.findByText('يتابعك')).toBeInTheDocument();

    mocks.getFollowState.mockReturnValue(new Promise(() => {}));
    await returnToTab();

    expect(screen.queryByText('يتابعك')).not.toBeInTheDocument();
  });

  it('draws nothing while the standing is unknown', () => {
    mocks.getFollowState.mockReturnValue(new Promise(() => {}));

    const { container } = render(<ProfileFollowBadge username="pending-badge" memberId="m-1" />);

    expect(container).toBeEmptyDOMElement();
  });
});
