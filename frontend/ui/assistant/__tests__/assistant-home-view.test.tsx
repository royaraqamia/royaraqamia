import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  getAssistantIdentity: vi.fn(),
  getTeamSpecialists: vi.fn(),
  writeAssistantSnapshot: vi.fn(),
  push: vi.fn(),
  searchParams: new URLSearchParams() as URLSearchParams,
  session: { user: { id: 'u-1' }, isLoading: false, refreshAssistantIdentity: vi.fn() },
  localIdentity: { userId: 'u-1' },
}));

vi.mock('@/frontend/api/assistant-identity', () => ({
  getAssistantIdentity: (...args: unknown[]) => mocks.getAssistantIdentity(...args),
  listAssistantIdentities: () => Promise.resolve({}),
}));

vi.mock('@/frontend/api/chats', () => ({
  getTeamSpecialists: () => mocks.getTeamSpecialists(),
}));

vi.mock('@/frontend/api/chats/assistant-cache', () => ({
  writeAssistantSnapshot: (...args: unknown[]) => mocks.writeAssistantSnapshot(...args),
}));

vi.mock('@/frontend/state/session-provider', () => ({ useSession: () => mocks.session }));
vi.mock('@/frontend/state/use-local-identity', () => ({
  useLocalIdentity: () => ({ identity: mocks.localIdentity }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push }),
  useSearchParams: () => mocks.searchParams,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

/** Resolve the two dialog chunks synchronously: hold the behaviour, not the boundary. */
vi.mock('next/dynamic', async () => {
  const [{ SpecialistIdentityDialog }, { AssistantAvatarDialog }] = await Promise.all([
    import('@/frontend/ui/chats/specialist-identity-dialog'),
    import('@/frontend/ui/chats/assistant-avatar-dialog'),
  ]);
  return {
    default: (loader: () => Promise<unknown>) =>
      String(loader).includes('assistant-avatar-dialog')
        ? AssistantAvatarDialog
        : SpecialistIdentityDialog,
  };
});

import { siteTitle } from '@/frontend/shared/metadata';

import { AssistantHomeView } from '../assistant-home-view';

const IDENTITY = {
  name: 'نور',
  customName: null,
  avatarVariant: null,
  avatarUrl: null,
  voice: 'feminine' as const,
  tone: 'default' as const,
  note: null,
  updatedAt: '2026-11-27T10:00:00.000Z',
};

const DENTIST = {
  key: 'dentist',
  division: 'healthcare',
  nameAr: 'طبيب أسنان',
  roleAr: 'يشرح الخيارات والعناية، ولا يشخّص',
  markVariant: 3,
  scope: 'advises' as const,
  requiredApps: [],
  suggestedAsks: ['كيف أعتني بأسناني؟'],
};

const ACCOUNTANT = {
  key: 'accountant',
  division: 'finance',
  nameAr: 'محاسب',
  roleAr: 'يسجّل ويحلّل مصاريف العضو',
  markVariant: 7,
  scope: 'acts' as const,
  requiredApps: [{ id: 'spendtrack.create_expense', name: 'SpendTrack', connected: false }],
  suggestedAsks: ['راجع مصاريفي'],
};

beforeAll(() => {
  if (!('ResizeObserver' in globalThis)) {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
});

beforeEach(() => {
  vi.clearAllMocks();
  document.title = '';
  mocks.searchParams = new URLSearchParams();
  mocks.getAssistantIdentity.mockResolvedValue({ success: true, identity: IDENTITY });
  mocks.getTeamSpecialists.mockResolvedValue({
    specialists: [DENTIST, ACCOUNTANT],
    liveLimit: 20,
  });
});

describe('/assistant is the roster door, not an inbox (ADR-0234)', () => {
  it('draws the general card and the roster without a page title', async () => {
    render(<AssistantHomeView />);

    expect(await screen.findByRole('heading', { level: 2, name: 'نور' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
    const name = screen.getByRole('heading', { level: 2, name: 'نور' });
    const badge = screen.getByText('عام');
    expect(name.compareDocumentPosition(badge) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const memory = screen.getByRole('link', { name: /الذَّاكرة/ });
    const specialist = screen.getByRole('button', { name: /طبيب أسنان — مشورة/ });
    expect(
      memory.compareDocumentPosition(specialist) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: /طبيب أسنان — مشورة/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /محاسب — تنفيذ/ })).toBeInTheDocument();
    expect(screen.queryByText('محادثاتك')).toBeNull();
    expect(screen.queryByText('اختر مختصاً، أو تابع محادثة قائمة.')).toBeNull();
    expect(screen.queryByText('كل الأدوات، وكل ما يخصّك.')).toBeNull();
    expect(screen.queryByText('مهام البرمجة')).toBeNull();
    await waitFor(() => expect(document.title).toBe(siteTitle('نور')));
  });

  it('opens the name/voice/tone/note dialog from the pen and the face dialog from the avatar', async () => {
    render(<AssistantHomeView />);

    fireEvent.click(await screen.findByRole('button', { name: /تعديل: نور/ }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'الاسم' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'رفع صورة' })).toBeNull();
  });

  it('opens a draft, not a conversation row, when a card is tapped', async () => {
    render(<AssistantHomeView />);

    fireEvent.click(await screen.findByRole('button', { name: /طبيب أسنان — مشورة/ }));
    expect(mocks.push).toHaveBeenCalledWith('/chats/new?specialist=dentist');

    fireEvent.click(screen.getByRole('button', { name: 'راسلني' }));
    expect(mocks.push).toHaveBeenCalledWith('/chats/new');
  });

  it('filters the roster in place and echoes a query with no result', async () => {
    render(<AssistantHomeView />);

    const search = await screen.findByRole('textbox', { name: 'ابحث في الفريق' });
    fireEvent.change(search, { target: { value: 'أسنان' } });
    expect(screen.getAllByRole('button', { name: /طبيب أسنان/ })[0]).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /محاسب/ })).toBeNull();

    fireEvent.change(search, { target: { value: 'فلك' } });
    expect(screen.getByText('لا يوجد مختص يطابق «فلك».')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'مسح البحث' }));
    expect(screen.getByRole('link', { name: /محاسب/ })).toBeInTheDocument();
  });

  it('pins a named specialist in the hero slot and omits it from the roster', async () => {
    mocks.searchParams = new URLSearchParams('?specialist=dentist');
    render(<AssistantHomeView />);

    await waitFor(() => expect(screen.queryByText('عام')).toBeNull());
    const message = screen.getByRole('button', { name: 'راسلني' });
    expect(message).toHaveAttribute('data-specialist-key', 'dentist');
    expect(screen.getByRole('link', { name: /محاسب — تنفيذ/ })).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe(siteTitle('طبيب أسنان')));
    fireEvent.click(message);
    expect(mocks.push).toHaveBeenCalledWith('/chats/new?specialist=dentist');
  });
});
