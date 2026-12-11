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
};

const ACCOUNTANT = {
  key: 'accountant',
  division: 'finance',
  nameAr: 'محاسب',
  roleAr: 'يسجّل ويحلّل مصاريف العضو',
  markVariant: 7,
  scope: 'acts' as const,
  requiredApps: [{ id: 'spendtrack.create_expense', name: 'SpendTrack', connected: false }],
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
  mocks.getTeamSpecialists.mockResolvedValue([DENTIST, ACCOUNTANT]);
});

describe('/assistant is the general assistant home (ADR-0234)', () => {
  it('draws the general card, the fleet door and the memory link without a page title', async () => {
    render(<AssistantHomeView />);

    expect(await screen.findByRole('heading', { level: 2, name: 'نور' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
    const name = screen.getByRole('heading', { level: 2, name: 'نور' });
    const badge = screen.getByText('عام');
    expect(name.compareDocumentPosition(badge) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const fleet = screen.getByRole('link', { name: /الوكلاء/ });
    expect(fleet).toHaveAttribute('href', '/chats/start?tab=team');
    const memory = screen.getByRole('link', { name: /الذَّاكرة/ });
    expect(memory).toHaveAttribute('href', '/account/memory');

    // The roster and its search are the Chats picker's now, not this page's.
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /طبيب أسنان — مشورة/ })).toBeNull();
    expect(mocks.getTeamSpecialists).not.toHaveBeenCalled();
    await waitFor(() => expect(document.title).toBe(siteTitle('نور')));
  });

  it('opens the name/voice/tone/note dialog from the pen and the face dialog from the avatar', async () => {
    render(<AssistantHomeView />);

    fireEvent.click(await screen.findByRole('button', { name: /تعديل: نور/ }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'الاسم' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'رفع صورة' })).toBeNull();
  });

  it('opens the general draft from the home card', async () => {
    render(<AssistantHomeView />);

    fireEvent.click(await screen.findByRole('button', { name: 'راسلني' }));
    expect(mocks.push).toHaveBeenCalledWith('/chats/new');
  });

  it('pins a specialist in the hero slot and reads the roster only for it', async () => {
    mocks.searchParams = new URLSearchParams('?specialist=dentist');
    render(<AssistantHomeView />);

    await waitFor(() => expect(screen.queryByText('عام')).toBeNull());
    const message = screen.getByRole('button', { name: 'راسلني' });
    expect(message).toHaveAttribute('data-specialist-key', 'dentist');
    expect(mocks.getTeamSpecialists).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(document.title).toBe(siteTitle('طبيب أسنان')));
    fireEvent.click(message);
    expect(mocks.push).toHaveBeenCalledWith('/chats/new?specialist=dentist');
  });
});
