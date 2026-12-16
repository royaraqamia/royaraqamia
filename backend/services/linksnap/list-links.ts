import type {
  ShortLinkRepository,
  ShortLinkSyncPage,
} from '@/backend/repositories/linksnap/short-link-repository';
import type { SyncCursor } from '@/backend/shared/sync-page';
import { ShortLink } from '@/shared/contracts/linksnap';

export class ListLinksService {
  constructor(private shortLinkRepository: ShortLinkRepository) {}

  async execute(userId: string): Promise<ShortLink[]> {
    if (!userId) {
      throw new Error('User ID is required to retrieve links.');
    }
    return await this.shortLinkRepository.listByUserId(userId);
  }

  /** One bounded page of the sync snapshot (tombstones included) the client merges on open. */
  async executeIncludingDeleted(
    userId: string,
    cursor?: SyncCursor | null
  ): Promise<ShortLinkSyncPage> {
    if (!userId) {
      throw new Error('User ID is required to retrieve links.');
    }
    return cursor === undefined
      ? await this.shortLinkRepository.listByUserIdIncludingDeleted(userId)
      : await this.shortLinkRepository.listByUserIdIncludingDeleted(userId, cursor);
  }
}
