import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import type { CodingTaskWithUsage } from '@/frontend/api/coding';
import { FILE_VIEWER_TEXT_MAX_BYTES } from '@/shared/contracts/file-viewer';

const mocks = vi.hoisted(() => ({
  getCodingTask: vi.fn(),
  decideCodingStep: vi.fn(),
}));

vi.mock('@/frontend/api/coding', () => mocks);
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

import { CodingTaskDetail } from '../coding-task-detail';

const PROPOSED_TASK: CodingTaskWithUsage = {
  id: 'task-1',
  workspaceId: 'workspace-1',
  title: 'إصلاح البحث',
  instruction: 'أصلح ترتيب نتائج البحث',
  mode: 'plan',
  status: 'awaiting_plan',
  branch: 'coding/search-1',
  pullRequestUrl: null,
  repos: [],
  summary: 'اقتراح خطة وفرق',
  failureCode: null,
  inputTokens: 1234,
  outputTokens: 56,
  createdAt: '2026-11-25T10:00:00.000Z',
  updatedAt: '2026-11-25T10:00:00.000Z',
  steps: [
    {
      id: 'step-1',
      kind: 'plan',
      status: 'proposed',
      summary: 'تغيير ترتيب النتائج',
      diff: '- old\n+ new',
      repo: null,
      model: null,
      latencyMs: null,
      costUsd: null,
      createdAt: '2026-11-25T10:00:00.000Z',
      inputTokens: 1234,
      outputTokens: 56,
    },
  ],
};

const originalCreate = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
const originalRevoke = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
let sequence = 0;
const create = vi.fn(() => `blob:diff-${++sequence}`);
const revoke = vi.fn();
const DIFF = PROPOSED_TASK.steps[0]!.diff ?? '';
const textFetch = vi.fn(async () => ({
  ok: true,
  headers: { get: (name: string) => (name === 'content-length' ? String(DIFF.length) : null) },
  text: async () => DIFF,
}));

function restore(property: string, original: PropertyDescriptor | undefined) {
  if (original) Object.defineProperty(URL, property, original);
  else Reflect.deleteProperty(URL, property);
}

beforeEach(() => {
  vi.clearAllMocks();
  sequence = 0;
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: create,
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: revoke,
  });
  vi.stubGlobal('fetch', textFetch);
  mocks.getCodingTask.mockResolvedValue(PROPOSED_TASK);
  mocks.decideCodingStep.mockResolvedValue({ success: true });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  restore('createObjectURL', originalCreate);
  restore('revokeObjectURL', originalRevoke);
});

describe('a proposed step', () => {
  it('shows its diff and usage, and sends an approval with both ids', async () => {
    render(<CodingTaskDetail taskId="task-1" />);

    expect(await screen.findByText(/\+ new/)).toBeInTheDocument();
    expect(screen.getByText(/^الرموز المستخدمة في المهمة: 1,234 \/ 56$/)).toBeInTheDocument();
    expect(screen.getByText(/^الرموز المستخدمة: 1,234 \/ 56$/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'موافقة' }));

    await waitFor(() =>
      expect(mocks.decideCodingStep).toHaveBeenCalledWith('task-1', 'step-1', 'approve')
    );
  });

  it('sends a rejection with the same ids', async () => {
    render(<CodingTaskDetail taskId="task-1" />);

    const reject = await screen.findByRole('button', { name: 'رفض' });
    fireEvent.click(reject);

    await waitFor(() =>
      expect(mocks.decideCodingStep).toHaveBeenCalledWith('task-1', 'step-1', 'reject')
    );
  });

  it('offers no decision once the step has been applied', async () => {
    mocks.getCodingTask.mockResolvedValue({
      ...PROPOSED_TASK,
      status: 'running',
      steps: [{ ...PROPOSED_TASK.steps[0]!, status: 'applied' }],
    });

    render(<CodingTaskDetail taskId="task-1" />);

    expect(await screen.findByText('مطبَّق')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'موافقة' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'رفض' })).not.toBeInTheDocument();
  });

  it('opens a proposed diff in the reader with numbered, diff-highlighted lines', async () => {
    render(<CodingTaskDetail taskId="task-1" />);

    fireEvent.click(await screen.findByRole('button', { name: 'فتح step.patch' }));
    const viewer = await screen.findByRole('dialog', { name: 'step.patch' });

    await waitFor(() => expect(textFetch).toHaveBeenCalled());
    expect(within(viewer).getByText('+ new')).toBeInTheDocument();
    expect(
      within(viewer)
        .getAllByText(/^\d+$/)
        .map((node) => node.textContent)
    ).toEqual(['1', '2']);
    await waitFor(() => expect(viewer.querySelector('.hljs-addition')).toBeTruthy());
    expect(viewer.querySelector('.hljs-deletion')).toBeTruthy();
    const trigger = within(viewer).getByRole('button', { name: 'إجراءات الملف' });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.pointerUp(trigger, { button: 0 });
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: 'نسخ' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'تنزيل' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'إرسال إلى محادثة' })).toBeInTheDocument();
  });

  it('mints the diff URL on open and returns it when the reader closes', async () => {
    render(<CodingTaskDetail taskId="task-1" />);

    fireEvent.click(await screen.findByRole('button', { name: 'فتح step.patch' }));
    const viewer = await screen.findByRole('dialog', { name: 'step.patch' });
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(revoke).not.toHaveBeenCalledWith('blob:diff-1');

    fireEvent.click(within(viewer).getByRole('button', { name: 'إغلاق' }));
    await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:diff-1'));
  });

  it('keeps an oversized diff in the page instead of opening the reader', async () => {
    mocks.getCodingTask.mockResolvedValue({
      ...PROPOSED_TASK,
      steps: [{ ...PROPOSED_TASK.steps[0]!, diff: 'a'.repeat(FILE_VIEWER_TEXT_MAX_BYTES / 2 + 1) }],
    });

    const { container } = render(<CodingTaskDetail taskId="task-1" />);

    await screen.findByRole('button', { name: 'موافقة' });
    expect(screen.queryByRole('button', { name: 'فتح step.patch' })).not.toBeInTheDocument();
    expect(container.querySelector('pre')).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });
});
