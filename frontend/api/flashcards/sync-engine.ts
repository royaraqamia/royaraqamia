import { SyncEngine, type SyncEngineDeps } from '@/frontend/shared/local-store/sync-engine';

export type {
  OutboxStore,
  SyncStatus,
  SyncEngineDeps,
} from '@/frontend/shared/local-store/sync-engine';

export const FLASHCARDS_SYNC_LOCK = 'flashcards-sync';
export const FLASHCARDS_SYNC_CHANNEL = 'flashcards-sync';
export const FLASHCARDS_SYNCED_MESSAGE = 'flashcards:synced';

const OPTIONS = {
  lockName: FLASHCARDS_SYNC_LOCK,
  channelName: FLASHCARDS_SYNC_CHANNEL,
  logLabel: 'Flashcards',
  syncedMessage: FLASHCARDS_SYNCED_MESSAGE,
} as const;

/**
 * Flashcards' Outbox replayer: the shared engine bound to its lock and channel,
 * so the worker realm and the page take the same lock.
 */
export class FlashcardsSyncEngine extends SyncEngine {
  constructor(deps: SyncEngineDeps) {
    super(deps, OPTIONS);
  }
}
