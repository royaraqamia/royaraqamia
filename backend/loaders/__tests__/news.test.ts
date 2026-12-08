import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockResolveOptional = vi.fn();
const mockPreferencesGet = vi.fn();
const mockGetBoard = vi.fn();
const mockPersonalGet = vi.fn();
const mockSearchSuggestions = vi.fn();

vi.mock('@/backend/config/identity', () => ({
  identity: { resolveOptional: () => mockResolveOptional() },
}));

vi.mock('@/backend/config/supabase', () => ({
  getPublicSupabase: () => ({}),
}));

vi.mock('@/backend/config/news', () => ({
  createNewsServiceFor: () => ({
    getBoard: (...args: unknown[]) => mockGetBoard(...args),
    searchSuggestions: (...args: unknown[]) => mockSearchSuggestions(...args),
  }),
  createNewsPreferencesServiceFor: () => ({
    get: (...args: unknown[]) => mockPreferencesGet(...args),
  }),
  createNewsPersonalDigestServiceFor: () => ({
    get: (...args: unknown[]) => mockPersonalGet(...args),
  }),
}));

import { loadNewsBoard, loadNewsSearch, NewsBoardReadError } from '@/backend/loaders/news';
import type {
  NewsBoard,
  NewsDay,
  NewsPreferencesEffect,
  NewsSearchHit,
  NewsSourcePreferences,
  NewsStory,
} from '@/shared/contracts/news';

const READER_PREFERENCES: NewsSourcePreferences = {
  sourceIds: ['aljazeera-ar'],
};

const PREFERENCES_EFFECT: NewsPreferencesEffect = {
  selectedSources: 1,
  filtered: true,
  fellBack: false,
};

function day(date: string, id: string): NewsDay {
  return {
    digest: {
      id,
      date,
      title: 'ملخّص',
      lede: 'أهم ما حدث.',
      storyCount: 0,
      model: 'opencode-go/deepseek-v4.1-flash#high',
      publishedAt: `${date}T04:00:00.000Z`,
    },
    stories: [],
  };
}

function board(overrides: Partial<NewsBoard> = {}): NewsBoard {
  return {
    day: null,
    dates: [],
    search: null,
    hasAnyDigest: true,
    preferences: null,
    sharedDay: null,
    readerScoped: false,
    cards: null,
    ...overrides,
  };
}

function session() {
  return {
    user: { id: 'user-1', email: 'reader@example.com' },
    client: {},
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockResolveOptional.mockResolvedValue(session());
  mockPreferencesGet.mockResolvedValue(READER_PREFERENCES);
  mockPersonalGet.mockResolvedValue(null);
  mockSearchSuggestions.mockResolvedValue([]);
});

/** A story with only the fields the merge reads. */
function story(id: string, sourceUrl: string): NewsStory {
  return {
    id,
    position: 1,
    category: 'other',
    region: 'world',
    headline: `خبر ${id}`,
    summary: 'ملخص الخبر.',
    whyItMatters: null,
    sourceId: 'example',
    sourceName: 'مصدر',
    sourceUrl,
    sourcePublishedAt: null,
  };
}

/**
 * One list, not two views (ADR-0253): the personal digest's stories lead, the
 * shared digest's remainder follows, and the same article appears once.
 */
