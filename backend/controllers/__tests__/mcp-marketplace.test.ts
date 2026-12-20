import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockStart = vi.fn();
const mockComplete = vi.fn();

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

vi.mock('@/backend/config/env', () => ({
  env: { origin: 'https://royaraqamia.com' },
}));

vi.mock('@/backend/config/mcp', async () => {
  const { McpConnectError } = await import('@/backend/services/mcp/marketplace/connect-service');
  return {
    McpConnectError,
    mcpCallbackUrl: () => 'https://royaraqamia.com/mcp/callback',
    createDefaultMcpConnectService: () => ({ start: mockStart, complete: mockComplete }),
    createDefaultMcpConnectionService: () => ({}),
  };
});

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  completeMcpConnection,
  mcpCallbackSignedOut,
  startMcpConnection,
} from '@/backend/controllers/mcp-marketplace';
import type { HttpResult } from '@/backend/transport/http-result';
import type { SessionIdentity } from '@/backend/transport/authenticated-handler';
import { McpConnectError } from '@/backend/services/mcp/marketplace/connect-service';

const SAME_ORIGIN = new Headers({ 'sec-fetch-site': 'same-origin' });

const IDENTITY = {
  userId: 'user-1',
  userEmail: 'user@example.com',
  supabase: {},
} as unknown as SessionIdentity;

const START_BODY = { registryName: 'com.supabase/mcp' };

/** The screen's code-to-sentence map, read from the source that owns it. */
const STORE_FAILURES: Record<string, string> = Object.fromEntries(
  (
    JSON.parse(readFileSync(resolve(process.cwd(), 'shared/copy/mcp-store.json'), 'utf8')) as {
      failures: { entries: { code: string; sentence: string }[] };
    }
  ).failures.entries.map((row) => [row.code, row.sentence])
);

interface RefusalBody {
  success?: boolean;
  code?: string;
  error?: string;
}

function bodyOf(result: HttpResult): RefusalBody | null {
  return 'body' in result ? (result.body as RefusalBody) : null;
}

/** The `?connect=` word the callback redirected with, or `null`. */
function outcomeOf(result: HttpResult): string | null {
  return 'redirect' in result ? new URL(result.redirect).searchParams.get('connect') : null;
}

/**
 * The refusal on the wire, and the sentence the screen draws for it (#2477,
 * ADR 0279).
 *
 * The store answered a plan-cap refusal twice: the callback's `?connect=` word
 * drew the copy source's sentence, and the start route's JSON body carried a
 * sentence the route composed. Nothing compared them, so one member could read
 * two versions of one refusal on one page. The pins below are what stop that: a
 * code the start route answers is a key of the screen's map, and it is the very
 * word the callback writes into `?connect=`.
 */
describe('mcp-marketplace controller: a refusal carries a code (#2477)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ['plan_limit', 402],
    ['blocked', 400],
    ['expired_state', 400],
  ] as const)('answers %s as a code beside the generated sentence', async (failure, status) => {
    mockStart.mockRejectedValue(new McpConnectError(failure, 'جملة الخادم.'));

    const result = await startMcpConnection(IDENTITY, SAME_ORIGIN, START_BODY);

    expect(result).toMatchObject({
      status,
      body: { success: false, code: failure, error: 'جملة الخادم.' },
    });
  });

  it('names a code the screen maps to a sentence', async () => {
    mockStart.mockRejectedValue(new McpConnectError('plan_limit', 'حدّ الخطة.'));

    const result = await startMcpConnection(IDENTITY, SAME_ORIGIN, START_BODY);

    expect(STORE_FAILURES.plan_limit).toBe('connectPlanLimit');
    expect(bodyOf(result)?.code).toBe('plan_limit');
  });

  it('writes the same word into the callback it answers the start route with', async () => {
    mockStart.mockRejectedValue(new McpConnectError('plan_limit', 'حدّ الخطة.'));
    const start = bodyOf(await startMcpConnection(IDENTITY, SAME_ORIGIN, START_BODY));

    mockComplete.mockRejectedValue(new McpConnectError('plan_limit', 'حدّ الخطة.'));
    const callback = outcomeOf(
      await completeMcpConnection(
        IDENTITY,
        new URLSearchParams({ state: 'state-1', code: 'code-1' })
      )
    );

    expect(start?.code).toBe('plan_limit');
    expect(callback).toBe(start?.code);
    expect(STORE_FAILURES[callback ?? '']).toBeDefined();
  });

  it('keeps the callback’s generic outcome for a failure no screen maps', async () => {
    // A consent that expired is a refusal the member acts on; a failure with no
    // sentence in the source is not, so it answers the tab's generic word.
    mockComplete.mockRejectedValue(new McpConnectError('expired_state', 'state expired'));
    const expired = outcomeOf(
      await completeMcpConnection(
        IDENTITY,
        new URLSearchParams({ state: 'state-1', code: 'code-1' })
      )
    );
    expect(STORE_FAILURES[expired ?? '']).toBe('connectInvalid');
  });

  it('answers a malformed start body with a code, not prose alone', async () => {
    const result = await startMcpConnection(IDENTITY, SAME_ORIGIN, { registryName: '' });

    expect(result).toMatchObject({
      status: 400,
      body: { success: false, code: 'invalid_request' },
    });
    expect(mockStart).not.toHaveBeenCalled();
  });

  it('answers a missing start body with a code, not prose alone', async () => {
    const result = await startMcpConnection(IDENTITY, SAME_ORIGIN, undefined);

    expect(result).toMatchObject({
      status: 400,
      body: { success: false, code: 'invalid_request' },
    });
    expect(mockStart).not.toHaveBeenCalled();
  });

  it('sends a signed-out callback to the sign-in state on the marketplace', () => {
    const signedOut = mcpCallbackSignedOut();

    expect(signedOut).toMatchObject({ status: 303 });
    expect(outcomeOf(signedOut)).toBe('signin');
  });
});
