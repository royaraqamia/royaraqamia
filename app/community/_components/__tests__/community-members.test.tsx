import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { PublicUser } from '@/shared/contracts/users';
import { CommunityMembersPanel, CommunityMembersStrip } from '../community-members';
import { CommunityRosterStatesProvider } from '../community-roster-states';
import { clearMemoryCache } from '@/frontend/state/cached-read/memory';
import { resetReadRegistry } from '@/frontend/state/cached-read/registry';

const session = vi.hoisted(() => ({
  current: {
    user: null,
    isLoading: false,
    profileUsername: null,
    profileName: null,
    profileAvatarUrl: null,
  } as {
    user: { id: string } | null;
    isLoading: boolean;
    profileUsername: string | null;
    profileName: string | null;
    profileAvatarUrl: string | null;
  },
}));

const api = vi.hoisted(() => ({
  fetchMemberFollowStates: vi.fn(),
  fetchMemberPresence: vi.fn(),
}));

vi.mock('@/frontend/state/session-provider', () => ({
  useSession: () => session.current,
}));

vi.mock('@/frontend/api/community-members', () => ({
  fetchMemberFollowStates: (...args: unknown[]) => api.fetchMemberFollowStates(...args),
  fetchMemberPresence: (...args: unknown[]) => api.fetchMemberPresence(...args),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
}));

function member(id: string, username: string, name: string | null = username): PublicUser {
  return { id, username, name, avatar_url: null, bio: null, verified: true };
}

const roster = [
  member('u1', 'salah-talb', 'صالح طالب'),
  member('u2', 'mahmoud-hamada', 'Mahmoud Hamada'),
  member('u3', 'royaraqamia', 'رؤية رقميّة'),
];

beforeEach(() => {
  session.current = {
    user: null,
    isLoading: false,
    profileUsername: null,
    profileName: null,
    profileAvatarUrl: null,
  };
  // Each test starts with an empty device: a never-answered read from an earlier
  // test would otherwise be the shared in-flight request every later mount joins.
  clearMemoryCache();
  window.localStorage.clear();
  resetReadRegistry();
  // An unanswered read keeps the slot pending; the tests that need states
  // replace it with a resolved value before rendering.
  api.fetchMemberFollowStates.mockReset();
  api.fetchMemberFollowStates.mockImplementation(() => new Promise(() => {}));
  api.fetchMemberPresence.mockReset();
  api.fetchMemberPresence.mockResolvedValue({});
});

