import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const { getSharePreview, checkRateLimit } = vi.hoisted(() => ({
  getSharePreview: vi.fn(),
  checkRateLimit: vi.fn(),
}));

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));

vi.mock('@/backend/config/rate-limiter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/backend/config/rate-limiter')>();
  return {
    ...actual,
    checkRateLimit: (...args: unknown[]) => checkRateLimit(...args),
  };
});

vi.mock('@/backend/config/flashcards', () => ({
  createFlashcardsService: () => ({ getSharePreview }),
  createPublicFlashcardsService: () => ({ getSharePreview }),
}));

vi.mock('@/backend/config/plans', () => ({ createPlanGate: () => ({}) }));

import { GET } from '@/app/cards/api/shares/[token]/route';

const TOKEN = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const IP = '203.0.113.09';
const PREVIEW = {
  title: 'مجموعة مشتركة',
  description: 'وصف',
  cardCount: 1,
  cards: [{ kind: 'basic', front: 'سؤال', back: 'جواب' }],
  createdAt: '2026-12-13T00:00:00.000Z',
};

function request() {
  return new NextRequest(`https://site.example/cards/api/shares/${TOKEN}`, {
    method: 'GET',
    headers: { 'cf-ray': 'x', 'cf-connecting-ip': IP },
  });
}

async function call(token = TOKEN) {
  return GET(request(), { params: Promise.resolve({ token }) });
}

beforeEach(() => {
  vi.clearAllMocks();
  checkRateLimit.mockResolvedValue(true);
  getSharePreview.mockResolvedValue(PREVIEW);
});

describe('GET /cards/api/shares/[token]', () => {
  it('answers the public preview with a keepable public cache header', async () => {
    const response = await call();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, preview: PREVIEW });
    expect(response.headers.get('cache-control')).toBe('public, max-age=0, must-revalidate');
    expect(checkRateLimit).toHaveBeenCalledWith(`deck-share-preview:${IP}`, 60, 60_000, {
      failClosed: true,
    });
  });

  it('refuses a malformed token before touching the preview store', async () => {
    const response = await call('short');

    expect(response.status).toBe(404);
    expect(getSharePreview).not.toHaveBeenCalled();
  });

  it('answers a revoked or unknown token as 404', async () => {
    getSharePreview.mockResolvedValue(null);

    const response = await call();

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ success: false });
  });

  it('keeps the per-address ceiling ahead of the preview read', async () => {
    checkRateLimit.mockResolvedValue(false);

    const response = await call();

    expect(response.status).toBe(429);
    expect(getSharePreview).not.toHaveBeenCalled();
  });

  it('answers a store failure as 500 instead of an empty preview', async () => {
    getSharePreview.mockRejectedValue(new Error('database down'));

    const response = await call();

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ success: false });
  });
});
