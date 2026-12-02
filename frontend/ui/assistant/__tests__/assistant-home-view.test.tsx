import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  getAssistantIdentity: vi.fn(),
  saveAssistantIdentity: vi.fn(),
  uploadAssistantAvatar: vi.fn(),
  removeAssistantAvatar: vi.fn(),
  getTeamSpecialists: vi.fn(),
  getChatThreads: vi.fn(),
  getArchivedChatThreads: vi.fn(),
  startAssistantChat: vi.fn(),
  startSpecialistThread: vi.fn(),
  archiveChat: vi.fn(),
  unarchiveChat: vi.fn(),
  writeAssistantSnapshot: vi.fn(),
  push: vi.fn(),
  // One stable object: a fresh `user` per render would re-run the load effect
  // and repaint the server's read over every state the test just changed.
  session: { user: { id: 'u-1' }, isLoading: false, refreshAssistantIdentity: vi.fn() },
  localIdentity: { userId: 'u-1' },
}));

vi.mock('@/frontend/api/assistant-identity', () => ({
  getAssistantIdentity: (...args: unknown[]) => mocks.getAssistantIdentity(...args),
  saveAssistantIdentity: (...args: unknown[]) => mocks.saveAssistantIdentity(...args),
  uploadAssistantAvatar: (...args: unknown[]) => mocks.uploadAssistantAvatar(...args),
  removeAssistantAvatar: (...args: unknown[]) => mocks.removeAssistantAvatar(...args),
}));

vi.mock('@/frontend/api/chats', () => ({
  getTeamSpecialists: () => mocks.getTeamSpecialists(),
  getChatThreads: (...args: unknown[]) => mocks.getChatThreads(...args),
  getArchivedChatThreads: () => mocks.getArchivedChatThreads(),
  startAssistantChat: () => mocks.startAssistantChat(),
  startSpecialistThread: (...args: unknown[]) => mocks.startSpecialistThread(...args),
  archiveChat: (...args: unknown[]) => mocks.archiveChat(...args),
  unarchiveChat: (...args: unknown[]) => mocks.unarchiveChat(...args),
}));

vi.mock('@/frontend/api/chats/assistant-cache', () => ({
  writeAssistantSnapshot: (...args: unknown[]) => mocks.writeAssistantSnapshot(...args),
}));

vi.mock('@/frontend/state/session-provider', () => ({
  useSession: () => mocks.session,
}));

vi.mock('@/frontend/state/use-local-identity', () => ({
  useLocalIdentity: () => ({ identity: mocks.localIdentity }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push }),
}));

vi.mock('@/frontend/ui/assistant/grants-view', () => ({
  AssistantGrantsView: () => null,
}));

