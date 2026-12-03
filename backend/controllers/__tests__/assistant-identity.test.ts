import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  reset: vi.fn(),
  read: vi.fn(),
  updateAvatar: vi.fn(),
  removeAvatar: vi.fn(),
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
          upload: vi.fn(async () => 'https://cdn.test/new.png'),
          remove: vi.fn(async () => undefined),
        },
      }),
  };
});

vi.mock('@/backend/services/chat/specialist-catalogue', () => ({
  specialistByKey: (key: string) => (key === 'dentist' ? { key } : null),
}));

vi.mock('@/backend/transport/session-handler', () => ({
  withAuthenticatedUser: async (
    fn: (session: { userId: string; supabase: unknown }) => unknown,
    options?: { mapError?: (error: unknown) => unknown }
  ) => {
    try {
      return await fn({ userId: 'user-1', supabase: {} });
    } catch (error) {
      return options?.mapError ? options.mapError(error) : Promise.reject(error);
    }
  },
}));

vi.mock('@/backend/middleware/http', () => ({ checkRateLimitApi: vi.fn(async () => null) }));

import {
  readAssistantIdentity,
  resetAssistantIdentity,
  saveAssistantIdentity,
} from '@/backend/controllers/assistant-identity';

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

/** The API refuses a bad key or name itself, before any row is touched. */
describe('the keyed assistant identity API', () => {
  it('refuses a reserved name for a specialist before the service runs', async () => {
    const result = body(await saveAssistantIdentity({ ...BODY, name: 'نور' }, HEADERS, 'dentist'));

    expect(result.status).toBe(400);
    expect(result.body).toMatchObject({ success: false, error: 'هذا الاسم محجوز' });
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('refuses a key outside the catalogue', async () => {
    const result = body(await saveAssistantIdentity(BODY, HEADERS, 'ghost'));

    expect(result.status).toBe(400);
    expect(result.body).toMatchObject({ success: false });
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('forwards a good key and body in one write', async () => {
    const result = body(await saveAssistantIdentity(BODY, HEADERS, 'dentist'));

    expect(result.status).toBe(200);
    expect(mocks.save).toHaveBeenCalledWith('user-1', 'dentist', BODY, expect.any(String));
  });

  it('reads and resets the named key', async () => {
    mocks.read.mockResolvedValue({ name: 'حكيم' });
    mocks.reset.mockResolvedValue({ name: 'نور' });

    expect(body(await readAssistantIdentity('dentist')).status).toBe(200);
    expect(mocks.read).toHaveBeenCalledWith('user-1', 'dentist');
    expect(body(await resetAssistantIdentity(HEADERS, 'dentist')).status).toBe(200);
    expect(mocks.reset).toHaveBeenCalledWith('user-1', 'dentist');
  });
});
