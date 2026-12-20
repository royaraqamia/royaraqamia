import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createHash } from 'node:crypto';
import { createMcpOAuthProvider, McpOAuthError, ACCESS_TOKEN_TTL_MS } from '../oauth-provider';
import { invalidateTokenCache, invalidateUserCache } from '../token-cache';

const PKCE_VERIFIER = 'verifier';
const PKCE_CHALLENGE = createHash('sha256').update(PKCE_VERIFIER, 'utf8').digest('base64url');

const mockClient = {
  id: 'client-1',
  client_id: 'client-1',
  client_secret_hash: null,
  client_name: 'Test Client',
  redirect_uris: ['http://localhost:3000/callback'],
  scopes: ['community.read', 'community.write'],
  created_at: '2026-01-01T00:00:00Z',
  expires_at: null,
};

const mockCodeRecord = {
  id: 'code-1',
  code_hash: 'code-hash',
  client_id: 'client-1',
  user_id: 'user-123',
  code_challenge: PKCE_CHALLENGE,
  challenge_method: 'S256',
  redirect_uri: 'http://localhost:3000/callback',
  scope: ['community.read'],
  session_enc: 'enc-session',
  expires_at: new Date(Date.now() + 600_000).toISOString(),
  used_at: null,
};

const mockTokenRecord = {
  id: 'tok-1',
  token_hash: 'refresh-hash',
  kind: 'refresh',
  client_id: 'client-1',
  user_id: 'user-123',
  scope: ['community.read'],
  session_enc: 'enc-session',
  refresh_token_hash: null,
  expires_at: new Date(Date.now() + 3_600_000).toISOString(),
  revoked_at: null,
  last_used_at: null,
};

/**
 * A ciphertext the mint path wrote (marked as ours) versus a pre-amendment row
 * (a copy of the user's browser session). Only the first may be signed out.
 */
const OWNED_SESSION_ENC = 'mcp-bridge-1-enc';
const BORROWED_SESSION_ENC = 'enc-session';
const OWNED_REFRESH_TOKEN = `rt(${OWNED_SESSION_ENC})`;

const mockRepo = {
  getClient: vi.fn(),
  createClient: vi.fn(),
  saveAuthCode: vi.fn(),
  getAuthCode: vi.fn(),
  markAuthCodeUsed: vi.fn(),
  createToken: vi.fn(),
  getTokenByHash: vi.fn(),
  getAccessTokenByRefreshHash: vi.fn(),
  touchTokenLastUsed: vi.fn(),
  claimRefreshToken: vi.fn(),
  revokeToken: vi.fn(),
  revokeAllUserTokens: vi.fn(),
  listUserSessionEncs: vi.fn(),
  listUserGrants: vi.fn(),
  revokeUserClientTokens: vi.fn(),
  deleteUserClientAuthCodes: vi.fn(),
  deleteUserAuthCodes: vi.fn(),
  deleteExpired: vi.fn(),
};

const mockBridgeSessions = { revoke: vi.fn() };

vi.mock('@/backend/repositories/mcp/mcp-oauth-repository', () => ({
  createMcpOAuthRepository: () => mockRepo,
}));

vi.mock('@/backend/shared/mcp-token-crypto', () => ({
  hashToken: vi.fn((t: string) => `hash-${t}`),
  generateOpaqueToken: vi.fn(() => 'opaque-token'),
  encryptSecret: vi.fn((p: string) => `enc(${p})`),
  decryptSecret: vi.fn((p: string) => `dec(${p})`),
  // Mirrors the real marker (see mcp-token-crypto): the mint path's ciphertext is
  // ours, anything older is borrowed and must never be revoked.
  readBridgeSession: vi.fn((payload: string) => ({
    refreshToken: `rt(${payload})`,
    owned: payload.includes(OWNED_SESSION_ENC),
  })),
  constantTimeEqual: vi.fn((a: string, b: string) => a === b),
}));

vi.mock('@/backend/services/mcp/token-cache', () => ({
  getCachedContext: vi.fn(),
  setCachedContext: vi.fn(),
  invalidateTokenCache: vi.fn(),
  invalidateUserCache: vi.fn(),
  clearAllTokenCache: vi.fn(),
}));

