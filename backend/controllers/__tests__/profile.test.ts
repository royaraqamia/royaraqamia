import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  uploadAvatar: vi.fn(),
  removeAvatar: vi.fn(),
}));

vi.mock('@/backend/config/users', () => ({
  createProfileService: () => ({
    updateAvatar: (...args: unknown[]) => mocks.uploadAvatar(...args),
    removeAvatar: (...args: unknown[]) => mocks.removeAvatar(...args),
  }),
}));

import { removeAvatar, uploadAvatar } from '@/backend/controllers/profile';
import type { SessionIdentity } from '@/backend/transport/authenticated-handler';

const IDENTITY = {
  userId: 'user-1',
  userEmail: 'member@example.com',
  supabase: {},
} as unknown as SessionIdentity;

const HEADERS = new Headers({ 'sec-fetch-site': 'same-origin' });

function body(result: Awaited<ReturnType<typeof uploadAvatar>>) {
  if ('redirect' in result) throw new Error('an avatar write never redirects');
  return result;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('the avatar routes', () => {
  it('uploads the face for the signed-in caller and answers the new URL', async () => {
    const next = 'https://cdn.test/avatars/user-1/new.png';
    mocks.uploadAvatar.mockResolvedValue({ avatarUrl: next });
    const file = new File([new Uint8Array(2)], 'me.webp', { type: 'image/webp' });
    const form = new FormData();
    form.append('file', file);

    const result = body(await uploadAvatar(IDENTITY, form, HEADERS));

    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ success: true, avatarUrl: next });
    expect(mocks.uploadAvatar).toHaveBeenCalledWith('user-1', file);
  });

  it('clears the avatar through the same member-scoped service', async () => {
    mocks.removeAvatar.mockResolvedValue(undefined);

    const result = body(await removeAvatar(IDENTITY, HEADERS));

    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ success: true, avatarUrl: null });
    expect(mocks.removeAvatar).toHaveBeenCalledWith('user-1');
  });
});
