import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import type { ChatPeer } from '@/shared/contracts/chat';
import type { TeamSpecialist } from '@/shared/contracts/team';

const mocks = vi.hoisted(() => ({
  searchChatMembers: vi.fn(),
  getTeamSpecialists: vi.fn(),
  loadAssistantIdentities: vi.fn(),
  session: {
    user: { id: 'u-me' } as { id: string } | null,
    isLoading: false,
    assistantVoice: 'feminine' as const,
  },
}));

vi.mock('@/frontend/api/chats', () => ({
  searchChatMembers: (...args: unknown[]) => mocks.searchChatMembers(...args),
  getTeamSpecialists: () => mocks.getTeamSpecialists(),
}));

vi.mock('@/frontend/state/session-provider', () => ({ useSession: () => mocks.session }));

vi.mock('@/frontend/state/assistant-identity-cache', () => ({
  useAssistantIdentities: () => ({}),
  loadAssistantIdentities: () => mocks.loadAssistantIdentities(),
}));

vi.mock('@/frontend/ui/navbar/use-back', () => ({ useBackAction: () => () => {} }));

// The marks are not what is under test: the rows and their doors are.
vi.mock('@/frontend/ui/shared/member-avatar', () => ({
  MemberAvatar: () => <span data-testid="member-avatar" />,
}));
vi.mock('@/frontend/ui/chats/specialist-mark', () => ({
  SpecialistMark: () => <span data-testid="specialist-mark" />,
}));

import { NewChatPickerView, TEAM_ROSTER_PAGE_SIZE } from '@/frontend/ui/chats/new-chat-picker-view';

function member(id: string, name: string, username = id): ChatPeer {
  return { id, username, name, avatarUrl: null, verified: true };
}

const BASAM = member('u-basam', 'بسّام', 'basam');
const AHMED = member('u-ahmed', 'أحمد', 'ahmed');
const ME = member('u-me', 'أنا', 'me');

const DENTIST: TeamSpecialist = {
  key: 'dentist',
  division: 'healthcare',
  nameAr: 'طبيب أسنان',
  roleAr: 'يشرح الخيارات والعناية، ولا يشخّص',
  markVariant: 3,
  scope: 'advises',
  requiredApps: [],
};