describe('loadNewsBoard merged list', () => {
  it('serves the shared day when the personal digest is from an earlier day', async () => {
    const shared = board({ day: day('2026-10-26', 'shared-26') });
    mockGetBoard.mockResolvedValue(shared);
    mockPersonalGet.mockResolvedValue(day('2026-10-25', 'personal-25'));

    const result = await loadNewsBoard({});

    expect(result.day).toEqual(shared.day);
    expect(result.sharedDay).toBeNull();
    expect(result.readerScoped).toBe(false);
  });

  it('puts the personal stories first and appends the shared remainder', async () => {
    const personalStories = [
      story('personal-a', 'https://example.com/a'),
      story('personal-b', 'https://example.com/b'),
    ];
    const sharedStories = [
      story('shared-b', 'https://example.com/b'),
      story('shared-c', 'https://example.com/c'),
    ];
    mockGetBoard.mockResolvedValue(
      board({ day: { ...day('2026-10-26', 'shared-26'), stories: sharedStories } })
    );
    mockPersonalGet.mockResolvedValue({
      ...day('2026-10-26', 'personal-26'),
      stories: personalStories,
    });

    const result = await loadNewsBoard({});

    expect(result.day?.stories.map((entry) => entry.id)).toEqual([
      'personal-a',
      'personal-b',
      'shared-c',
    ]);
    expect(result.day?.stories.map((entry) => entry.position)).toEqual([0, 1, 2]);
    expect(result.day?.digest.storyCount).toBe(3);
    expect(result.day?.digest.id).toBe('shared-26');
    expect(result.sharedDay?.stories.map((entry) => entry.id)).toEqual(['shared-b', 'shared-c']);
    expect(result.readerScoped).toBe(true);
  });

  it('treats the same URL with a different fragment as one story', async () => {
    mockGetBoard.mockResolvedValue(
      board({
        day: {
          ...day('2026-10-26', 'shared-26'),
          stories: [story('shared-a', 'https://example.com/a')],
        },
      })
    );
    mockPersonalGet.mockResolvedValue({
      ...day('2026-10-26', 'personal-26'),
      stories: [story('personal-a', 'https://example.com/a#section')],
    });

    const result = await loadNewsBoard({});

    expect(result.day?.stories.map((entry) => entry.id)).toEqual(['personal-a']);
  });

  it('keeps the personal digest for an explicit day', async () => {
    mockGetBoard.mockResolvedValue(board({ day: day('2026-10-20', 'shared-20') }));
    mockPersonalGet.mockResolvedValue({
      ...day('2026-10-20', 'personal-20'),
      stories: [story('personal-20', 'https://example.com/twenty')],
    });

    const result = await loadNewsBoard({ date: '2026-10-20' });

    expect(mockPersonalGet).toHaveBeenCalledWith('user-1', { date: '2026-10-20' });
    expect(result.day?.stories[0]?.id).toBe('personal-20');
  });

  it('falls back to the shared digest for an explicit day without a personal one', async () => {
    const shared = board({ day: day('2026-10-20', 'shared-20') });
    mockGetBoard.mockResolvedValue(shared);
    mockPersonalGet.mockResolvedValue(null);

    const result = await loadNewsBoard({ date: '2026-10-20' });

    expect(result.day).toEqual(shared.day);
    expect(result.readerScoped).toBe(false);
  });

  it('may show the latest personal digest when there is no shared digest', async () => {
    mockGetBoard.mockResolvedValue(board({ day: null }));
    mockPersonalGet.mockResolvedValue(day('2026-10-25', 'personal-25'));

    const result = await loadNewsBoard({});

    expect(result.day?.digest.id).toBe('personal-25');
    expect(result.hasAnyDigest).toBe(true);
    expect(result.sharedDay).toBeNull();
    expect(result.readerScoped).toBe(true);
  });

  it('ignores the retired `?view=public` parameter', async () => {
    mockGetBoard.mockResolvedValue(board({ day: day('2026-10-26', 'shared-26') }));
    mockPersonalGet.mockResolvedValue({
      ...day('2026-10-26', 'personal-26'),
      stories: [story('personal-26', 'https://example.com/twenty-six')],
    });

    const result = await loadNewsBoard({ view: 'public' });

    expect(result.day?.stories[0]?.id).toBe('personal-26');
  });

  it('does not merge a search, and does not read the personal digest', async () => {
    const search = {
      query: 'خبر',
      category: null,
      hits: [{ ...story('hit', 'https://example.com/hit'), digestDate: '2026-10-26' }],
      truncated: false,
    };
    mockGetBoard.mockResolvedValue(board({ day: null, search }));

    const result = await loadNewsBoard({ q: 'خبر' });

    expect(mockPersonalGet).not.toHaveBeenCalled();
    expect(result.day).toBeNull();
    expect(result.search).toEqual(search);
  });

  it('withholds the public half when the reader narrowed the shared digest', async () => {
    mockGetBoard.mockResolvedValue(
      board({ day: day('2026-10-26', 'shared-26'), preferences: PREFERENCES_EFFECT })
    );
    mockPersonalGet.mockResolvedValue({
      ...day('2026-10-26', 'personal-26'),
      stories: [story('personal-26', 'https://example.com/twenty-six')],
    });

    const result = await loadNewsBoard({});

    expect(result.day?.stories[0]?.id).toBe('personal-26');
    expect(result.preferences).toEqual(PREFERENCES_EFFECT);
    expect(result.sharedDay).toBeNull();
    expect(result.readerScoped).toBe(true);
  });
});

