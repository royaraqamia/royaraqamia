import { ShortLink } from '@/shared/contracts/linksnap';
import type { SyncCursor } from '@/backend/shared/sync-page';

/** One bounded page of the tombstone-inclusive sync snapshot (#2573). */
export interface ShortLinkSyncPage {
  links: ShortLink[];
  cursor: string | null;
  hasMore: boolean;
  /** The incoming cursor was absent or predates tombstone retention: re-snapshot. */
  resetRequired: boolean;
}

/** Offline write metadata carried by an Outbox replay (ADR-0029, ticket #167). */
export interface ShortLinkWriteMeta {
  updatedAt?: string;
  /** `null` resurrects a tombstoned row; a string tombstones it. */
  deletedAt?: string | null;
}

/**
 * Who created an anonymous link: the visitor cookie and the salted address. A
 * signed-in create is owned by `user_id` and carries neither.
 */
export interface AnonymousLinkOwner {
  visitorKey: string | null;
  ipHash: string | null;
}

export interface ShortLinkRepository {
  findByCode(code: string): Promise<ShortLink | null>;
  /** Finds a user's link by its client-minted id (idempotent replay target). */
  findByClientId(userId: string, clientId: string): Promise<ShortLink | null>;
  create(link: ShortLink, owner?: AnonymousLinkOwner): Promise<ShortLink>;
  listByUserId(userId: string): Promise<ShortLink[]>;
  /**
   * Sync read: one bounded page including tombstoned links so a delete made on
   * another device propagates (ADR-0029). Display reads keep using `listByUserId`.
   */
  listByUserIdIncludingDeleted(
    userId: string,
    cursor?: SyncCursor | null
  ): Promise<ShortLinkSyncPage>;
  update(
    code: string,
    updates: Partial<
      Pick<ShortLink, 'code' | 'originalUrl' | 'isBlocked' | 'expiresAt' | 'passwordHash'>
    >,
    meta?: ShortLinkWriteMeta
  ): Promise<ShortLink>;
  delete(code: string, userId: string, meta?: ShortLinkWriteMeta): Promise<boolean>;
  /**
   * Tombstones the matching rows and resolves with how many it actually
   * matched, not how many codes were sent.
   */
  deleteMany(codes: string[], userId: string): Promise<number>;
  setExpiryMany(codes: string[], expiresAt: Date | null, userId: string): Promise<number>;
  exists(code: string): Promise<boolean>;
}
