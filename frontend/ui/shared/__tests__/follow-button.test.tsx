import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { FollowButton } from '../follow-button';
import type { FollowToggleResponse } from '@/shared/contracts/follows';

const { api, live, router } = vi.hoisted(() => ({
  api: {
    followMember: vi.fn(),
    unfollowMember: vi.fn(),
    unblockMember: vi.fn(),
  },
  live: { publishFollowCounts: vi.fn() },
  router: { refresh: vi.fn() },
}));

vi.mock('@/frontend/api/follows', () => api);
vi.mock('@/frontend/shared/follow-live', () => live);
vi.mock('next/navigation', () => ({ useRouter: () => router }));

/** A write that stays in flight until the test releases it. */
function deferred() {
  let release: (body: FollowToggleResponse) => void = () => {};
  const promise = new Promise<FollowToggleResponse>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('FollowButton client cache', () => {
  it('refreshes the route after a follow the server accepted', async () => {
    api.followMember.mockResolvedValue({ success: true, state: 'following' });

    render(<FollowButton username="sara" initialState="not_following" signedIn />);
    fireEvent.click(screen.getByRole('button', { name: 'متابعة' }));

    expect(await screen.findByRole('button', { name: 'إلغاء المتابعة' })).toBeEnabled();
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('refreshes the route after an unfollow the server accepted', async () => {
    api.unfollowMember.mockResolvedValue({ success: true, state: 'not_following' });

    render(<FollowButton username="sara" initialState="following" signedIn />);
    fireEvent.click(screen.getByRole('button', { name: 'إلغاء المتابعة' }));
    fireEvent.click(await screen.findByRole('button', { name: 'نعم، إلغاء المتابعة' }));

    expect(await screen.findByRole('button', { name: 'متابعة' })).toBeEnabled();
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('refreshes the route after a block is lifted', async () => {
    api.unblockMember.mockResolvedValue(undefined);

    render(<FollowButton username="sara" memberId="member-1" initialState="blocked" signedIn />);
    fireEvent.click(screen.getByRole('button', { name: 'إلغاء الحظر' }));

    expect(await screen.findByRole('button', { name: 'متابعة' })).toBeEnabled();
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('does not refresh after a refused write', async () => {
    api.followMember.mockResolvedValue({
      success: false,
      state: 'not_following',
      error: 'لا يمكن متابعة هذا العضو.',
    });

    render(<FollowButton username="sara" initialState="not_following" signedIn />);
    fireEvent.click(screen.getByRole('button', { name: 'متابعة' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('لا يمكن متابعة هذا العضو.');
    expect(router.refresh).not.toHaveBeenCalled();
  });
});

describe('FollowButton busy label', () => {
  it('names the follow while the follow is being written', async () => {
    const follow = deferred();
    api.followMember.mockReturnValue(follow.promise);

    render(<FollowButton username="sara" initialState="not_following" signedIn />);
    fireEvent.click(screen.getByRole('button', { name: 'متابعة' }));

    expect(await screen.findByRole('button', { name: 'جاري المتابعة...' })).toBeDisabled();

    follow.release({ success: true, state: 'following' });
    expect(await screen.findByRole('button', { name: 'إلغاء المتابعة' })).toBeEnabled();
  });

  it('names the unfollow while the unfollow is being written', async () => {
    const unfollow = deferred();
    api.unfollowMember.mockReturnValue(unfollow.promise);

    render(<FollowButton username="sara" initialState="following" signedIn />);
    fireEvent.click(screen.getByRole('button', { name: 'إلغاء المتابعة' }));
    fireEvent.click(await screen.findByRole('button', { name: 'نعم، إلغاء المتابعة' }));

    expect(await screen.findByRole('button', { name: 'جاري إلغاء المتابعة...' })).toBeDisabled();

    unfollow.release({ success: true, state: 'not_following' });
    expect(await screen.findByRole('button', { name: 'متابعة' })).toBeEnabled();
  });

  it('names the unblock while the block is being lifted', async () => {
    const unblock = deferred();
    api.unblockMember.mockReturnValue(unblock.promise);

    render(<FollowButton username="sara" memberId="member-1" initialState="blocked" signedIn />);
    fireEvent.click(screen.getByRole('button', { name: 'إلغاء الحظر' }));

    expect(await screen.findByRole('button', { name: 'جاري إلغاء الحظر...' })).toBeDisabled();
    expect(api.unblockMember).toHaveBeenCalledWith('member-1');

    unblock.release({ success: true, state: 'not_following' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'متابعة' })).toBeEnabled());
  });
});