/**
 * A failed read must surface as a failure, not as the empty board (#620): the
 * client records an empty answer and would erase the last good offline copy.
 */
describe('loadNewsBoard failures', () => {
  it('throws a typed failure when the shared board cannot be read', async () => {
    mockGetBoard.mockRejectedValue(new Error('database down'));

    const result = loadNewsBoard({});

    await expect(result).rejects.toBeInstanceOf(NewsBoardReadError);
    await expect(result).rejects.toMatchObject({ statusCode: 503, scope: 'shared' });
  });

  it('throws a typed failure when the personal digest cannot be read', async () => {
    mockGetBoard.mockResolvedValue(board({ day: day('2026-10-26', 'shared-26') }));
    mockPersonalGet.mockRejectedValue(new Error('database down'));

    const result = loadNewsBoard({});

    await expect(result).rejects.toBeInstanceOf(NewsBoardReadError);
    await expect(result).rejects.toMatchObject({ statusCode: 503, scope: 'personal' });
  });

  it('serves the shared digest when only the preferences read fails', async () => {
    const shared = board({ day: day('2026-10-26', 'shared-26') });
    mockGetBoard.mockResolvedValue(shared);
    mockPreferencesGet.mockRejectedValue(new Error('database down'));

    await expect(loadNewsBoard({})).resolves.toEqual({
      ...shared,
      sharedDay: null,
      readerScoped: false,
    });
  });
});

function storyHit(index: number): NewsSearchHit {
  return {
    id: `story-${index}`,
    position: index,
    category: 'tech',
    region: 'world',
    headline: `خبر ${index}`,
    summary: 'ملخص الخبر.',
    whyItMatters: 'لماذا يهم.',
    sourceId: 'example',
    sourceName: 'Example',
    sourceUrl: `https://example.com/${index}`,
    sourcePublishedAt: null,
    digestDate: '2026-10-24',
  };
}

/**
 * The suggestion read answers anonymous callers, so it pays the same Card
 * allowance as the board (#704) and carries only what the combobox paints.
 */
describe('loadNewsSearch', () => {
  it('cuts the hits to the allowance it was given', async () => {
    mockSearchSuggestions.mockResolvedValue([1, 2, 3].map(storyHit));

    const result = await loadNewsSearch('خبر', 1);

    expect(result.hits).toHaveLength(1);
  });

  it('returns the fields the combobox paints and nothing else', async () => {
    mockSearchSuggestions.mockResolvedValue([storyHit(1)]);

    const [hit] = (await loadNewsSearch('خبر', 50)).hits;

    expect(hit).toEqual({
      id: 'story-1',
      headline: 'خبر 1',
      category: 'tech',
      sourceName: 'Example',
      digestDate: '2026-10-24',
    });
  });

  it('keeps every hit when the allowance is wider than the list', async () => {
    mockSearchSuggestions.mockResolvedValue([1, 2, 3].map(storyHit));

    expect((await loadNewsSearch('خبر', 50)).hits).toHaveLength(3);
  });
});
