import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import type { NewsBoard as NewsBoardData } from '@/shared/contracts/news';
import {
  clearAllSnapshots,
  listSnapshotKeys,
  readPublicSnapshot,
  writePublicSnapshot,
} from '@/frontend/shared/local-store/snapshot';
import { toNewsDigestSnapshot, type NewsDigestSnapshot } from '@/frontend/ui/news/news-snapshot';

const { push, replace, navigation } = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  /** The address bar the mocked router reads; a test moves it and re-renders. */
  navigation: { search: '' },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace }),
  usePathname: () => '/news',
  useSearchParams: () => new URLSearchParams(navigation.search),
}));

vi.mock('@/frontend/api/news', () => ({
  subscribeToNewsDigestChanges: () => () => {},
}));

import { NewsBoard } from '@/frontend/ui/news/NewsBoard';

const BOARD: NewsBoardData = {
  day: {
    digest: {
      id: 'd-1',
      date: '2026-10-26',
      title: 'digest',
      lede: 'lede',
      storyCount: 1,
      model: 'model',
      publishedAt: '2026-10-26T06:00:00.000Z',
    },
    stories: [
      {
        id: 's-1',
        position: 1,
        category: 'tech',
        region: 'world',
        headline: 'خبر اليوم',
        summary: 'ملخّص الخبر',
        whyItMatters: null,
        sourceId: 'example',
        sourceName: 'Example',
        sourceUrl: 'https://example.com/story',
        sourcePublishedAt: null,
      },
    ],
  },
  dates: ['2026-10-26'],
  search: null,
  hasAnyDigest: true,
  preferences: null,
  sharedDay: null,
  readerScoped: false,
  cards: null,
};

function response(cacheControl: string, body: unknown = { board: BOARD }) {
  return {
    ok: true,
    status: 200,
    headers: {
      get: (name: string) => (name.toLowerCase() === 'cache-control' ? cacheControl : null),
    },
    json: async () => body,
  } as unknown as Response;
}

function failedResponse(status: number, body: unknown) {
  return {
    ok: false,
    status,
    headers: {
      get: (name: string) => (name.toLowerCase() === 'cache-control' ? 'no-store' : null),
    },
    json: async () => body,
  } as unknown as Response;
}

/** A digest this device saw before the failed read, written by the store itself. */
function storeDigest(): NewsDigestSnapshot {
  const stored = toNewsDigestSnapshot(BOARD, '2026-10-25T07:00:00.000Z');
  writePublicSnapshot('/news', stored);
  return stored;
}

const fetchMock = vi.fn();