/** A roster larger than one page, in the catalogue's division order. */
function roster(count: number): TeamSpecialist[] {
  const divisions: TeamSpecialist['division'][] = ['healthcare', 'academic', 'engineering'];
  return Array.from({ length: count }, (_, index) => ({
    ...DENTIST,
    key: `agent-${index}`,
    division: divisions[index % divisions.length]!,
    nameAr: `وكيل ${index}`,
    roleAr: `دور الوكيل ${index}`,
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState({}, '', '/chats/start');
  mocks.session.user = { id: 'u-me' };
  mocks.searchChatMembers.mockResolvedValue([]);
  mocks.getTeamSpecialists.mockResolvedValue([DENTIST]);
});

describe('the new-chat picker lists', () => {
  it('draws the visible roster without the member’s own row, tabs first', () => {
    render(<NewChatPickerView members={[BASAM, AHMED, ME]} />);

    expect(screen.getByRole('tab', { name: 'الأشخاص' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'الوكلاء' })).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByRole('heading', { level: 1, name: 'محادثة جديدة' })).toBeInTheDocument();

    const rows = screen.getAllByRole('link');
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining('أحمد'),
      expect.stringContaining('بسّام'),
    ]);
    expect(screen.queryByText('أنا')).toBeNull();
    // The roster is what the page was rendered with: no directory request.
    expect(mocks.searchChatMembers).not.toHaveBeenCalled();
  });

  it('loads the roster only when its tab is opened, then filters it', async () => {
    render(<NewChatPickerView members={[BASAM]} />);
    expect(mocks.getTeamSpecialists).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('tab', { name: 'الوكلاء' }));

    expect(window.location.search).toBe('?tab=team');
    expect(mocks.getTeamSpecialists).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('طبيب أسنان')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /طبيب أسنان/ })).toHaveAttribute(
      'href',
      '/chats/new?specialist=dentist'
    );

    fireEvent.change(screen.getByRole('textbox', { name: 'ابحث في الوكلاء' }), {
      target: { value: 'مهندس' },
    });
    expect(screen.getByText('لا يوجد وكيل يطابق «مهندس».')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'الأشخاص' }));
    expect(window.location.search).toBe('');
  });

  it('opens the second tab from the address, so a shared link lands on it', async () => {
    window.history.replaceState({}, '', '/chats/start?tab=team');
    render(<NewChatPickerView members={[BASAM]} />);

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'الوكلاء' })).toHaveAttribute('aria-selected', 'true')
    );
  });

  it('bounds the mounted roster and reveals the rest through «عرض المزيد» (#2236)', async () => {
    mocks.getTeamSpecialists.mockResolvedValue(roster(TEAM_ROSTER_PAGE_SIZE * 2 + 5));
    render(<NewChatPickerView members={[]} />);

    fireEvent.click(screen.getByRole('tab', { name: 'الوكلاء' }));
    await screen.findByText('وكيل 0');

    // One list item per mounted card, and only the roster's own region — no
    // per-division or per-card landmarks.
    expect(document.querySelectorAll('[data-specialist-key]')).toHaveLength(TEAM_ROSTER_PAGE_SIZE);
    expect(screen.getAllByRole('listitem')).toHaveLength(TEAM_ROSTER_PAGE_SIZE);
    expect(document.querySelectorAll('section[aria-label], [role="region"]')).toHaveLength(1);
    expect(screen.queryByRole('region', { name: /صحة/ })).toBeNull();

    const more = screen.getByRole('button', { name: 'عرض المزيد من الوكلاء' });
    fireEvent.click(more);
    expect(document.querySelectorAll('[data-specialist-key]')).toHaveLength(
      TEAM_ROSTER_PAGE_SIZE * 2
    );

    fireEvent.click(screen.getByRole('button', { name: 'عرض المزيد من الوكلاء' }));
    expect(document.querySelectorAll('[data-specialist-key]')).toHaveLength(
      TEAM_ROSTER_PAGE_SIZE * 2 + 5
    );
    expect(screen.queryByRole('button', { name: 'عرض المزيد من الوكلاء' })).toBeNull();
  });

  it('searches the whole catalogue, including rows beyond the mounted page (#2236)', async () => {
    const entries = roster(TEAM_ROSTER_PAGE_SIZE * 2 + 5);
    entries[entries.length - 1] = {
      ...entries[entries.length - 1]!,
      key: 'engineer-late',
      nameAr: 'مهندس متأخر',
      roleAr: 'يعمل خارج الصفحة الأولى',
    };
    mocks.getTeamSpecialists.mockResolvedValue(entries);
    render(<NewChatPickerView members={[]} />);

    fireEvent.click(screen.getByRole('tab', { name: 'الوكلاء' }));
    await screen.findByText('وكيل 0');
    expect(screen.queryByText('مهندس متأخر')).toBeNull();

    fireEvent.change(screen.getByRole('textbox', { name: 'ابحث في الوكلاء' }), {
      target: { value: 'مهندس متأخر' },
    });
    const hit = await screen.findByRole('link', { name: /مهندس متأخر/ });
    expect(hit).toHaveAttribute('href', '/chats/new?specialist=engineer-late');
    expect(document.querySelectorAll('[data-specialist-key]')).toHaveLength(1);
  });

  it('asks a guest to sign in on the roster tab, never the directory', async () => {
    mocks.session.user = null;
    render(<NewChatPickerView members={[BASAM]} />);

    fireEvent.click(screen.getByRole('tab', { name: 'الوكلاء' }));

    expect(await screen.findByText('بياناتك بعد تسجيل الدُّخول')).toBeInTheDocument();
    expect(mocks.getTeamSpecialists).not.toHaveBeenCalled();
  });
});

/**
 * The directory's debounce and abort rules are the member picker's (#2303); these
 * cover the picker's own policy: local first, the directory only on a miss.
 */
describe('the new-chat picker search', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function wait(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  it('filters the roster in place and never asks the directory for a hit', async () => {
    render(<NewChatPickerView members={[BASAM, AHMED]} />);

    fireEvent.change(screen.getByRole('textbox', { name: 'ابحث في الأشخاص' }), {
      target: { value: 'بسام' },
    });
    await wait(300);

    expect(screen.getByText('بسّام')).toBeInTheDocument();
    expect(screen.queryByText('أحمد')).toBeNull();
    expect(mocks.searchChatMembers).not.toHaveBeenCalled();
  });

  it('asks the directory when the roster cannot answer, and draws its rows', async () => {
    mocks.searchChatMembers.mockResolvedValue([member('u-far', 'طبيب بشري', 'doctor')]);
    render(<NewChatPickerView members={[BASAM]} />);

    fireEvent.change(screen.getByRole('textbox', { name: 'ابحث في الأشخاص' }), {
      target: { value: 'طبيب' },
    });
    await wait(250);

    expect(mocks.searchChatMembers).toHaveBeenCalledTimes(1);
    expect(screen.getByText('طبيب بشري')).toBeInTheDocument();
  });

  it('asks for nothing before the word is long enough and says so', async () => {
    render(<NewChatPickerView members={[BASAM]} />);

    fireEvent.change(screen.getByRole('textbox', { name: 'ابحث في الأشخاص' }), {
      target: { value: 'ط' },
    });
    await wait(300);

    expect(mocks.searchChatMembers).not.toHaveBeenCalled();
    expect(screen.getByText('اكتب حرفين على الأقل للبحث.')).toBeInTheDocument();
  });
});
