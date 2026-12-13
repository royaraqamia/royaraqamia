import type { LocalIdentity } from '@/frontend/shared/local-store/identity';
import type { HomeServiceKey } from '@/shared/contracts/home-services-catalog';

/**
 * The Local Store the selected tab is about to open, opened while its chunk is
 * still arriving (#1639, ADR-0275).
 *
 * Ten launches with all three marks put 869 ms of the after-commit span in the
 * store's own open — two thirds of it, against 384 ms for the chunk and 58 ms
 * for the paint after it. The door knows which tab it will draw long before the
 * surface mounts, and the shared connection keeps what is opened here
 * (`local-store/connection`), so the surface's own open then finds it there.
 *
 * Only the selected tab is warmed. The strip's neighbours would put a database
 * open on a launch nobody asked for, which is the opposite of what the chunk
 * warm-up deliberately refuses to do (ADR-0251).
 *
 * The warm is a lease that is released immediately: the database stays open for
 * the life of the document, and the surface acquires its own lease on it.
 */
type Warm = (identity: LocalIdentity) => Promise<void>;

/** A store instance, kept structural: every product's `open` answers its own class. */
interface Closable {
  close(): unknown;
}

async function openAndRelease(store: Promise<Closable>): Promise<void> {
  (await store).close();
}

const WARMERS: Partial<Record<HomeServiceKey, Warm>> = {
  '/habitflow': async (identity) =>
    openAndRelease(
      import('@/frontend/api/habitflow/local-store').then(({ HabitLocalStore }) =>
        HabitLocalStore.open(identity)
      )
    ),
  '/spendtrack': async (identity) =>
    openAndRelease(
      import('@/frontend/api/spendtrack/local-store').then(({ SpendtrackLocalStore }) =>
        SpendtrackLocalStore.open(identity)
      )
    ),
  '/notes': async (identity) =>
    openAndRelease(
      import('@/frontend/api/notes/local-store').then(({ NotesLocalStore }) =>
        NotesLocalStore.open(identity)
      )
    ),
  '/cards': async (identity) =>
    openAndRelease(
      import('@/frontend/api/flashcards/local-store').then(({ FlashcardsLocalStore }) =>
        FlashcardsLocalStore.open(identity)
      )
    ),
  '/quran': async (identity) =>
    openAndRelease(
      import('@/frontend/api/quran/local-store').then(({ QuranLocalStore }) =>
        QuranLocalStore.open(identity)
      )
    ),
  '/linksnap': async (identity) =>
    openAndRelease(
      import('@/frontend/api/linksnap/local-store').then(({ LinksnapLocalStore }) =>
        LinksnapLocalStore.open(identity)
      )
    ),
};

export interface StoreWarmth {
  /** Warms `key`'s store for `identity`, once. */
  warm(key: HomeServiceKey, identity: LocalIdentity): void;
}

/** The seam: the door uses one instance, a test builds its own with stubs. */
export function createStoreWarmth(
  warmers: Partial<Record<HomeServiceKey, Warm>> = WARMERS
): StoreWarmth {
  // One warm per tab and identity: the door renders many times before the
  // surface opens.
  const warmed = new Set<string>();

  return {
    warm(key, identity) {
      const warm = warmers[key];
      if (!warm) return;

      const stamp = `${key}|${identity}`;
      if (warmed.has(stamp)) return;
      warmed.add(stamp);

      // A warm is never worth an error: the surface's own open still happens,
      // and it is the one that reports a failure the member can act on.
      void warm(identity).catch(() => undefined);
    },
  };
}

const door = createStoreWarmth();

/** Warm the selected tab's store, or do nothing when the tab has none. */
export function warmSelectedStore(key: HomeServiceKey, identity: LocalIdentity): void {
  door.warm(key, identity);
}