describe('CommunityMembersPanel', () => {
  it('keeps the roster order and adds no marker for a guest', () => {
    render(<CommunityMembersPanel members={roster} />);

    expect(api.fetchMemberPresence).not.toHaveBeenCalled();
    const rows = within(screen.getByRole('list')).getAllByRole('link');
    expect(rows.map((row) => row.getAttribute('href'))).toEqual([
      '/u/salah-talb',
      '/u/mahmoud-hamada',
      '/u/royaraqamia',
    ]);
    expect(screen.queryByText('أنت')).not.toBeInTheDocument();
  });

  it('gives a guest a follow control without asking for states', () => {
    render(<CommunityMembersPanel members={roster} signInReturnTo="/community" />);

    const buttons = screen.getAllByRole('button', { name: /^متابعة / });
    expect(buttons).toHaveLength(roster.length);
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
      'متابعة صالح طالب',
      'متابعة Mahmoud Hamada',
      'متابعة رؤية رقميّة',
    ]);
    expect(api.fetchMemberFollowStates).not.toHaveBeenCalled();

    fireEvent.click(buttons[0]!);

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('link')).toHaveAttribute(
      'href',
      '/auth/login?redirect=%2Fcommunity'
    );
  });

  it('holds the control slot while a signed-in viewer’s states load', () => {
    session.current = {
      user: { id: 'u3' },
      isLoading: false,
      profileUsername: 'royaraqamia',
      profileName: 'رؤية رقميّة',
      profileAvatarUrl: null,
    };

    render(<CommunityMembersPanel members={roster} />);

    expect(api.fetchMemberFollowStates).toHaveBeenCalledWith(['u1', 'u2', 'u3']);
    expect(screen.queryByRole('button', { name: /^متابعة / })).not.toBeInTheDocument();
    // The viewer's own row holds «أنت» instead of a control.
    expect(document.querySelectorAll('[data-visual="member-follow-pending"]')).toHaveLength(
      roster.length - 1
    );
  });

  it('draws the roster’s real controls once the one batched read answers', async () => {
    session.current = {
      user: { id: 'u3' },
      isLoading: false,
      profileUsername: 'royaraqamia',
      profileName: 'رؤية رقميّة',
      profileAvatarUrl: null,
    };
    api.fetchMemberFollowStates.mockResolvedValue({
      u1: 'following',
      u2: 'not_following',
      u3: 'self',
    });

    render(<CommunityMembersPanel members={roster} />);

    expect(
      await screen.findByRole('button', { name: 'إلغاء المتابعة صالح طالب' })
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'متابعة Mahmoud Hamada' })).toBeInTheDocument();
    expect(screen.getAllByText('أنت')).toHaveLength(1);
    expect(document.querySelectorAll('[data-visual="member-follow-pending"]')).toHaveLength(0);
  });

  it('lights the dot only for the members the presence read puts inside the window', async () => {
    session.current = {
      user: { id: 'u3' },
      isLoading: false,
      profileUsername: 'royaraqamia',
      profileName: 'رؤية رقميّة',
      profileAvatarUrl: null,
    };
    api.fetchMemberPresence.mockResolvedValue({ u1: new Date().toISOString() });

    render(<CommunityMembersPanel members={roster} />);

    const salah = screen.getByRole('link', { name: /صالح طالب/ });
    const mahmoud = screen.getByRole('link', { name: /Mahmoud Hamada/ });
    expect(await within(salah).findByText('متصل الآن')).toBeInTheDocument();
    expect(within(mahmoud).queryByText('متصل الآن')).not.toBeInTheDocument();
    expect(api.fetchMemberPresence).toHaveBeenCalledWith(['u3', 'u1', 'u2']);
  });

  it('leaves rows undrawn rather than guessing when the read fails', async () => {
    session.current = {
      user: { id: 'u3' },
      isLoading: false,
      profileUsername: 'royaraqamia',
      profileName: 'رؤية رقميّة',
      profileAvatarUrl: null,
    };
    api.fetchMemberFollowStates.mockRejectedValue(new Error('offline'));

    render(<CommunityMembersPanel members={roster} />);

    await waitFor(() => {
      expect(document.querySelectorAll('[data-visual="member-follow-pending"]')).toHaveLength(0);
    });
    expect(screen.queryByRole('button', { name: /^متابعة / })).not.toBeInTheDocument();
  });

  it('waits for the session before drawing the guest control', () => {
    session.current = {
      user: null,
      isLoading: true,
      profileUsername: null,
      profileName: null,
      profileAvatarUrl: null,
    };

    render(<CommunityMembersPanel members={roster} />);

    expect(screen.queryByRole('button', { name: /^متابعة / })).not.toBeInTheDocument();
  });

  it('pins the signed-in member first and labels only their row', () => {
    session.current = {
      user: { id: 'u3' },
      isLoading: false,
      profileUsername: 'royaraqamia',
      profileName: 'رؤية رقميّة',
      profileAvatarUrl: null,
    };

    render(<CommunityMembersPanel members={roster} />);

    const rows = within(screen.getByRole('list')).getAllByRole('link');
    expect(rows.map((row) => row.getAttribute('href'))).toEqual([
      '/u/royaraqamia',
      '/u/salah-talb',
      '/u/mahmoud-hamada',
    ]);
    // The label is the row's control slot now, not part of the link's text.
    expect(within(rows[0]!).queryByText('أنت')).not.toBeInTheDocument();
    expect(rows[0]!.closest('li')).toContainElement(screen.getByText('أنت'));
    expect(screen.getAllByText('أنت')).toHaveLength(1);
  });

  it('draws one follow control per row, never on the viewer’s own', () => {
    session.current = {
      user: { id: 'u3' },
      isLoading: false,
      profileUsername: 'royaraqamia',
      profileName: 'رؤية رقميّة',
      profileAvatarUrl: null,
    };

    render(
      <CommunityMembersPanel
        members={roster}
        states={{ u1: 'not_following', u2: 'following', u3: 'self' }}
      />
    );

    // The viewer's row carries «أنت» in the button's slot, and no button.
    expect(screen.getAllByText('أنت')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'متابعة صالح طالب' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'إلغاء المتابعة Mahmoud Hamada' })
    ).toBeInTheDocument();
    expect(screen.getAllByRole('button')).toHaveLength(2);
  });

  it('pins a member the roster does not list', async () => {
    session.current = {
      user: { id: 'u9' },
      isLoading: false,
      profileUsername: 'new-member',
      profileName: 'عضو جديد',
      profileAvatarUrl: null,
    };

    render(<CommunityMembersPanel members={roster} />);

    const rows = within(screen.getByRole('list')).getAllByRole('link');
    expect(rows).toHaveLength(roster.length + 1);
    expect(rows[0]).toHaveAttribute('href', '/u/new-member');
    expect(within(rows[0]!).getByText('عضو جديد')).toBeInTheDocument();
    // The pinned row is a member too, so its presence rides the same read.
    await waitFor(() =>
      expect(api.fetchMemberPresence).toHaveBeenCalledWith(['u9', 'u1', 'u2', 'u3'])
    );
  });

  it('waits for the session before pinning anything', () => {
    session.current = {
      user: { id: 'u3' },
      isLoading: false,
      profileUsername: null,
      profileName: null,
      profileAvatarUrl: null,
    };

    render(<CommunityMembersPanel members={roster} />);

    const rows = within(screen.getByRole('list')).getAllByRole('link');
    expect(rows[0]).toHaveAttribute('href', '/u/salah-talb');
    expect(screen.queryByText('أنت')).not.toBeInTheDocument();
  });
});

