import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  reset: vi.fn(),
  read: vi.fn(),
  updateAvatar: vi.fn(),
  removeAvatar: vi.fn(),
  avatarUpload: vi.fn(),
  avatarRemove: vi.fn(),
}));

vi.mock('@/backend/services/images/bounded-image', () => ({
  prepareBoundedImage: vi.fn(async (file: File) => ({
    accepted: true as const,
    file,
    pixels: 4,
  })),
}));

// The real service validates the body; only its repository is a seam, so the
// API test proves a reserved name is refused on the way in, not in the form.
vi.mock('@/backend/config/chat', async () => {
  const { AssistantIdentityService } =
    await import('@/backend/services/agent/assistant-identity-service');
  const { DEFAULT_ASSISTANT_IDENTITY } = await import('@/shared/contracts/assistant-identity');
  return {
    createSupabaseAssistantIdentityService: () =>
      new AssistantIdentityService({
        identities: {
          read: (...args: unknown[]) => mocks.read(...args),
          list: async () => ({}),
          upsert: (...args: unknown[]) => {
            mocks.save(...args);
            return Promise.resolve({ ...DEFAULT_ASSISTANT_IDENTITY, name: 'حكيم' });
          },
          setAvatar: (...args: unknown[]) => mocks.updateAvatar(...args),
          reset: (...args: unknown[]) => {
            mocks.reset(...args);
            return Promise.resolve();
          },
        },
        avatars: {
          upload: (...args: unknown[]) => mocks.avatarUpload(...args),
          remove: (...args: unknown[]) => mocks.avatarRemove(...args),
        },
      }),
  };
});

vi.mock('@/backend/services/chat/specialist-catalogue', () => ({
  specialistByKey: (key: string) => (key === 'dentist' ? { key } : null),
}));

import {
  readAssistantIdentity,
  removeAssistantAvatar,
  resetAssistantIdentity,
  saveAssistantIdentity,
  uploadAssistantAvatar,
} from '@/backend/controllers/assistant-identity';
import type { SessionIdentity } from '@/backend/transport/authenticated-handler';

const IDENTITY = {
  userId: 'user-1',
  userEmail: 'member@example.com',
  supabase: {},
} as unknown as SessionIdentity;

const HEADERS = new Headers({ 'sec-fetch-site': 'same-origin' });
const BODY = {
  name: 'حكيم',
  avatarVariant: null,
  voice: 'masculine' as const,
  tone: 'default' as const,
  note: null,
};

function body(result: Awaited<ReturnType<typeof readAssistantIdentity>>) {
  if ('redirect' in result) throw new Error('an identity write never redirects');
  return result;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.avatarUpload.mockResolvedValue('https://cdn.test/avatars/user-1/new.png');
  mocks.avatarRemove.mockResolvedValue(undefined);
});

/** The API refuses a bad key or name itself, before any row is touched. */
describe('the keyed assistant identity API', () => {
  it('refuses a reserved name for a specialist before the service runs', async () => {
    const result = body(
      await saveAssistantIdentity(IDENTITY, { ...BODY, name: 'نور' }, HEADERS, 'dentist')
    );

    expect(result.status).toBe(400);
    expect(result.body).toMatchObject({ success: false, error: 'هذا الاسم محجوز' });
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('refuses a key outside the catalogue', async () => {
    const result = body(await saveAssistantIdentity(IDENTITY, BODY, HEADERS, 'ghost'));

    expect(result.status).toBe(400);
    expect(result.body).toMatchObject({ success: false });
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('forwards a good key and body in one write', async () => {
    const result = body(await saveAssistantIdentity(IDENTITY, BODY, HEADERS, 'dentist'));

    expect(result.status).toBe(200);
    expect(mocks.save).toHaveBeenCalledWith('user-1', 'dentist', BODY, expect.any(String));
  });

  it('reads and resets the named key', async () => {
    mocks.read.mockResolvedValue({ name: 'حكيم' });
    mocks.reset.mockResolvedValue({ name: 'نور' });

    expect(body(await readAssistantIdentity(IDENTITY, 'dentist')).status).toBe(200);
    expect(mocks.read).toHaveBeenCalledWith('user-1', 'dentist');
    expect(body(await resetAssistantIdentity(IDENTITY, HEADERS, 'dentist')).status).toBe(200);
    expect(mocks.reset).toHaveBeenCalledWith('user-1', 'dentist');
  });

  it('replaces the face and deletes only the caller’s previous object', async () => {
    const previous = 'https://cdn.test/avatars/user-1/old.png';
    const next = 'https://cdn.test/avatars/user-1/new.png';
    mocks.read.mockResolvedValue({ avatarUrl: previous });
    mocks.avatarUpload.mockResolvedValue(next);
    mocks.updateAvatar.mockResolvedValue({ avatarUrl: next });
    const form = new FormData();
    form.append('file', new File([new Uint8Array(2)], 'me.webp', { type: 'image/webp' }));

    const result = body(await uploadAssistantAvatar(IDENTITY, form, HEADERS));

    expect(result.status).toBe(200);
    expect(mocks.avatarUpload).toHaveBeenCalledWith('user-1', expect.any(File));
    expect(mocks.updateAvatar).toHaveBeenCalledWith('user-1', 'default', next, expect.any(String));
    expect(mocks.avatarRemove).toHaveBeenCalledWith('user-1', previous);
  });

  it('removes the face and deletes only the caller’s own object', async () => {
    const previous = 'https://cdn.test/avatars/user-1/old.png';
    mocks.read.mockResolvedValue({ avatarUrl: previous });
    mocks.updateAvatar.mockResolvedValue({ avatarUrl: null });

    const result = body(await removeAssistantAvatar(IDENTITY, HEADERS));

    expect(result.status).toBe(200);
    expect(mocks.updateAvatar).toHaveBeenCalledWith('user-1', 'default', null, expect.any(String));
    expect(mocks.avatarRemove).toHaveBeenCalledWith('user-1', previous);
  });
});