beforeEach(() => {
  window.localStorage.clear();
  clearAllSnapshots();
  fetchMock.mockReset();
  navigation.search = '';
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/**
 * The redaction rule, at the seam where it can actually be enforced (#555).
 *
 * `no-store` is the server saying "this answer is for this request only", and a
 * snapshot is a copy of exactly that answer. The surface records what
 * `requestWithMeta` says may be kept, and from a merged answer it records only
 * the public `sharedDay` (ADR-0253); any other `no-store` read writes nothing.
 */
describe('NewsBoard snapshots', () => {
  it('records a public answer after it paints', async () => {
    fetchMock.mockResolvedValue(response('public, max-age=0, must-revalidate'));

    render(<NewsBoard />);

    await expect(screen.findByText('خبر اليوم')).resolves.toBeTruthy();
    await waitFor(() => expect(listSnapshotKeys()).toContain('royaraqamia:snapshot:public:/news'));
  });

  it('writes nothing for a response marked no-store', async () => {
    fetchMock.mockResolvedValue(response('no-store'));

    render(<NewsBoard />);

    await expect(screen.findByText('خبر اليوم')).resolves.toBeTruthy();
    // Give the recorder effect a turn: the assertion is that it does nothing.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(listSnapshotKeys()).toEqual([]);
  });

  it('states how many cards the plan hid', async () => {
    fetchMock.mockResolvedValue(
      response('no-store', {
        board: {
          ...BOARD,
          cards: { cap: 1, total: 3, shown: 1, visitor: true },
        },
      })
    );

    render(<NewsBoard />);

    await expect(screen.findByText(/تعرض لك الصفحة 1 من 3 بطاقة/)).resolves.toBeTruthy();
    // The visitor is asked where they are; the sign-in page is one press away in
    // the prompt, not a link that leaves the digest (#1500).
    expect(screen.getByRole('button', { name: 'تسجيل الدُّخول' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'تسجيل الدُّخول' })).not.toBeInTheDocument();
  });

  it('paints the last-seen digest when the read cannot answer', async () => {
    window.localStorage.setItem(
      'royaraqamia:snapshot:public:/news',
      JSON.stringify({
        v: 1,
        route: '/news',
        data: {
          capturedAt: '2026-10-25T07:00:00.000Z',
          day: {
            digest: {
              id: 'd-0',
              date: '2026-10-25',
              title: 'digest',
              lede: 'lede',
              storyCount: 1,
              model: 'model',
              publishedAt: '2026-10-25T06:00:00.000Z',
            },
            stories: [
              {
                id: 's-0',
                position: 1,
                category: 'tech',
                region: 'world',
                headline: 'خبر الأمس',
                summary: 'ملخّص الخبر',
                whyItMatters: null,
                sourceId: 'example',
                sourceName: 'Example',
                sourceUrl: 'https://example.com/story',
                sourcePublishedAt: null,
              },
            ],
          },
          dates: ['2026-10-25'],
          search: null,
          hasAnyDigest: true,
          categories: ['tech'],
        },
      })
    );
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

    render(<NewsBoard />);

    // The rows are there before the failed read settles, and stay after it —
    // with no offline banner over them.
    expect(screen.getByText('خبر الأمس')).toBeTruthy();
    expect(screen.queryByText('يتطلَّب الاتصال بالإنترنت')).toBeNull();
    expect(screen.queryByText(/نسخة محفوظة/)).toBeNull();
    await waitFor(() => expect(screen.getByText('خبر الأمس')).toBeTruthy());
  });

  it('keeps the filters usable on a saved digest', async () => {
    window.localStorage.setItem(
      'royaraqamia:snapshot:public:/news',
      JSON.stringify({
        v: 1,
        route: '/news',
        data: {
          capturedAt: '2026-10-25T07:00:00.000Z',
          day: {
            digest: {
              id: 'd-0',
              date: '2026-10-25',
              title: 'digest',
              lede: 'lede',
              storyCount: 1,
              model: 'model',
              publishedAt: '2026-10-25T06:00:00.000Z',
            },
            stories: [
              {
                id: 's-0',
                position: 1,
                category: 'tech',
                region: 'world',
                headline: 'خبر الأمس',
                summary: 'ملخّص الخبر',
                whyItMatters: null,
                sourceId: 'example',
                sourceName: 'Example',
                sourceUrl: 'https://example.com/story',
                sourcePublishedAt: null,
              },
            ],
          },
          dates: ['2026-10-25'],
          search: null,
          hasAnyDigest: true,
          categories: ['tech'],
        },
      })
    );
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

    render(<NewsBoard />);

    const search = screen.getByRole('combobox') as HTMLInputElement;
    expect(search.disabled).toBe(false);
    const chips = screen.getAllByRole('button');
    expect(chips.some((chip) => (chip as HTMLButtonElement).disabled)).toBe(false);
  });

  it('filters and searches the cached digest locally when the network cannot answer', async () => {
    window.localStorage.setItem(
      'royaraqamia:snapshot:public:/news',
      JSON.stringify({
        v: 1,
        route: '/news',
        data: {
          capturedAt: '2026-10-25T07:00:00.000Z',
          day: {
            digest: {
              id: 'd-0',
              date: '2026-10-25',
              title: 'digest',
              lede: 'lede',
              storyCount: 2,
              model: 'model',
              publishedAt: '2026-10-25T06:00:00.000Z',
            },
            stories: [
              {
                id: 's-tech',
                position: 1,
                category: 'tech',
                region: 'world',
                headline: 'خبر تقني',
                summary: 'ملخّص الخبر',
                whyItMatters: null,
                sourceId: 'example',
                sourceName: 'Example',
                sourceUrl: 'https://example.com/tech',
                sourcePublishedAt: null,
              },
              {
                id: 's-politics',
                position: 2,
                category: 'politics',
                region: 'arab',
                headline: 'خبر سياسي',
                summary: 'ملخّص آخر',
                whyItMatters: null,
                sourceId: 'example',
                sourceName: 'Example',
                sourceUrl: 'https://example.com/politics',
                sourcePublishedAt: null,
              },
            ],
          },
          dates: ['2026-10-25'],
          search: null,
          hasAnyDigest: true,
          categories: ['tech', 'politics'],
        },
      })
    );
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

    navigation.search = `q=${encodeURIComponent('سياسي')}`;
    const { rerender } = render(<NewsBoard />);

    await expect(screen.findByText('خبر سياسي')).resolves.toBeTruthy();
    expect(screen.queryByText('خبر تقني')).toBeNull();
    expect(screen.queryByText('يتطلَّب الاتصال بالإنترنت')).toBeNull();

    navigation.search = 'category=tech';
    rerender(<NewsBoard />);
    await expect(screen.findByText('خبر تقني')).resolves.toBeTruthy();
    expect(screen.queryByText('خبر سياسي')).toBeNull();
  });

  it('leaves the stored digest in place when the server cannot read the board', async () => {
    const stored = storeDigest();
    fetchMock.mockResolvedValue(
      failedResponse(503, {
        success: false,
        error: 'تعذّر تحميل ملخّص الأخبار. جرّب المحاولة مرة أخرى.',
      })
    );

    render(<NewsBoard />);

    expect(screen.getByText('خبر اليوم')).toBeTruthy();
    // A cached board stays the screen; no stale banner or retry block is drawn.
    expect(screen.queryByRole('button', { name: 'إعادة المحاولة' })).toBeNull();
    await waitFor(() => expect(readPublicSnapshot<NewsDigestSnapshot>('/news')).toEqual(stored));
  });

  it('does not record a 200 that carries neither a digest nor a search', async () => {
    fetchMock.mockResolvedValue(
      response('public, max-age=0, must-revalidate', {
        board: { ...BOARD, day: null, search: null, dates: [], hasAnyDigest: false },
      })
    );

    render(<NewsBoard />);

    await expect(screen.findByText('لا يوجد مُلخَّص لهذا اليوم')).resolves.toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(listSnapshotKeys()).toEqual([]);
  });

  it('does not clear an existing digest when a 200 carries neither a digest nor a search', async () => {
    const stored = storeDigest();
    fetchMock.mockResolvedValue(
      response('public, max-age=0, must-revalidate', {
        board: { ...BOARD, day: null, search: null, dates: [], hasAnyDigest: true },
      })
    );

    render(<NewsBoard />);

    await expect(screen.findByText('لا يوجد مُلخَّص لهذا اليوم')).resolves.toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(readPublicSnapshot<NewsDigestSnapshot>('/news')).toEqual(stored);
  });
});

/**
 * One list, no switch (ADR-0253). A merged answer draws the reader's stories and
 * the shared remainder together, and only the public half may be recorded.
 */
describe('NewsBoard merged list', () => {
  const PUBLIC_DAY = BOARD.day!;
  const PUBLIC_STORY = PUBLIC_DAY.stories[0]!;
  const MERGED_DAY: NewsBoardData['day'] = {
    digest: { ...PUBLIC_DAY.digest, storyCount: 2 },
    stories: [
      {
        ...PUBLIC_STORY,
        id: 'personal-1',
        headline: 'خبر خاص',
        sourceUrl: 'https://example.com/private',
      },
      PUBLIC_STORY,
    ],
  };

  it('draws the personal stories and the shared remainder without a toggle', async () => {
    fetchMock.mockResolvedValue(
      response('no-store', {
        board: {
          ...BOARD,
          day: MERGED_DAY,
          sharedDay: PUBLIC_DAY,
          readerScoped: true,
        },
      })
    );

    render(<NewsBoard />);

    await expect(screen.findByText('خبر خاص')).resolves.toBeTruthy();
    await expect(screen.findByText('خبر اليوم')).resolves.toBeTruthy();
    expect(screen.queryByText('مُلخَّصك الخاص')).toBeNull();
    expect(screen.queryByRole('link', { name: 'عرض المُلخَّص العام' })).toBeNull();
  });

  it('records only the public half of a merged answer', async () => {
    fetchMock.mockResolvedValue(
      response('no-store', {
        board: {
          ...BOARD,
          day: MERGED_DAY,
          sharedDay: PUBLIC_DAY,
          readerScoped: true,
        },
      })
    );

    render(<NewsBoard />);

    await waitFor(() => {
      expect(readPublicSnapshot<NewsDigestSnapshot>('/news')?.day).toEqual(PUBLIC_DAY);
    });
    expect(readPublicSnapshot<NewsDigestSnapshot>('/news')?.day?.stories).toHaveLength(1);
  });

  it('records a public board only when the answer is not reader-scoped', async () => {
    fetchMock.mockResolvedValue(
      response('public, max-age=0, must-revalidate', {
        board: { ...BOARD, readerScoped: false },
      })
    );

    render(<NewsBoard />);

    await waitFor(() => {
      expect(readPublicSnapshot<NewsDigestSnapshot>('/news')?.day).toEqual(PUBLIC_DAY);
    });
  });

  it('keeps a reader-scoped answer out of the snapshot when it has no public half', async () => {
    fetchMock.mockResolvedValue(
      response('no-store', {
        board: { ...BOARD, readerScoped: true },
      })
    );

    render(<NewsBoard />);

    await expect(screen.findByText('خبر اليوم')).resolves.toBeTruthy();
    expect(readPublicSnapshot<NewsDigestSnapshot>('/news')).toBeNull();
  });
});

/**
 * A board belongs to the URL that asked for it (#640).
 *
 * The read effect depended on the URL but the board it produced did not, so a
 * filter change kept painting the previous URL's rows while the next read was
 * in flight — and, because a failed read left the board in place, after it too,
 * unlabelled by `stale`. A reader moving from one day to another could see
 * yesterday's digest under today's date, with today's filters above it.
 */
describe('NewsBoard and the URL a read answers', () => {
  it("never paints a previous URL's digest after the filters change", async () => {
    fetchMock.mockResolvedValueOnce(
      response('public, max-age=0, must-revalidate', {
        board: { ...BOARD, readerScoped: false },
      })
    );

    let failSecondRead: (error: unknown) => void = () => {};
    fetchMock.mockReturnValueOnce(
      new Promise<Response>((_resolve, reject) => {
        failSecondRead = reject;
      })
    );

    const { rerender } = render(<NewsBoard />);

    await expect(screen.findByText('خبر اليوم')).resolves.toBeTruthy();

    // The reader picks another day: same component, new URL, no answer yet.
    navigation.search = 'date=2026-10-27';
    rerender(<NewsBoard />);

    // A's stories are not painted under B's filters while B loads…
    expect(screen.queryByText('خبر اليوم')).toBeNull();

    await act(async () => {
      failSecondRead(new TypeError('Failed to fetch'));
    });

    // …nor after B fails. The failure is named, and what sits under it is B's
    // (here: nothing, so the loading frame) rather than A's digest.
    await expect(screen.findAllByText(/تعذّر تحميل/)).resolves.not.toHaveLength(0);
    expect(screen.getAllByRole('button', { name: 'إعادة المحاولة' }).length).toBeGreaterThan(0);
    expect(screen.queryByText('خبر اليوم')).toBeNull();
  });
});
