import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';

import {
  clearAllSnapshots,
  readPublicSnapshot,
  writePublicSnapshot,
} from '@/frontend/shared/local-store/snapshot';
import type { DeckSharePreview } from '@/shared/contracts/flashcards';

vi.mock('../shared-deck-preview', () => ({
  SharedDeckPreview: ({ preview }: { preview: DeckSharePreview }) => (
    <div data-testid="shared-preview">{preview.title}</div>
  ),
}));

import { SharedDeckLive } from '../shared-deck-live';
import { FLASHCARDS_COPY as C } from '../flashcards-copy';

const TOKEN = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const ROUTE = `/cards/shared/${TOKEN}`;
const PREVIEW: DeckSharePreview = {
  title: 'مجموعة مشتركة',
  description: 'وصف',
  cardCount: 1,
  cards: [{ kind: 'basic', front: 'سؤال', back: 'جواب' }],
  createdAt: '2026-12-13T00:00:00.000Z',
};

function response(status: number, body: unknown, cacheControl = 'no-store') {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'Cache-Control': cacheControl }),
    json: vi.fn().mockResolvedValue(body),
  } as unknown as Response;
}

const fetchMock = vi.fn();

beforeEach(() => {
  window.localStorage.clear();
  clearAllSnapshots();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('SharedDeckLive', () => {
  it('paints the live preview and records the public answer', async () => {
    fetchMock.mockResolvedValue(
      response(200, { success: true, preview: PREVIEW }, 'public, max-age=0, must-revalidate')
    );

    render(<SharedDeckLive token={TOKEN} />);

    expect(await screen.findByText('مجموعة مشتركة')).toBeInTheDocument();
    expect(screen.queryByText(C.sharedStaleBadge)).not.toBeInTheDocument();
    await waitFor(() => expect(readPublicSnapshot(ROUTE)).toEqual(PREVIEW));
  });

  it('paints a last-seen deck with a stale marker when the request cannot answer', async () => {
    writePublicSnapshot(ROUTE, PREVIEW);
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

    render(<SharedDeckLive token={TOKEN} />);

    expect(await screen.findByText('مجموعة مشتركة')).toBeInTheDocument();
    expect(screen.getByText(C.sharedStaleBadge)).toBeInTheDocument();
    expect(screen.getByText(C.sharedStaleNote)).toBeInTheDocument();
    await expect(screen.findByText('يتطلَّب الاتصال بالإنترنت')).resolves.toBeInTheDocument();
  });

  it('drops the cached copy when the live answer says the token is gone', async () => {
    writePublicSnapshot(ROUTE, PREVIEW);
    fetchMock.mockResolvedValue(
      response(404, { success: false, error: 'الرابط غير موجود أو أُلغي.' })
    );

    render(<SharedDeckLive token={TOKEN} />);

    await expect(screen.findByText(C.sharedNotFoundTitle)).resolves.toBeInTheDocument();
    expect(screen.queryByText('مجموعة مشتركة')).not.toBeInTheDocument();
    await waitFor(() => expect(readPublicSnapshot(ROUTE)).toBeNull());
  });

  it('does not keep an answer the server marked no-store', async () => {
    fetchMock.mockResolvedValue(response(200, { success: true, preview: PREVIEW }));

    render(<SharedDeckLive token={TOKEN} />);

    expect(await screen.findByText('مجموعة مشتركة')).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(readPublicSnapshot(ROUTE)).toBeNull();
  });
});