describe('CommunityRosterStatesProvider', () => {
  it('reads the roster states once for both responsive copies', async () => {
    session.current = {
      user: { id: 'u3' },
      isLoading: false,
      profileUsername: 'royaraqamia',
      profileName: 'رؤية رقميّة',
      profileAvatarUrl: null,
    };
    api.fetchMemberFollowStates.mockResolvedValue({
      u1: 'not_following',
      u2: 'following',
      u3: 'self',
    });

    render(
      <CommunityRosterStatesProvider members={roster}>
        <CommunityMembersPanel members={roster} />
        <CommunityMembersStrip members={roster} />
      </CommunityRosterStatesProvider>
    );

    expect(api.fetchMemberFollowStates).toHaveBeenCalledTimes(1);
    expect(
      await screen.findAllByRole('button', { name: 'إلغاء المتابعة Mahmoud Hamada' })
    ).toHaveLength(2);
  });
});

describe('CommunityMembersStrip', () => {
  it('pins and labels the viewer’s chip the same way', () => {
    session.current = {
      user: { id: 'u3' },
      isLoading: false,
      profileUsername: 'royaraqamia',
      profileName: 'رؤية رقميّة',
      profileAvatarUrl: null,
    };

    render(<CommunityMembersStrip members={roster} />);

    const rows = within(screen.getByRole('list')).getAllByRole('link');
    expect(rows[0]).toHaveAttribute('href', '/u/royaraqamia');
    expect(within(rows[0]!).queryByText('أنت')).not.toBeInTheDocument();
    expect(rows[0]!.closest('li')).toContainElement(screen.getByText('أنت'));
    expect(screen.getAllByText('أنت')).toHaveLength(1);
  });

  it('draws the same fetched controls as the panel', async () => {
    session.current = {
      user: { id: 'u3' },
      isLoading: false,
      profileUsername: 'royaraqamia',
      profileName: 'رؤية رقميّة',
      profileAvatarUrl: null,
    };
    api.fetchMemberFollowStates.mockResolvedValue({
      u1: 'not_following',
      u2: 'following',
      u3: 'self',
    });

    render(<CommunityMembersStrip members={roster} />);

    expect(api.fetchMemberFollowStates).toHaveBeenCalledWith(['u1', 'u2', 'u3']);
    expect(await screen.findByRole('button', { name: 'متابعة صالح طالب' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'إلغاء المتابعة Mahmoud Hamada' })
    ).toBeInTheDocument();
  });
});
