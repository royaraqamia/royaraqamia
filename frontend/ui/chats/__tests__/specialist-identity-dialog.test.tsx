import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentProps } from 'react';

const mocks = vi.hoisted(() => ({
  getAssistantIdentity: vi.fn(),
  saveAssistantIdentity: vi.fn(),
  uploadAssistantAvatar: vi.fn(),
  removeAssistantAvatar: vi.fn(),
}));

vi.mock('@/frontend/api/assistant-identity', () => ({
  getAssistantIdentity: (...args: unknown[]) => mocks.getAssistantIdentity(...args),
  listAssistantIdentities: () => Promise.resolve({}),
  saveAssistantIdentity: (...args: unknown[]) => mocks.saveAssistantIdentity(...args),
  uploadAssistantAvatar: (...args: unknown[]) => mocks.uploadAssistantAvatar(...args),
  removeAssistantAvatar: (...args: unknown[]) => mocks.removeAssistantAvatar(...args),
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { SpecialistIdentityDialog } from '../specialist-identity-dialog';

const IDENTITY = {
  name: 'طبيب أسنان',
  customName: 'طبيب أسنان',
  avatarVariant: null,
  avatarUrl: null,
  voice: 'masculine' as const,
  tone: 'default' as const,
  note: null,
  updatedAt: '2026-11-30T10:00:00.000Z',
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
  mocks.saveAssistantIdentity.mockResolvedValue({ success: true, identity: IDENTITY });
  mocks.uploadAssistantAvatar.mockResolvedValue({
    success: true,
    identity: { ...IDENTITY, avatarUrl: 'https://cdn.test/dentist.png' },
  });
  mocks.removeAssistantAvatar.mockResolvedValue({ success: true, identity: IDENTITY });
});

function renderDialog(overrides: Partial<ComponentProps<typeof SpecialistIdentityDialog>> = {}) {
  const onOpenChange = vi.fn();
  const onSaved = vi.fn();
  render(
    <SpecialistIdentityDialog
      open
      onOpenChange={onOpenChange}
      assistantKey="dentist"
      onSaved={onSaved}
      {...overrides}
    />
  );
  return { onOpenChange, onSaved };
}

/** The header writes one key in one request (ADR-0234 decision 5). */
describe('the chat header identity dialog', () => {
  it('loads and saves the named key in a single write', async () => {
    renderDialog();

    await waitFor(() => expect(mocks.getAssistantIdentity).toHaveBeenCalledWith('dentist'));
    const name = await screen.findByRole('textbox', { name: 'الاسم' });
    fireEvent.change(name, { target: { value: 'حكيم' } });
    fireEvent.click(screen.getByRole('radio', { name: 'ودود' }));
    fireEvent.click(screen.getByRole('button', { name: /^حفظ$/ }));

    await waitFor(() =>
      expect(mocks.saveAssistantIdentity).toHaveBeenCalledWith(
        {
          name: 'حكيم',
          avatarVariant: null,
          voice: 'masculine',
          tone: 'warm',
          note: null,
        },
        'dentist'
      )
    );
  });

  it('keeps the dialog open and writes nothing when the save fails', async () => {
    mocks.saveAssistantIdentity.mockResolvedValue({ success: false, error: 'تعذّر الحفظ' });
    const { onOpenChange } = renderDialog();

    await screen.findByRole('textbox', { name: 'الاسم' });
    fireEvent.click(screen.getByRole('button', { name: /^حفظ$/ }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('تعذّر الحفظ'));
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it('refuses the deployment name before a request is made', async () => {
    renderDialog();
    const name = await screen.findByRole('textbox', { name: 'الاسم' });

    fireEvent.change(name, { target: { value: 'نور' } });
    fireEvent.click(screen.getByRole('button', { name: /^حفظ$/ }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('هذا الاسم محجوز'));
    expect(mocks.saveAssistantIdentity).not.toHaveBeenCalled();
  });

  it('edits words only: the face belongs to its own dialog', async () => {
    renderDialog();
    await screen.findByRole('textbox', { name: 'الاسم' });

    expect(document.querySelector('input[type="file"]')).toBeNull();
    expect(mocks.uploadAssistantAvatar).not.toHaveBeenCalled();
  });

  it('keeps the short name hint and drops the retired explanations', async () => {
    renderDialog();
    await screen.findByRole('textbox', { name: 'الاسم' });

    expect(screen.getByText('اتركه فارغاً ليعود إلى الاسم الافتراضي.')).toBeInTheDocument();
    expect(screen.queryByText(/من 1 إلى 24 حرفاً/)).toBeNull();
    expect(screen.queryByText(/تتبعها نصوص الموقع/)).toBeNull();
    expect(screen.queryByText(/يغيّر شكل الرد/)).toBeNull();
    expect(screen.queryByText(/تسري التغييرات/)).toBeNull();
  });
});