vi.mock('@/frontend/ui/assistant/audit-view', () => ({
  AssistantAuditView: () => null,
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

/**
 * The hub ships the lower panels and the editor as separate chunks (#2117).
 * Resolve them synchronously here so the cases hold the behaviour, not the
 * chunk boundary.
 */
vi.mock('next/dynamic', async () => {
  const [{ AssistantGrantsView }, { AssistantAuditView }, { SpecialistIdentityDialog }] =
    await Promise.all([
      import('@/frontend/ui/assistant/grants-view'),
      import('@/frontend/ui/assistant/audit-view'),
      import('@/frontend/ui/chats/specialist-identity-dialog'),
    ]);
  return {
    default: (loader: () => Promise<unknown>) => {
      const source = String(loader);
      if (source.includes('grants-view')) return AssistantGrantsView;
      if (source.includes('audit-view')) return AssistantAuditView;
      return SpecialistIdentityDialog;
    },
  };
});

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

/** A wave-3 card: its requirement is a registry name, not a capability id. */
const REGISTRY_SPECIALIST = {
  key: 'security-ai-generated-code-auditor',
  division: 'security',
  nameAr: 'مدقق أمن الشيفرة المولّدة',
  roleAr: 'مراجعة الأسرار والصلاحيات في الشيفرة',
  markVariant: 2,
  scope: 'acts' as const,
  requiredApps: [{ id: 'com.supabase/mcp', name: 'Supabase', connected: false }],
  suggestedAsks: ['كيف أراجع شيفرة ولّدها مساعد ذكي؟'],
};

const DEVELOPER = {
  key: 'web-developer',
  division: 'engineering',
  nameAr: 'مطور ويب',
  roleAr: 'يسلّم تغييراً على مستودع العضو',
  markVariant: 5,
  scope: 'acts' as const,
  requiredApps: [{ id: 'github', name: 'GitHub', connected: false }],
  suggestedAsks: ['أصلح لي خطأ في المشروع'],
};

const GENERAL_THREAD = {
  id: 't-general',
  kind: 'agent' as const,
  status: 'active' as const,
  title: null,
  specialistKey: null,
  turnPhase: null,
  archivedAt: null,
  counterpart: null,
  myStatus: 'active' as const,
  lastMessage: null,
  unreadCount: 0,
  openActions: 0,
  lastMessageAt: null,
  createdAt: '2026-11-27T10:00:00.000Z',
};

const DENTIST_THREAD = {
  ...GENERAL_THREAD,
  id: 't-dentist',
  title: 'طبيب أسنان',
  specialistKey: 'dentist',
  turnPhase: 'running' as const,
  lastMessage: {
    body: 'ابدأ بالفحص كل ستة أشهر',
    senderKind: 'agent' as const,
    createdAt: '2026-11-27T10:05:00.000Z',
    hasAttachments: false,
  },
  lastMessageAt: '2026-11-27T10:05:00.000Z',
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
  mocks.getAssistantIdentity.mockResolvedValue({ success: true, identity: IDENTITY });
  mocks.getTeamSpecialists.mockResolvedValue({
    specialists: [DENTIST, ACCOUNTANT],
    liveLimit: 20,
  });
  mocks.getChatThreads.mockResolvedValue({ threads: [GENERAL_THREAD], nextCursor: null });
  mocks.getArchivedChatThreads.mockResolvedValue([]);
  mocks.startAssistantChat.mockResolvedValue({ success: true, conversationId: 't-new-general' });
  mocks.startSpecialistThread.mockResolvedValue({ success: true, conversationId: 't-new-dentist' });
  mocks.unarchiveChat.mockResolvedValue({ success: true });
  mocks.archiveChat.mockResolvedValue({ success: true });
});

describe('/assistant is «الفريق» (ADR-0234)', () => {
  it('draws the static page title, the general card and the roster', async () => {
    render(<AssistantHomeView />);

    expect(await screen.findByRole('heading', { level: 1, name: 'الفريق' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'نور' })).toBeInTheDocument();
    expect(screen.getByText('المساعد العام')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /طبيب أسنان — مشورة/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /محاسب — تنفيذ/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'محادثاتك' })).toBeInTheDocument();
  });

  it('opens the identity editor from the general card’s pen', async () => {
    render(<AssistantHomeView />);

    fireEvent.click(await screen.findByRole('button', { name: /تعديل: نور/ }));

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'الاسم' })).toBeInTheDocument();
  });

  it('starts a specialist thread and navigates to it', async () => {
    render(<AssistantHomeView />);

    fireEvent.click(await screen.findByRole('button', { name: /طبيب أسنان — مشورة/ }));

    await waitFor(() => expect(mocks.startSpecialistThread).toHaveBeenCalledWith('dentist'));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/chats/t-new-dentist'));
  });

  it('opens the general thread from its card', async () => {
    render(<AssistantHomeView />);

    fireEvent.click(await screen.findByRole('button', { name: 'فتح المحادثة' }));

    await waitFor(() => expect(mocks.startAssistantChat).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/chats/t-new-general'));
  });

  it('filters the roster in place and echoes a query with no result', async () => {
    render(<AssistantHomeView />);

    const search = await screen.findByRole('searchbox', { name: 'ابحث في الفريق' });
    fireEvent.change(search, { target: { value: 'أسنان' } });

    expect(screen.getByRole('button', { name: /طبيب أسنان/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /محاسب/ })).toBeNull();

    fireEvent.change(search, { target: { value: 'فلك' } });
    expect(screen.getByText('لا يوجد مختص يطابق «فلك».')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'مسح البحث' }));
    expect(screen.getByRole('link', { name: /محاسب/ })).toBeInTheDocument();
  });

  it('finds a specialist by its Latin alias and key (#2015)', async () => {
    mocks.getTeamSpecialists.mockResolvedValue({
      specialists: [
        {
          ...DENTIST,
          key: 'academic-historian',
          nameAr: 'مؤرّخ',
          roleAr: 'الفترات التاريخية والمصادر',
          aliasLatin: 'academic historian',
        },
      ],
      liveLimit: 20,
    });
    render(<AssistantHomeView />);

    const search = await screen.findByRole('searchbox', { name: 'ابحث في الفريق' });
    fireEvent.change(search, { target: { value: 'historian' } });
    expect(await screen.findByRole('button', { name: /مؤرّخ/ })).toBeInTheDocument();

    fireEvent.change(search, { target: { value: 'academic-historian' } });
    expect(screen.getByRole('button', { name: /مؤرّخ/ })).toBeInTheDocument();
  });

  it('names the required app and links to the marketplace instead of starting', async () => {
    render(<AssistantHomeView />);

    const link = await screen.findByRole('link', {
      name: /محاسب.*يتطلب ربط SpendTrack.*ربط التطبيق/,
    });
    expect(link).toHaveAttribute('href', '/mcp/apps');
    expect(screen.getByText('يتطلب ربط SpendTrack')).toBeInTheDocument();
    expect(mocks.startSpecialistThread).not.toHaveBeenCalled();
  });

  it('renders a wave-3 registry requirement instead of hiding it (#2018)', async () => {
    mocks.getTeamSpecialists.mockResolvedValue({
      specialists: [REGISTRY_SPECIALIST],
      liveLimit: 20,
    });
    render(<AssistantHomeView />);

    const link = await screen.findByRole('link', {
      name: /مدقق أمن الشيفرة المولّدة.*يتطلب ربط Supabase.*ربط التطبيق/,
    });
    expect(link).toHaveAttribute('href', '/mcp/apps');
    expect(screen.getByText('يتطلب ربط Supabase')).toBeInTheDocument();
    expect(mocks.startSpecialistThread).not.toHaveBeenCalled();
  });

  it('sends a coding specialist’s missing GitHub connection to /coding (#2016)', async () => {
    mocks.getTeamSpecialists.mockResolvedValue({
      specialists: [DEVELOPER],
      liveLimit: 20,
    });
    render(<AssistantHomeView />);

    const link = await screen.findByRole('link', {
      name: /مطور ويب.*يتطلب ربط GitHub.*ربط التطبيق/,
    });
    expect(link).toHaveAttribute('href', '/coding');
    expect(screen.getByText('يتطلب ربط GitHub')).toBeInTheDocument();
    expect(mocks.startSpecialistThread).not.toHaveBeenCalled();
  });

  it('names the cap and disables the cards at the live limit', async () => {
    mocks.getTeamSpecialists.mockResolvedValue({ specialists: [DENTIST], liveLimit: 1 });
    mocks.getChatThreads.mockResolvedValue({
      threads: [GENERAL_THREAD, DENTIST_THREAD],
      nextCursor: null,
    });
    render(<AssistantHomeView />);

    expect(await screen.findByText(/بلغت حدّ المحادثات المباشرة \(1\)/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'أرشفة الأقدم' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /طبيب أسنان — مشورة/ })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'أرشفة الأقدم' }));
    await waitFor(() => expect(mocks.archiveChat).toHaveBeenCalledWith('t-dentist'));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /طبيب أسنان — مشورة/ })).not.toBeDisabled()
    );
  });

  it('lists an archived thread and restores it into the live section', async () => {
    mocks.getArchivedChatThreads.mockResolvedValue([{ ...DENTIST_THREAD, archivedAt: 'x' }]);
    render(<AssistantHomeView />);

    fireEvent.click(await screen.findByText('المؤرشفة'));
    const archived = screen.getByText('المؤرشفة').closest('details')!;
    expect(within(archived).getByText('طبيب أسنان')).toBeInTheDocument();

    fireEvent.click(within(archived).getByRole('button', { name: 'استعادة' }));

    await waitFor(() => expect(mocks.unarchiveChat).toHaveBeenCalledWith('t-dentist'));
    await waitFor(() =>
      expect(within(archived).queryByText('لا محادثات مؤرشفة.')).toBeInTheDocument()
    );
  });

  it('draws the first-run lead and hides the empty thread sections', async () => {
    mocks.getChatThreads.mockResolvedValue({ threads: [], nextCursor: null });
    render(<AssistantHomeView />);

    expect(await screen.findByText('هذا فريقك')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'محادثاتك' })).toBeNull();
    expect(screen.queryByText('المؤرشفة')).toBeNull();
  });

  it('shows a read failure with a retry', async () => {
    mocks.getTeamSpecialists.mockRejectedValueOnce(new Error('offline'));
    render(<AssistantHomeView />);

    expect(await screen.findByText('تعذّر تحميل البيانات.')).toBeInTheDocument();
    mocks.getTeamSpecialists.mockResolvedValue({ specialists: [DENTIST], liveLimit: 20 });

    fireEvent.click(screen.getByRole('button', { name: /إعادة المحاولة/ }));

    expect(await screen.findByRole('button', { name: /طبيب أسنان/ })).toBeInTheDocument();
  });
});
