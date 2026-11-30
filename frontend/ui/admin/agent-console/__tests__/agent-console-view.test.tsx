import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  getAgentConsole: vi.fn(),
  setAgentConsolePaused: vi.fn(),
  revokeAgentConsoleGrant: vi.fn(),
}));

vi.mock('@/frontend/api/agent-console', () => mocks);

/** The dialog is a Radix portal; the test only needs its promise and buttons. */
vi.mock('@/frontend/ui/shared/confirm-dialog', () => ({
  ConfirmDialog: ({
    open,
    title,
    confirmLabel,
    onConfirm,
  }: {
    open: boolean;
    title: string;
    confirmLabel: string;
    onConfirm: () => void;
  }) =>
    open ? (
      <div>
        <p>{title}</p>
        <button type="button" onClick={onConfirm}>
          {confirmLabel}
        </button>
      </div>
    ) : null,
}));

import { AgentConsoleView } from '../agent-console-view';

const FAILURE = 'تعذّر الحصول على ردّ من نور. حاول مرّة أخرى.';
const GRANT_ID = '00000000-0000-4000-8000-000000000001';

function snapshot(patch: Record<string, unknown> = {}) {
  return {
    generatedAt: '2026-11-30T08:00:00.000Z',
    paused: false,
    counts: {
      turns: 3,
      failedTurns: 1,
      turnsInFlight: 1,
      actions: 1,
      liveGrants: 1,
      revokedGrants: 0,
      tasks: 1,
      runningTasks: 1,
      memories: 2,
      tokensToday: 120,
      toolCallsToday: 3,
      remoteCallsToday: 1,
    },
    failedTurns: [
      {
        id: 'turn-1',
        createdAt: '2026-11-30T08:00:00.000Z',
        memberId: '00000000-0000-0000-0000-0000000000aa',
        origin: 'run',
        state: 'failed',
        attempts: 2,
        failure: FAILURE,
      },
    ],
    inFlightTurns: [
      {
        id: 'turn-2',
        createdAt: '2026-11-30T08:01:00.000Z',
        memberId: '00000000-0000-0000-0000-0000000000ab',
        origin: 'member',
        state: 'running',
        attempts: 0,
      },
    ],
    runs: [
      {
        id: 'task-1',
        taskId: 'task-1',
        userId: '00000000-0000-0000-0000-0000000000aa',
        kind: 'task',
        status: 'running',
        leaseExpiresAt: '2026-11-30T08:10:00.000Z',
        attempts: 1,
        startedAt: '2026-11-30T08:00:00.000Z',
        tokens: 20,
        toolCalls: 1,
        remoteCalls: 0,
      },
    ],
    actions: [
      {
        id: 'action-1',
        createdAt: '2026-11-30T08:02:00.000Z',
        tool: 'record_expense',
        outcome: 'applied',
        cause: 'grant',
        product: 'spendtrack',
        tier: 1,
      },
    ],
    grants: [
      {
        id: GRANT_ID,
        userId: '00000000-0000-0000-0000-0000000000aa',
        toolId: 'record_expense',
        grantedAt: '2026-11-28T08:00:00.000Z',
        grantedFrom: 'settings',
        lastUsedAt: null,
        revokedAt: null,
      },
    ],
    tasks: [],
    members: [
      {
        userId: '00000000-0000-0000-0000-0000000000aa',
        turnsToday: 1,
        tokens: 20,
        toolCalls: 1,
        remoteCalls: 0,
      },
    ],
    ...patch,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getAgentConsole.mockResolvedValue(snapshot());
  mocks.setAgentConsolePaused.mockResolvedValue(undefined);
  mocks.revokeAgentConsoleGrant.mockResolvedValue(undefined);
});

afterEach(cleanup);

describe('AgentConsoleView', () => {
  it('shows a failed turn with its one sentence and attempt count', async () => {
    render(<AgentConsoleView />);

    expect(await screen.findByText(FAILURE)).toBeInTheDocument();
    expect(screen.getAllByText('2').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('columnheader', { name: 'المحاولات' }).length).toBeGreaterThan(0);
  });

  it('separates a scheduled run from a member turn', async () => {
    render(<AgentConsoleView />);

    expect(await screen.findByText('تشغيل مجدول')).toBeInTheDocument();
    expect(screen.getAllByText('محادثة عضو').length).toBeGreaterThan(0);
    expect(screen.getByText('التشغيلات المجدولة قيد التنفيذ')).toBeInTheDocument();
  });

  it('never draws a member question or a tool argument', async () => {
    mocks.getAgentConsole.mockResolvedValue(
      snapshot({
        failedTurns: [
          {
            id: 'turn-1',
            createdAt: '2026-11-30T08:00:00.000Z',
            memberId: 'member-1',
            origin: 'member',
            state: 'failed',
            attempts: 1,
            failure: FAILURE,
            question: 'سؤال سري للعضو',
          },
        ],
      })
    );
    render(<AgentConsoleView />);

    expect(await screen.findByText(FAILURE)).toBeInTheDocument();
    expect(screen.queryByText('سؤال سري للعضو')).not.toBeInTheDocument();
  });

  it('asks before stopping every scheduled run', async () => {
    render(<AgentConsoleView />);

    const button = await screen.findByRole('button', {
      name: 'إيقاف كل التشغيلات المجدولة',
    });
    button.click();

    expect(await screen.findByText('إيقاف التشغيلات المجدولة؟')).toBeInTheDocument();
    mocks.getAgentConsole.mockResolvedValue(snapshot({ paused: true }));
    screen.getByRole('button', { name: 'إيقاف الكل' }).click();

    await waitFor(() => expect(mocks.setAgentConsolePaused).toHaveBeenCalledWith(true));
  });

  it('asks before revoking one grant', async () => {
    render(<AgentConsoleView />);

    const tableButtons = await screen.findAllByRole('button', { name: 'إلغاء الإذن' });
    tableButtons[0]?.click();

    expect(await screen.findByText('إلغاء هذا الإذن؟')).toBeInTheDocument();
    const buttons = screen.getAllByRole('button', { name: 'إلغاء الإذن' });
    buttons[buttons.length - 1]?.click();

    await waitFor(() => expect(mocks.revokeAgentConsoleGrant).toHaveBeenCalledWith(GRANT_ID));
  });

  it('offers a retry when the read fails', async () => {
    mocks.getAgentConsole.mockRejectedValueOnce(new Error('offline'));
    render(<AgentConsoleView />);

    expect(await screen.findByText('تعذّر تحميل لوحة الوكيل.')).toBeInTheDocument();
    screen.getByRole('button', { name: 'إعادة المحاولة' }).click();
    await waitFor(() => expect(mocks.getAgentConsole).toHaveBeenCalledTimes(2));
  });
});
