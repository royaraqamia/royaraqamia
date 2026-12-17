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

describe('FollowButton accessible name', () => {
  it('names the member in the label, falling back to the handle', () => {
    render(<FollowButton username="sara" initialState="not_following" signedIn />);

    expect(screen.getByRole('button', { name: 'متابعة @sara' })).toHaveTextContent('متابعة');
  });

  it('uses the member display name when there is one', () => {
    render(<FollowButton username="sara" name="سارة" initialState="not_following" signedIn />);

    expect(screen.getByRole('button', { name: 'متابعة سارة' })).toHaveTextContent('متابعة');
  });

  it('gives two roster rows different accessible names', () => {
    render(
      <>
        <FollowButton username="sara" name="سارة" initialState="not_following" signedIn />
        <FollowButton username="omar" name="عمر" initialState="not_following" signedIn />
      </>
    );

    const names = screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'));
    expect(names).toEqual(['متابعة سارة', 'متابعة عمر']);
    expect(new Set(names).size).toBe(2);
  });

  it('names the guest follow face and keeps the visible action first', () => {
    render(
      <FollowButton username="sara" name="سارة" initialState="not_following" signedIn={false} />
    );

    const button = screen.getByRole('button', { name: 'متابعة سارة' });
    expect(button).toHaveTextContent('متابعة');
    expect(button.getAttribute('aria-label')).toMatch(/^متابعة /);
  });

  it('names each signed-in face after the visible action', () => {
    const faces: Array<{ initialState: 'blocked' | 'following' | 'not_following'; name: string }> =
      [
        { initialState: 'blocked', name: 'إلغاء الحظر سارة' },
        { initialState: 'following', name: 'إلغاء المتابعة سارة' },
        { initialState: 'not_following', name: 'متابعة سارة' },
      ];

    for (const face of faces) {
      const { unmount } = render(
        <FollowButton
          username="sara"
          name="سارة"
          initialState={face.initialState}
          memberId="m-1"
          signedIn
        />
      );
      const button = screen.getByRole('button', { name: face.name });
      expect(button.getAttribute('aria-label')).toBe(face.name);
      expect(button.getAttribute('aria-label')?.startsWith(button.textContent ?? '\0')).toBe(true);
      unmount();
    }
  });
});

describe('FollowButton client cache', () => {
  it('refreshes the route after a follow the server accepted', async () => {
    api.followMember.mockResolvedValue({ success: true, state: 'following' });

    render(<FollowButton username="sara" initialState="not_following" signedIn />);
    fireEvent.click(screen.getByRole('button', { name: 'متابعة @sara' }));

    expect(await screen.findByRole('button', { name: 'إلغاء المتابعة @sara' })).toBeEnabled();
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('refreshes the route after an unfollow the server accepted', async () => {
    api.unfollowMember.mockResolvedValue({ success: true, state: 'not_following' });

    render(<FollowButton username="sara" initialState="following" signedIn />);
    fireEvent.click(screen.getByRole('button', { name: 'إلغاء المتابعة @sara' }));
    fireEvent.click(await screen.findByRole('button', { name: 'نعم، إلغاء المتابعة' }));

    expect(await screen.findByRole('button', { name: 'متابعة @sara' })).toBeEnabled();
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('refreshes the route after a block is lifted', async () => {
    api.unblockMember.mockResolvedValue(undefined);

    render(<FollowButton username="sara" memberId="member-1" initialState="blocked" signedIn />);
    fireEvent.click(screen.getByRole('button', { name: 'إلغاء الحظر @sara' }));

    expect(await screen.findByRole('button', { name: 'متابعة @sara' })).toBeEnabled();
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('does not refresh after a refused write', async () => {
    api.followMember.mockResolvedValue({
      success: false,
      state: 'not_following',
      error: 'لا يمكن متابعة هذا العضو.',
    });

    render(<FollowButton username="sara" initialState="not_following" signedIn />);
    fireEvent.click(screen.getByRole('button', { name: 'متابعة @sara' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('لا يمكن متابعة هذا العضو.');
    expect(router.refresh).not.toHaveBeenCalled();
  });
});

describe('FollowButton busy label', () => {
  it('names the follow while the follow is being written', async () => {
    const follow = deferred();
    api.followMember.mockReturnValue(follow.promise);

    render(<FollowButton username="sara" initialState="not_following" signedIn />);
    fireEvent.click(screen.getByRole('button', { name: 'متابعة @sara' }));

    expect(await screen.findByRole('button', { name: 'جاري المتابعة... @sara' })).toBeDisabled();

    follow.release({ success: true, state: 'following' });
    expect(await screen.findByRole('button', { name: 'إلغاء المتابعة @sara' })).toBeEnabled();
  });

  it('names the unfollow while the unfollow is being written', async () => {
    const unfollow = deferred();
    api.unfollowMember.mockReturnValue(unfollow.promise);

    render(<FollowButton username="sara" initialState="following" signedIn />);
    fireEvent.click(screen.getByRole('button', { name: 'إلغاء المتابعة @sara' }));
    fireEvent.click(await screen.findByRole('button', { name: 'نعم، إلغاء المتابعة' }));

    expect(
      await screen.findByRole('button', { name: 'جاري إلغاء المتابعة... @sara' })
    ).toBeDisabled();

    unfollow.release({ success: true, state: 'not_following' });
    expect(await screen.findByRole('button', { name: 'متابعة @sara' })).toBeEnabled();
  });

  it('names the unblock while the block is being lifted', async () => {
    const unblock = deferred();
    api.unblockMember.mockReturnValue(unblock.promise);

    render(<FollowButton username="sara" memberId="member-1" initialState="blocked" signedIn />);
    fireEvent.click(screen.getByRole('button', { name: 'إلغاء الحظر @sara' }));

    expect(await screen.findByRole('button', { name: 'جاري إلغاء الحظر... @sara' })).toBeDisabled();
    expect(api.unblockMember).toHaveBeenCalledWith('member-1');

    unblock.release({ success: true, state: 'not_following' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'متابعة @sara' })).toBeEnabled());
  });
});
