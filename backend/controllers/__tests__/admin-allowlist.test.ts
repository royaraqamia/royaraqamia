import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockSync = vi.fn();

vi.mock('@/backend/config/admin-allowlist', () => ({
  createAdminAllowlistService: () => ({ sync: mockSync }),
}));

import { authenticateAdminSync, syncAdminAllowlist } from '@/backend/controllers/admin-allowlist';

const ENV_KEYS = ['ADMIN_SYNC_SECRET', 'SUPABASE_SERVICE_ROLE_KEY', 'ADMIN_EMAILS'];
const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

beforeEach(() => {
  vi.clearAllMocks();
  process.env.ADMIN_SYNC_SECRET = 'sync-secret';
  // The controller must never accept this one any more.
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_database_key';
  process.env.ADMIN_EMAILS = 'admin@example.com';
  mockSync.mockResolvedValue({ added: [], removed: [] });
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = originalEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe('syncAdminAllowlist', () => {
  it('refuses a request with no bearer token', () => {
    expect(authenticateAdminSync(null)).toBeNull();
    expect(mockSync).not.toHaveBeenCalled();
  });

  it('refuses the Supabase service-role key, even though it is a valid secret', () => {
    expect(authenticateAdminSync('Bearer sb_secret_database_key')).toBeNull();
    expect(mockSync).not.toHaveBeenCalled();
  });

  it('refuses a wrong token of the same length', () => {
    expect(authenticateAdminSync('Bearer nope-secret')).toBeNull();
    expect(mockSync).not.toHaveBeenCalled();
  });

  it('admits its own secret, and the sync runs for it', async () => {
    expect(authenticateAdminSync('Bearer sync-secret')).not.toBeNull();

    const result = await syncAdminAllowlist({ dryRun: true });

    expect(result.status).toBe(200);
    expect(mockSync).toHaveBeenCalledWith(['admin@example.com'], { dryRun: true });
  });

  it('refuses every request when the secret is not configured', () => {
    delete process.env.ADMIN_SYNC_SECRET;

    expect(authenticateAdminSync('Bearer sync-secret')).toBeNull();
    expect(mockSync).not.toHaveBeenCalled();
  });
});
