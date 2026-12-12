import type { ChatThreadSweepRepository } from '@/backend/repositories/chat/chat-thread-sweep-repository';
import { COMPOSER_DRAFT_RETENTION_MS } from '@/shared/text/draft-retention';

/**
 * A first send lives for seconds. A day-old empty assistant thread is a send
 * that failed and a tab that closed, never work still on its way.
 */
export const EMPTY_CHAT_THREAD_AGE_MS = 24 * 60 * 60 * 1000;

/** One page per call, below the SQL function's own 1,000 ceiling. */
export const CHAT_THREAD_SWEEP_PAGE_SIZE = 500;

/** Pages one run spends; a backlog is drained across days, not in one call. */
export const CHAT_THREAD_SWEEP_PAGES_PER_RUN = 10;

export interface ChatThreadSweepResult {
  deleted: number;
  /** Drafts whose thirty-day life ended this run. */
  draftsDeleted: number;
  cutoff: string;
  pages: number;
  /** False when a run stopped with a full page and more rows may remain. */
  complete: boolean;
}

/** The instant a row must predate to be swept, so the rule is testable alone. */
export function emptyChatThreadCutoff(nowMs: number): string {
  return new Date(nowMs - EMPTY_CHAT_THREAD_AGE_MS).toISOString();
}

/** The instant an untouched composer draft stops being a draft. */
export function composerDraftCutoff(nowMs: number): string {
  return new Date(nowMs - COMPOSER_DRAFT_RETENTION_MS).toISOString();
}

/**
 * The backstop for a draft that minted its conversation and never got a
 * message (ADR-0242's amendment). The row is already invisible to both list
 * reads and excluded from the cap; this stops the invisible set accumulating.
 */
export class ChatThreadSweepService {
  constructor(private readonly repo: ChatThreadSweepRepository) {}

  async run(nowMs: number = Date.now()): Promise<ChatThreadSweepResult> {
    // Expire the words first: a hidden draft thread is only empty once the
    // draft row that kept it is gone, so the same run can reclaim both.
    const draftsDeleted = await this.repo.sweepExpiredDrafts(
      composerDraftCutoff(nowMs),
      CHAT_THREAD_SWEEP_PAGE_SIZE
    );

    const cutoff = emptyChatThreadCutoff(nowMs);
    let deleted = 0;
    let pages = 0;
    let complete = false;

    for (let page = 0; page < CHAT_THREAD_SWEEP_PAGES_PER_RUN; page += 1) {
      const removed = await this.repo.sweepEmpty(cutoff, CHAT_THREAD_SWEEP_PAGE_SIZE);
      deleted += removed;
      pages += 1;
      if (removed < CHAT_THREAD_SWEEP_PAGE_SIZE) {
        complete = true;
        break;
      }
    }

    return { deleted, draftsDeleted, cutoff, pages, complete };
  }
}
