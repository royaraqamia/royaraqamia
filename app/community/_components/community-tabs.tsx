'use client';

import { TabChipsNav } from '@/frontend/ui/primitives/tab-chips';

/**
 * The community's two views, as addresses rather than client state.
 *
 * «الكل» is the one cached document every visitor reads; «متابَعاتك» is the
 * per-member feed at its own `noindex` route. Keeping them as links preserves
 * both renders, shareable URLs and the back button. The personal chip opts out
 * of prefetch: Next would otherwise resolve a session and read a dynamic feed
 * for every visitor who merely scrolls past it. The chip row is a client
 * primitive that takes functions, so this thin wrapper is a client component;
 * the pages pass only the active id across the boundary.
 */
const TABS = [
  { id: 'all', label: 'الكل' },
  { id: 'following', label: 'متابَعاتك' },
] as const;

export type CommunityTab = (typeof TABS)[number]['id'];

export function CommunityTabs({ active }: { active: CommunityTab }) {
  return (
    <div className="mb-8 mt-6 flex justify-center sm:mb-10 sm:mt-8 lg:mb-12 lg:mt-10">
      <TabChipsNav
        label="أقسام المجتمع"
        items={TABS}
        activeId={active}
        href={(id) => (id === 'all' ? '/community' : '/community/following')}
        prefetch={(id) => id === 'all'}
      />
    </div>
  );
}
