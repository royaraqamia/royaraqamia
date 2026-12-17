'use client';

import type { ReactNode } from 'react';
import { FileText } from 'lucide-react';

import { getOwnUnpublishedPosts } from '@/frontend/api/blogpress';
import { useCachedRead } from '@/frontend/state/cached-read';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';
import { identityUserId } from '@/frontend/shared/local-store/identity';
import { EmptyState } from '@/frontend/ui/primitives/empty-state';
import type { Post } from '@/shared/contracts/blogpress';
import { OwnUnpublishedPosts } from './own-unpublished-posts';

/**
 * The profile's post list, and the owner's unpublished rows above it.
 *
 * The published cards are the server's - they are public, so they are part of
 * the document (passed here as children). The draft and scheduled rows are the
 * one part of this list that is about the reader, and the document stopped
 * being rendered for one reader (ADR-0255's 2026-12-13 amendment): a cached
 * profile that carries them is a cached profile the next account on this
 * browser could be shown.
 *
 * So they are read here, from the device that owns them. The read is
 * `sensitive` - a draft is unpublished work, so it stays in this account's
 * IndexedDB partition and out of the shared synchronous snapshot - and it
 * paints the last copy until the server answers, which is ADR-0268's shape for
 * everything that is not a control.
 *
 * The empty state is the published list's sentence. The owner has one more
 * reason it can be wrong: a profile with no published posts can still have
 * drafts above it. While this device has not answered whether it owns any, an
 * owner sees nothing there rather than "لا منشورات" over their own drafts.
 */
export function ProfilePostsSection({
  memberId,
  emptyTitle,
  emptyDescription,
  hasPublished,
  children,
}: {
  memberId: string;
  /** The empty state's sentence, from the surface's copy source. */
  emptyTitle: string;
  /** The same sentence with the member's name substituted. */
  emptyDescription: string;
  /** Whether the server rendered any published card; the empty state is its absence. */
  hasPublished: boolean;
  /** The published cards, rendered by the server. */
  children: ReactNode;
}) {
  const { identity, sessionUserId, hasSession, isUnconfirmed } = useLocalIdentity();
  const viewerId = sessionUserId ?? (isUnconfirmed ? identityUserId(identity) : null);
  const isOwner = viewerId !== null && viewerId === memberId;
  const canReadDrafts = hasSession || isUnconfirmed;

  const ownerCanRead = isOwner && canReadDrafts;
  const drafts = useCachedRead<Post[]>({
    identity,
    key: 'own-unpublished-posts',
    read: getOwnUnpublishedPosts,
    enabled: ownerCanRead,
    sensitive: true,
    revalidateOn: ['mount', 'focus'],
  });

  // The read is always the signed-in caller's own rows. It stays in the
  // identity's cache while they visit other members, so the screen gates the
  // painted copy on ownership too: a disabled read still returns its cached
  // entry, and reusing that entry on another member's profile showed the
  // visitor's drafts and scheduled posts above that member's published cards.
  const unpublished = ownerCanRead ? (drafts.data ?? []) : [];
  // The owner's read has not answered yet, so "no drafts" is not known to be true.
  const draftsKnown = !ownerCanRead || !drafts.isLoading;
  const showEmpty = !hasPublished && unpublished.length === 0 && draftsKnown;

  if (unpublished.length === 0 && !hasPublished) {
    return showEmpty ? (
      <EmptyState
        icon={FileText}
        variant="card"
        title={emptyTitle}
        description={emptyDescription}
      />
    ) : null;
  }

  return (
    <div className="flex flex-col gap-6">
      {unpublished.length > 0 && <OwnUnpublishedPosts posts={unpublished} />}
      {hasPublished ? children : null}
    </div>
  );
}
