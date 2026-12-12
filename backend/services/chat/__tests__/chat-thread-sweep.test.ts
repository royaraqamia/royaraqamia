import { describe, expect, it, vi } from 'vitest';

import {
  CHAT_THREAD_SWEEP_PAGES_PER_RUN,
  CHAT_THREAD_SWEEP_PAGE_SIZE,
  ChatThreadSweepService,
  EMPTY_CHAT_THREAD_AGE_MS,
  composerDraftCutoff,
  emptyChatThreadCutoff,
} from '@/backend/services/chat/chat-thread-sweep';
import type { ChatThreadSweepRepository } from '@/backend/repositories/chat/chat-thread-sweep-repository';
import { COMPOSER_DRAFT_RETENTION_MS } from '@/shared/text/draft-retention';

const now = Date.parse('2026-12-08T03:45:00.000Z');

function fakeRepo(pages: number[], draftsDeleted = 0) {
  const remaining = [...pages];
  const sweepEmpty = vi.fn(async () => remaining.shift() ?? 0);
  const sweepExpiredDrafts = vi.fn(async () => draftsDeleted);
  return {
    repo: { sweepEmpty, sweepExpiredDrafts } as ChatThreadSweepRepository,
    sweepEmpty,
    sweepExpiredDrafts,
  };
}

describe('emptyChatThreadCutoff', () => {
  it('is exactly a day before the run', () => {
    expect(emptyChatThreadCutoff(now)).toBe(new Date(now - EMPTY_CHAT_THREAD_AGE_MS).toISOString());
  });
});

describe('composerDraftCutoff', () => {
  it('is exactly the draft retention window before the run', () => {
    expect(composerDraftCutoff(now)).toBe(
      new Date(now - COMPOSER_DRAFT_RETENTION_MS).toISOString()
    );
  });
});

describe('ChatThreadSweepService', () => {
  it('removes what the repository returns and reports one short page as complete', async () => {
    const { repo, sweepEmpty, sweepExpiredDrafts } = fakeRepo([3], 2);

    const result = await new ChatThreadSweepService(repo).run(now);

    expect(sweepExpiredDrafts).toHaveBeenCalledWith(
      composerDraftCutoff(now),
      CHAT_THREAD_SWEEP_PAGE_SIZE
    );
    expect(sweepEmpty).toHaveBeenCalledWith(
      emptyChatThreadCutoff(now),
      CHAT_THREAD_SWEEP_PAGE_SIZE
    );
    expect(result).toEqual({
      deleted: 3,
      draftsDeleted: 2,
      cutoff: emptyChatThreadCutoff(now),
      pages: 1,
      complete: true,
    });
  });

  it('keeps paging while a page comes back full', async () => {
    const { repo, sweepEmpty } = fakeRepo([CHAT_THREAD_SWEEP_PAGE_SIZE, 2]);

    const result = await new ChatThreadSweepService(repo).run(now);

    expect(sweepEmpty).toHaveBeenCalledTimes(2);
    expect(result.deleted).toBe(CHAT_THREAD_SWEEP_PAGE_SIZE + 2);
    expect(result.pages).toBe(2);
    expect(result.complete).toBe(true);
  });

  it('stops at the page budget and reports the remainder as incomplete', async () => {
    const { repo, sweepEmpty } = fakeRepo(
      Array.from({ length: CHAT_THREAD_SWEEP_PAGES_PER_RUN }, () => CHAT_THREAD_SWEEP_PAGE_SIZE)
    );

    const result = await new ChatThreadSweepService(repo).run(now);

    expect(sweepEmpty).toHaveBeenCalledTimes(CHAT_THREAD_SWEEP_PAGES_PER_RUN);
    expect(result.deleted).toBe(CHAT_THREAD_SWEEP_PAGE_SIZE * CHAT_THREAD_SWEEP_PAGES_PER_RUN);
    expect(result.complete).toBe(false);
  });

  it('treats an empty first page as a finished run', async () => {
    const { repo, sweepEmpty } = fakeRepo([]);

    const result = await new ChatThreadSweepService(repo).run(now);

    expect(sweepEmpty).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ deleted: 0, pages: 1, complete: true });
  });
});
