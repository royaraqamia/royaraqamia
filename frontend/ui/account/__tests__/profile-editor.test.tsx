import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  updateName: vi.fn(),
  updateBio: vi.fn(),
  updateGender: vi.fn(),
  refreshProfile: vi.fn(),
}));

vi.mock('@/frontend/api/me', () => ({
  updateBio: (...args: unknown[]) => mocks.updateBio(...args),
  updateGender: (...args: unknown[]) => mocks.updateGender(...args),
  updateName: (...args: unknown[]) => mocks.updateName(...args),
  uploadAvatar: vi.fn(),
  removeAvatar: vi.fn(),
}));

vi.mock('@/frontend/state/session-provider', () => ({
  useSession: () => ({ refreshProfile: mocks.refreshProfile }),
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { ProfileEditor } from '../profile-editor';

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
  mocks.updateName.mockResolvedValue({ success: true, name: 'أحمد' });
  mocks.updateBio.mockResolvedValue({ success: true, bio: 'كاتبة' });
  mocks.updateGender.mockResolvedValue({ success: true, gender: 'feminine' });
  mocks.refreshProfile.mockResolvedValue(undefined);
});

describe('ProfileEditor presence wording (ADR 0249)', () => {
  it('writes the member’s own choice and refreshes the session', async () => {
    render(
      <ProfileEditor
        userName="أحمد"
        userEmail="a@b.test"
        avatarUrl={null}
        bio={null}
        gender={null}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'تعديل الاسم' }));
    const trigger = await screen.findByRole('combobox', { name: 'صيغة الخطاب' });
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    fireEvent.click(await screen.findByRole('option', { name: 'مؤنث' }));

    await waitFor(() => expect(mocks.updateGender).toHaveBeenCalledWith('feminine'));
    expect(mocks.refreshProfile).toHaveBeenCalled();
  });
});

describe('ProfileEditor offline saves', () => {
  it('shows the connection error when the name save never reaches the server', async () => {
    mocks.updateName.mockRejectedValue(
      new Error('تعذّر الاتصال بالخادم. تحقّق من اتصالك ثم أعد المحاولة.')
    );
    render(
      <ProfileEditor
        userName="أحمد"
        userEmail="a@b.test"
        avatarUrl={null}
        bio={null}
        gender={null}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'تعديل الاسم' }));
    fireEvent.click(await screen.findByRole('button', { name: /^حفظ$/ }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'تعذّر الاتصال بالخادم. تحقّق من اتصالك ثم أعد المحاولة.'
    );
  });
});

describe('ProfileEditor bio', () => {
  it('writes the bio from the name dialog and refreshes the session', async () => {
    render(
      <ProfileEditor
        userName="أحمد"
        userEmail="a@b.test"
        avatarUrl={null}
        bio={null}
        gender={null}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'تعديل الاسم' }));
    fireEvent.change(screen.getByRole('textbox', { name: /إضافة نبذة تعريفية/ }), {
      target: { value: 'كاتبة' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^حفظ$/ }));

    await waitFor(() => expect(mocks.updateBio).toHaveBeenCalledWith('كاتبة'));
    expect(mocks.updateName).toHaveBeenCalledWith('أحمد');
    expect(mocks.refreshProfile).toHaveBeenCalledTimes(1);
  });

  it('shows the current bio and edits it with the same door', async () => {
    render(
      <ProfileEditor
        userName="أحمد"
        userEmail="a@b.test"
        avatarUrl={null}
        bio="كاتب"
        gender={null}
      />
    );

    expect(screen.getByText('كاتب')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'تعديل الاسم' }));
    expect(screen.getByRole('textbox', { name: /تعديل النبذة/ })).toHaveValue('كاتب');
  });
});