describe('createMcpOAuthProvider', () => {
  let provider: ReturnType<typeof createMcpOAuthProvider>;

  beforeEach(() => {
    vi.clearAllMocks();
    // Per-test defaults: clearAllMocks keeps implementations, so a value set by
    // one test would otherwise answer the next one's reads.
    mockRepo.getTokenByHash.mockResolvedValue(null);
    mockRepo.getAccessTokenByRefreshHash.mockResolvedValue(null);
    mockRepo.getAuthCode.mockResolvedValue(null);
    // The default: this caller wins the rotation claim. Tests that care about the
    // loser override it.
    mockRepo.claimRefreshToken.mockResolvedValue(true);
    mockRepo.listUserSessionEncs.mockResolvedValue([]);
    mockBridgeSessions.revoke.mockResolvedValue(true);
    provider = createMcpOAuthProvider({
      repo: mockRepo as any,
      bridgeSessions: mockBridgeSessions as any,
    });
  });

  describe('registerClient', () => {
    it('creates a client with hashed secret and filtered scopes', async () => {
      mockRepo.createClient.mockResolvedValue(mockClient);

      const result = await provider.registerClient({
        clientId: 'client-1',
        clientName: 'Test Client',
        redirectUris: ['http://localhost:3000/callback'],
        clientSecret: 'secret',
        scopes: ['community.read', 'not-a-scope' as any],
      });

      expect(mockRepo.createClient).toHaveBeenCalledWith(
        expect.objectContaining({
          clientId: 'client-1',
          clientSecretHash: 'hash-secret',
          scopes: ['community.read'],
        })
      );
      expect(result).toEqual(mockClient);
    });
  });

  describe('validateAuthorizationRequest', () => {
    const base = {
      clientId: 'client-1',
      redirectUri: 'http://localhost:3000/callback',
      codeChallenge: PKCE_CHALLENGE,
      codeChallengeMethod: 'S256',
    };

    it('returns the client and redirect when the request satisfies every rule', async () => {
      mockRepo.getClient.mockResolvedValue(mockClient);

      await expect(provider.validateAuthorizationRequest(base)).resolves.toEqual({
        client: mockClient,
        redirectUri: base.redirectUri,
        codeChallenge: PKCE_CHALLENGE,
        codeChallengeMethod: 'S256',
      });
    });

    it('refuses an unknown client', async () => {
      mockRepo.getClient.mockResolvedValue(null);

      await expect(provider.validateAuthorizationRequest(base)).rejects.toMatchObject({
        status: 401,
        code: 'unauthorized_client',
        redirectUri: null,
      });
    });

    it('refuses an unregistered redirect_uri without a redirect target', async () => {
      mockRepo.getClient.mockResolvedValue(mockClient);

      await expect(
        provider.validateAuthorizationRequest({ ...base, redirectUri: 'https://evil.example/cb' })
      ).rejects.toMatchObject({
        status: 400,
        code: 'invalid_request',
        redirectUri: null,
        registeredRedirectUris: mockClient.redirect_uris,
      });
    });

    it('refuses an expired client and returns only a verified redirect target', async () => {
      mockRepo.getClient.mockResolvedValue({
        ...mockClient,
        expires_at: '2020-01-01T00:00:00Z',
      });

      await expect(provider.validateAuthorizationRequest(base)).rejects.toMatchObject({
        status: 401,
        code: 'unauthorized_client',
        redirectUri: base.redirectUri,
      });
      await expect(
        provider.validateAuthorizationRequest({ ...base, redirectUri: 'https://evil.example/cb' })
      ).rejects.toMatchObject({
        status: 401,
        code: 'unauthorized_client',
        redirectUri: null,
      });
    });

    it('requires an explicit S256 code challenge method', async () => {
      mockRepo.getClient.mockResolvedValue(mockClient);

      for (const codeChallengeMethod of [null, '', 'plain']) {
        await expect(
          provider.validateAuthorizationRequest({ ...base, codeChallengeMethod })
        ).rejects.toMatchObject({
          status: 400,
          code: 'invalid_request',
          redirectUri: base.redirectUri,
        });
      }
      await expect(
        provider.validateAuthorizationRequest({ ...base, codeChallenge: null })
      ).rejects.toMatchObject({ code: 'invalid_request', redirectUri: base.redirectUri });
    });

    it('rejects an unsupported response_type before the later checks', async () => {
      mockRepo.getClient.mockResolvedValue(mockClient);

      await expect(
        provider.validateAuthorizationRequest({ ...base, responseType: 'token' })
      ).rejects.toMatchObject({
        status: 400,
        code: 'unsupported_response_type',
        redirectUri: base.redirectUri,
      });
      await expect(
        provider.validateAuthorizationRequest({
          ...base,
          responseType: null,
          redirectUri: 'https://evil.example/cb',
        })
      ).rejects.toMatchObject({
        code: 'unsupported_response_type',
        redirectUri: null,
      });
    });
  });

  describe('createAuthorizationCode', () => {
    it('refuses to mint a code without an explicit S256 challenge', async () => {
      for (const codeChallengeMethod of [null, '', 'plain']) {
        await expect(
          provider.createAuthorizationCode({
            client: mockClient,
            redirectUri: 'http://localhost:3000/callback',
            scope: ['community.read'],
            codeChallenge: 'challenge-abc',
            codeChallengeMethod,
            userId: 'user-123',
            sessionEnc: 'enc-session',
          })
        ).rejects.toMatchObject({ code: 'invalid_request' });
      }
      await expect(
        provider.createAuthorizationCode({
          client: mockClient,
          redirectUri: 'http://localhost:3000/callback',
          scope: ['community.read'],
          codeChallenge: null,
          codeChallengeMethod: 'S256',
          userId: 'user-123',
          sessionEnc: 'enc-session',
        })
      ).rejects.toMatchObject({ code: 'invalid_request' });
      expect(mockRepo.saveAuthCode).not.toHaveBeenCalled();
    });

    it('refuses an unregistered redirect_uri and an expired client', async () => {
      await expect(
        provider.createAuthorizationCode({
          client: mockClient,
          redirectUri: 'https://evil.example/cb',
          scope: ['community.read'],
          codeChallenge: 'challenge-abc',
          codeChallengeMethod: 'S256',
          userId: 'user-123',
          sessionEnc: 'enc-session',
        })
      ).rejects.toMatchObject({ code: 'invalid_request' });
      await expect(
        provider.createAuthorizationCode({
          client: { ...mockClient, expires_at: '2020-01-01T00:00:00Z' },
          redirectUri: 'http://localhost:3000/callback',
          scope: ['community.read'],
          codeChallenge: 'challenge-abc',
          codeChallengeMethod: 'S256',
          userId: 'user-123',
          sessionEnc: 'enc-session',
        })
      ).rejects.toMatchObject({ code: 'unauthorized_client' });
      expect(mockRepo.saveAuthCode).not.toHaveBeenCalled();
    });

    it('stores a hashed code and returns the plaintext code', async () => {
      const { code, redirectUri } = await provider.createAuthorizationCode({
        client: mockClient,
        redirectUri: 'http://localhost:3000/callback',
        scope: ['community.read'],
        codeChallenge: 'challenge-abc',
        codeChallengeMethod: 'S256',
        userId: 'user-123',
        sessionEnc: 'enc-session',
      });

      expect(code).toBe('opaque-token');
      expect(redirectUri).toBe('http://localhost:3000/callback');
      expect(mockRepo.saveAuthCode).toHaveBeenCalledWith(
        expect.objectContaining({
          codeHash: 'hash-opaque-token',
          clientId: 'client-1',
          userId: 'user-123',
          scope: ['community.read'],
        })
      );
    });
  });

  describe('verifyPkce', () => {
    it('verifies a correct S256 verifier', () => {
      const valid = provider.verifyPkce(PKCE_VERIFIER, PKCE_CHALLENGE, 'S256');
      expect(valid).toBe(true);
    });

    it('rejects missing verifier or challenge', () => {
      expect(provider.verifyPkce('', 'challenge', 'S256')).toBe(false);
      expect(provider.verifyPkce('verifier', '', 'S256')).toBe(false);
    });

    it('rejects non-S256 methods', () => {
      expect(provider.verifyPkce('verifier', 'challenge', 'plain')).toBe(false);
    });
  });

  describe('exchangeCodeForTokens', () => {
    it('issues a token pair for a valid code', async () => {
      mockRepo.getAuthCode.mockResolvedValue(mockCodeRecord);
      mockRepo.markAuthCodeUsed.mockResolvedValue(true);
      mockRepo.createToken.mockResolvedValue(undefined);

      const response = await provider.exchangeCodeForTokens({
        code: 'code-1',
        codeVerifier: PKCE_VERIFIER,
        client: mockClient,
        redirectUri: 'http://localhost:3000/callback',
      });

      expect(mockRepo.markAuthCodeUsed).toHaveBeenCalledWith('code-1');
      // The claim shreds the code row, but the exchange read it first, so the
      // bridge ciphertext still reaches the pair it is minted from.
      expect(mockRepo.createToken).toHaveBeenCalledWith(
        expect.objectContaining({ sessionEnc: mockCodeRecord.session_enc })
      );
      expect(response).toEqual({
        access_token: 'opaque-token',
        token_type: 'Bearer',
        expires_in: ACCESS_TOKEN_TTL_MS / 1000,
        refresh_token: 'opaque-token',
        scope: 'community.read',
      });
    });

    it('rejects a code lost to a concurrent redemption and issues no tokens', async () => {
      // The row still looks unused when read; the atomic claim fails because a
      // racing request flipped used_at first (RFC 6749 §4.1.2 replay guard).
      mockRepo.getAuthCode.mockResolvedValue(mockCodeRecord);
      mockRepo.markAuthCodeUsed.mockResolvedValue(false);

      await expect(
        provider.exchangeCodeForTokens({
          code: 'code-1',
          codeVerifier: PKCE_VERIFIER,
          client: mockClient,
          redirectUri: 'http://localhost:3000/callback',
        })
      ).rejects.toMatchObject({ code: 'invalid_grant' });

      expect(mockRepo.createToken).not.toHaveBeenCalled();
    });

    it('rejects an already-used code', async () => {
      mockRepo.getAuthCode.mockResolvedValue({
        ...mockCodeRecord,
        used_at: '2026-01-01T00:00:00Z',
      });

      await expect(
        provider.exchangeCodeForTokens({
          code: 'code-1',
          codeVerifier: 'verifier',
          client: mockClient,
          redirectUri: 'http://localhost:3000/callback',
        })
      ).rejects.toThrow(McpOAuthError);
    });

    it('rejects an expired code', async () => {
      mockRepo.getAuthCode.mockResolvedValue({
        ...mockCodeRecord,
        expires_at: new Date(Date.now() - 600_000).toISOString(),
      });

      await expect(
        provider.exchangeCodeForTokens({
          code: 'code-1',
          codeVerifier: 'verifier',
          client: mockClient,
          redirectUri: 'http://localhost:3000/callback',
        })
      ).rejects.toThrow(McpOAuthError);
    });

    it('rejects a mismatched redirect_uri', async () => {
      mockRepo.getAuthCode.mockResolvedValue(mockCodeRecord);

      await expect(
        provider.exchangeCodeForTokens({
          code: 'code-1',
          codeVerifier: 'verifier',
          client: mockClient,
          redirectUri: 'http://evil.com/callback',
        })
      ).rejects.toThrow(McpOAuthError);
    });

    // ADR 0179: authorize accepts the loopback port the client bound this run.
    // The exchange must still repeat the exact value the code was issued for.
    it('rejects a loopback redirect_uri on another port at exchange time', async () => {
      mockRepo.getAuthCode.mockResolvedValue({
        ...mockCodeRecord,
        redirect_uri: 'http://127.0.0.1:52151/callback',
      });

      await expect(
        provider.exchangeCodeForTokens({
          code: 'code-1',
          codeVerifier: PKCE_VERIFIER,
          client: mockClient,
          redirectUri: 'http://127.0.0.1:63881/callback',
        })
      ).rejects.toMatchObject({
        code: 'invalid_grant',
        errorDescription: 'redirect_uri does not match the authorization request',
      });
      expect(mockRepo.createToken).not.toHaveBeenCalled();
    });
  });

  describe('refreshAccessToken', () => {
    it('rotates the token pair', async () => {
      mockRepo.getTokenByHash.mockResolvedValue(mockTokenRecord);
      mockRepo.getAccessTokenByRefreshHash.mockResolvedValue({
        ...mockTokenRecord,
        id: 'tok-access',
        kind: 'access',
        refresh_token_hash: 'hash-refresh',
      });

      const response = await provider.refreshAccessToken({
        refreshToken: 'refresh-1',
        client: mockClient,
      });

      expect(mockRepo.claimRefreshToken).toHaveBeenCalledWith('tok-1');
      expect(mockRepo.revokeToken).toHaveBeenCalledWith('tok-access');
      expect(response.refresh_token).toBe('opaque-token');
    });

    it('rotates even when the paired access row was swept (expired)', async () => {
      mockRepo.getTokenByHash.mockResolvedValue(mockTokenRecord);
      mockRepo.getAccessTokenByRefreshHash.mockResolvedValue(null);

      const response = await provider.refreshAccessToken({
        refreshToken: 'refresh-1',
        client: mockClient,
      });

      expect(mockRepo.claimRefreshToken).toHaveBeenCalledWith('tok-1');
      expect(mockRepo.revokeToken).not.toHaveBeenCalledWith('tok-access');
      expect(response.refresh_token).toBe('opaque-token');
      expect(mockRepo.createToken).toHaveBeenCalledWith(
        expect.objectContaining({ sessionEnc: mockTokenRecord.session_enc })
      );
    });

    it('invalidates the cached context for the superseded access token', async () => {
      mockRepo.getTokenByHash.mockResolvedValue(mockTokenRecord);
      mockRepo.getAccessTokenByRefreshHash.mockResolvedValue({
        ...mockTokenRecord,
        id: 'tok-access',
        kind: 'access',
        token_hash: 'access-hash',
        refresh_token_hash: 'refresh-hash',
      });

      await provider.refreshAccessToken({ refreshToken: 'refresh-1', client: mockClient });

      expect(invalidateTokenCache).toHaveBeenCalledWith('access-hash');
    });

    it('invalidates nothing when the paired access row was swept (expired)', async () => {
      mockRepo.getTokenByHash.mockResolvedValue(mockTokenRecord);
      mockRepo.getAccessTokenByRefreshHash.mockResolvedValue(null);

      await provider.refreshAccessToken({ refreshToken: 'refresh-1', client: mockClient });

      expect(invalidateTokenCache).not.toHaveBeenCalled();
    });

    it('rejects a revoked refresh token', async () => {
      mockRepo.getTokenByHash.mockResolvedValue({
        ...mockTokenRecord,
        revoked_at: '2026-01-01T00:00:00Z',
      });

      await expect(
        provider.refreshAccessToken({ refreshToken: 'refresh-1', client: mockClient })
      ).rejects.toThrow(McpOAuthError);
    });

    it('rejects a missing refresh token', async () => {
      mockRepo.getTokenByHash.mockResolvedValue(null);

      await expect(
        provider.refreshAccessToken({ refreshToken: 'refresh-1', client: mockClient })
      ).rejects.toThrow(McpOAuthError);
    });

    it('answers invalid_grant when the rotation claim is lost, minting nothing', async () => {
      mockRepo.getTokenByHash.mockResolvedValue(mockTokenRecord);
      mockRepo.getAccessTokenByRefreshHash.mockResolvedValue({
        ...mockTokenRecord,
        id: 'tok-access',
        kind: 'access',
        token_hash: 'access-hash',
        refresh_token_hash: 'refresh-hash',
      });
      mockRepo.claimRefreshToken.mockResolvedValue(false);

      await expect(
        provider.refreshAccessToken({ refreshToken: 'refresh-1', client: mockClient })
      ).rejects.toMatchObject({ code: 'invalid_grant' });

      // The loser revokes nothing and mints nothing: the pair belongs to whoever
      // won the claim.
      expect(mockRepo.createToken).not.toHaveBeenCalled();
      expect(mockRepo.revokeToken).not.toHaveBeenCalled();
      expect(invalidateTokenCache).not.toHaveBeenCalled();
    });

    it('lets exactly one of two overlapping refreshes rotate the token', async () => {
      // A barrier on the read keeps the interleaving honest: without the atomic
      // claim both requests reach the revocation with the row still live, which
      // is the bug. Each read waits until both requests have read the row.
      let readers = 0;
      let release: (() => void) | undefined;
      const bothRead = new Promise<void>((resolve) => {
        release = resolve;
      });
      mockRepo.getTokenByHash.mockImplementation(async () => {
        readers += 1;
        if (readers === 2) release?.();
        await bothRead;
        return mockTokenRecord;
      });
      mockRepo.getAccessTokenByRefreshHash.mockResolvedValue(null);

      let claims = 0;
      mockRepo.claimRefreshToken.mockImplementation(async () => {
        claims += 1;
        return claims === 1;
      });

      const results = await Promise.allSettled([
        provider.refreshAccessToken({ refreshToken: 'refresh-1', client: mockClient }),
        provider.refreshAccessToken({ refreshToken: 'refresh-1', client: mockClient }),
      ]);

      const fulfilled = results.filter((result) => result.status === 'fulfilled');
      const rejected = results.filter(
        (result): result is PromiseRejectedResult => result.status === 'rejected'
      );
      expect(fulfilled).toHaveLength(1);
      expect(rejected.map((result) => result.reason.code)).toEqual(['invalid_grant']);
      // Both requests tried to claim; one pair was minted, for the winner alone.
      expect(mockRepo.claimRefreshToken).toHaveBeenCalledTimes(2);
      expect(mockRepo.createToken).toHaveBeenCalledTimes(2);
    });
  });

  describe('verifyAccessToken', () => {
    it('returns token info for a valid access token', async () => {
      mockRepo.getTokenByHash.mockResolvedValue({
        ...mockTokenRecord,
        kind: 'access',
      });

      const result = await provider.verifyAccessToken('access-token');

      expect(result).toEqual({
        clientId: 'client-1',
        userId: 'user-123',
        scopes: ['community.read'],
        expiresAt: expect.any(Date),
      });
    });

    it('returns null for a revoked token', async () => {
      mockRepo.getTokenByHash.mockResolvedValue({
        ...mockTokenRecord,
        kind: 'access',
        revoked_at: '2026-01-01T00:00:00Z',
      });

      expect(await provider.verifyAccessToken('access-token')).toBeNull();
    });

    it('returns null for a refresh token (not an access token)', async () => {
      mockRepo.getTokenByHash.mockResolvedValue(mockTokenRecord);

      expect(await provider.verifyAccessToken('refresh-token')).toBeNull();
    });

    it('returns null for an unknown token', async () => {
      mockRepo.getTokenByHash.mockResolvedValue(null);
      expect(await provider.verifyAccessToken('nope')).toBeNull();
    });
  });

  describe('revokeToken', () => {
    it('revokes the token', async () => {
      mockRepo.getTokenByHash.mockResolvedValue(mockTokenRecord);

      await provider.revokeToken({ token: 'refresh-1', client: mockClient });

      expect(mockRepo.revokeToken).toHaveBeenCalledWith('tok-1');
    });

    it('silently succeeds for an unknown token', async () => {
      mockRepo.getTokenByHash.mockResolvedValue(null);

      await expect(
        provider.revokeToken({ token: 'nope', client: mockClient })
      ).resolves.toBeUndefined();

      expect(invalidateTokenCache).not.toHaveBeenCalled();
    });

    it('invalidates the cached context for a revoked access token', async () => {
      mockRepo.getTokenByHash.mockResolvedValue({
        ...mockTokenRecord,
        kind: 'access',
        token_hash: 'access-hash',
      });

      await provider.revokeToken({ token: 'access-1', client: mockClient });

      expect(invalidateTokenCache).toHaveBeenCalledWith('access-hash');
    });

    it('invalidates the paired access token cache entry when a refresh token is revoked', async () => {
      mockRepo.getTokenByHash.mockResolvedValue(mockTokenRecord);
      mockRepo.getAccessTokenByRefreshHash.mockResolvedValue({
        ...mockTokenRecord,
        id: 'tok-access',
        kind: 'access',
        token_hash: 'access-hash',
      });

      await provider.revokeToken({ token: 'refresh-1', client: mockClient });

      expect(invalidateTokenCache).toHaveBeenCalledWith('refresh-hash');
      expect(invalidateTokenCache).toHaveBeenCalledWith('access-hash');
    });

    it('signs out the grant’s own bridge session when the refresh token is revoked', async () => {
      mockRepo.getTokenByHash.mockResolvedValue({
        ...mockTokenRecord,
        session_enc: OWNED_SESSION_ENC,
      });

      await provider.revokeToken({ token: 'refresh-1', client: mockClient });

      // "Revoking a grant releases Supabase access" has to be true of the live
      // case too, not just of the retirement that GoTrue already killed.
      expect(mockBridgeSessions.revoke).toHaveBeenCalledWith(OWNED_REFRESH_TOKEN);
    });

    it('signs out the rotated ciphertext the paired access row carries too', async () => {
      mockRepo.getTokenByHash.mockResolvedValue({
        ...mockTokenRecord,
        session_enc: OWNED_SESSION_ENC,
      });
      // The data plane writes each rotation back to the access row, so the two
      // rows of one grant can name two different (both live) refresh tokens.
      mockRepo.getAccessTokenByRefreshHash.mockResolvedValue({
        ...mockTokenRecord,
        id: 'tok-access',
        kind: 'access',
        token_hash: 'access-hash',
        session_enc: `rotated-${OWNED_SESSION_ENC}`,
      });

      await provider.revokeToken({ token: 'refresh-1', client: mockClient });

      expect(mockBridgeSessions.revoke).toHaveBeenCalledWith(OWNED_REFRESH_TOKEN);
      expect(mockBridgeSessions.revoke).toHaveBeenCalledWith(`rt(rotated-${OWNED_SESSION_ENC})`);
    });

    it('leaves a borrowed browser session alone', async () => {
      mockRepo.getTokenByHash.mockResolvedValue({
        ...mockTokenRecord,
        session_enc: BORROWED_SESSION_ENC,
      });

      await provider.revokeToken({ token: 'refresh-1', client: mockClient });

      // Pre-amendment rows hold a copy of the user's browser session: signing it
      // out would sign them out of the website (ADR 0023).
      expect(mockBridgeSessions.revoke).not.toHaveBeenCalled();
    });

    it('keeps the session alive when only the access token is revoked', async () => {
      mockRepo.getTokenByHash.mockResolvedValue({
        ...mockTokenRecord,
        kind: 'access',
        token_hash: 'access-hash',
        session_enc: OWNED_SESSION_ENC,
      });

      await provider.revokeToken({ token: 'access-1', client: mockClient });

      // The refresh row is untouched and can still mint a pair, so the grant is
      // alive and its session has to stay usable.
      expect(mockBridgeSessions.revoke).not.toHaveBeenCalled();
    });
  });

  describe('revokeAllUserTokens', () => {
    it('revokes all tokens for a user and drops their cached contexts', async () => {
      await provider.revokeAllUserTokens('user-123');
      expect(mockRepo.revokeAllUserTokens).toHaveBeenCalledWith('user-123');
      expect(invalidateUserCache).toHaveBeenCalledWith('user-123');
    });

    it('drops live authorization codes so a mid-exchange client cannot mint a new grant', async () => {
      await provider.revokeAllUserTokens('user-123');

      expect(mockRepo.deleteUserAuthCodes).toHaveBeenCalledWith('user-123');
    });

    it('signs out every minted bridge session it strands, and nothing else', async () => {
      mockRepo.listUserSessionEncs.mockResolvedValue([
        BORROWED_SESSION_ENC,
        OWNED_SESSION_ENC,
        OWNED_SESSION_ENC,
      ]);

      await provider.revokeAllUserTokens('user-123');

      expect(mockRepo.listUserSessionEncs).toHaveBeenCalledWith('user-123');
      // The borrowed row is a browser session; the duplicate is one session
      // named by both rows of a pair.
      expect(mockBridgeSessions.revoke).toHaveBeenCalledTimes(1);
      expect(mockBridgeSessions.revoke).toHaveBeenCalledWith(OWNED_REFRESH_TOKEN);
    });

    it('reads the ciphertexts before the shred that would take them away', async () => {
      const order: string[] = [];
      mockRepo.listUserSessionEncs.mockImplementation(async () => {
        order.push('read');
        return [];
      });
      mockRepo.revokeAllUserTokens.mockImplementation(async () => {
        order.push('revoke');
      });

      await provider.revokeAllUserTokens('user-123');

      expect(order).toEqual(['read', 'revoke']);
    });

    it('still resolves when a sign-out fails, and does not fail the other ones', async () => {
      mockRepo.listUserSessionEncs.mockResolvedValue([
        OWNED_SESSION_ENC,
        `other-${OWNED_SESSION_ENC}`,
      ]);
      mockBridgeSessions.revoke
        .mockRejectedValueOnce(new Error('GoTrue down'))
        .mockResolvedValueOnce(true);

      // The tokens are already revoked: a session that will not sign out must not
      // turn a successful disconnect into a 500, nor withhold its sibling.
      await expect(provider.revokeAllUserTokens('user-123')).resolves.toBeUndefined();
      expect(mockBridgeSessions.revoke).toHaveBeenCalledTimes(2);
    });
  });

  describe('listUserGrants', () => {
    it('asks the repository for the user’s live grants as of now', async () => {
      const grants = [
        {
          client_id: 'client-1',
          client_name: 'Claude Code',
          connected_at: '2026-09-01T10:00:00Z',
          last_used_at: null,
        },
      ];
      mockRepo.listUserGrants.mockResolvedValue(grants);

      await expect(provider.listUserGrants('user-123')).resolves.toEqual(grants);
      expect(mockRepo.listUserGrants).toHaveBeenCalledWith('user-123', expect.any(Date));
    });
  });

  describe('revokeUserClient', () => {
    it('revokes one client’s tokens and drops the user’s cached contexts', async () => {
      await provider.revokeUserClient('user-123', 'client-1');

      expect(mockRepo.revokeUserClientTokens).toHaveBeenCalledWith('user-123', 'client-1');
      // Coarse and deliberate: a cached context must never outlive its revocation.
      expect(invalidateUserCache).toHaveBeenCalledWith('user-123');
      expect(mockRepo.revokeAllUserTokens).not.toHaveBeenCalled();
    });

    it('drops that client’s live authorization codes, and only that client’s', async () => {
      await provider.revokeUserClient('user-123', 'client-1');

      expect(mockRepo.deleteUserClientAuthCodes).toHaveBeenCalledWith('user-123', 'client-1');
      expect(mockRepo.deleteUserAuthCodes).not.toHaveBeenCalled();
    });

    it('signs out that client’s minted session, and only that client’s', async () => {
      mockRepo.listUserSessionEncs.mockResolvedValue([OWNED_SESSION_ENC]);

      await provider.revokeUserClient('user-123', 'client-1');

      // The lookup is scoped, so another client's live session is never touched —
      // disconnecting one app must not sign the user out of another.
      expect(mockRepo.listUserSessionEncs).toHaveBeenCalledWith('user-123', 'client-1');
      expect(mockBridgeSessions.revoke).toHaveBeenCalledWith(OWNED_REFRESH_TOKEN);
    });
  });
});
