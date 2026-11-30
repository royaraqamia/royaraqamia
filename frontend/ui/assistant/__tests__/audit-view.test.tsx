import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  session: { user: { id: 'member-1' } as { id: string } | null, isLoading: false },
}));

vi.mock('@/frontend/api/agent-action-audit', () => ({
  getAgentActionAudit: (...args: unknown[]) => mocks.get(...args),
}));

vi.mock('@/frontend/state/session-provider', () => ({
  useSession: () => mocks.session,
}));

import { AssistantAuditView } from '../audit-view';

const ROW = {
  id: 'action-1',
  createdAt: '2026-11-30T09:00:00.000Z',
  product: 'spendtrack',
  outcome: 'applied' as const,
  cause: 'grant' as const,
  sentence: 'تسجيل مصروف — 12',
  answer: 'تم تسجيل المصروف',
  appName: null,
  appGone: false,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockResolvedValue({ rows: [ROW], nextCursor: null });
});

describe('the audit trail on the assistant home (#1439)', () => {
  it('draws what ran, why it ran and what it answered', async () => {
    render(<AssistantAuditView />);

    expect(await screen.findByText('تسجيل مصروف — 12')).toBeTruthy();
    const row = screen.getByRole('listitem');
    expect(row.textContent).toContain('بإذن سابق');
    expect(row.textContent).toContain('نُفّذ');
    expect(row.textContent).toContain('تم تسجيل المصروف');
  });

  it('says when a remote app is gone', async () => {
    mocks.get.mockResolvedValueOnce({
      rows: [{ ...ROW, product: 'mcp-store', appGone: true, sentence: 'Notion — search' }],
      nextCursor: null,
    });
    render(<AssistantAuditView />);

    expect(await screen.findByText('التطبيق لم يعد متصلاً')).toBeTruthy();
  });

  it('reads again with the chosen product filter', async () => {
    render(<AssistantAuditView />);
    await screen.findByText('تسجيل مصروف — 12');

    fireEvent.click(screen.getByRole('button', { name: 'التطبيقات' }));

    await waitFor(() => {
      expect(mocks.get).toHaveBeenLastCalledWith({ product: 'mcp-store', outcome: 'all' });
    });
  });

  it('never draws the empty sentence before the read answers', () => {
    mocks.get.mockReturnValue(new Promise(() => {}));
    render(<AssistantAuditView />);

    expect(screen.queryByText('لا توجد إجراءات بعد.')).toBeNull();
    expect(screen.getByLabelText('جاري تحميل سجل الإجراءات...')).toBeTruthy();
  });

  it('draws nothing for a guest', () => {
    mocks.session.user = null;
    render(<AssistantAuditView />);
    expect(screen.queryByText('سجل الإجراءات')).toBeNull();
    mocks.session.user = { id: 'member-1' };
  });
});
