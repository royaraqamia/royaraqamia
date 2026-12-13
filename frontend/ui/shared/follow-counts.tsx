'use client';

import Link from 'next/link';
import type { FollowCounts } from '@/shared/contracts/follows';
import { useFollowCounts } from '@/frontend/shared/follow-live';
import { useSession } from '@/frontend/state/session-provider';
import { followCountLabel } from './follow-copy';

interface FollowCountsBarProps {
  username: string;
  /** The numbers: the public half of the header, read by the server render. */
  counts: FollowCounts;
  /** Whose numbers these are, so the owner's device can open the lists. */
  memberId: string;
}

/**
 * The two numbers under a profile's handle: «3 متابعين · متابَع واحد».
 *
 * Public counts, private lists: a visitor sees the figures and nothing to press,
 * the owner's own numbers open the lists. Which of the two this is used to be
 * decided by the server render; the document is public now (ADR-0255's
 * 2026-12-13 amendment), so the answer comes from the session this device
 * already holds. Until it resolves the figures are plain text, never a link.
 *
 * After a press the number comes from the write's own answer
 * (`follow-live.ts`), so following someone updates the line without a refresh.
 * The document's copy can be a page-cache window old; that is the price of a
 * public half, and the standing read deliberately does not correct it (a read
 * started before a write can resolve after it).
 */
export function FollowCountsBar({ username, counts, memberId }: FollowCountsBarProps) {
  const live = useFollowCounts(username, counts);
  const { user } = useSession();
  const isOwner = user?.id === memberId;

  const stats: Array<{ key: 'follower' | 'following'; label: string; href: string }> = [
    {
      key: 'follower',
      label: followCountLabel(live.followers, 'follower'),
      href: `/u/${encodeURIComponent(username)}/followers`,
    },
    {
      key: 'following',
      label: followCountLabel(live.following, 'following'),
      href: `/u/${encodeURIComponent(username)}/following`,
    },
  ];

  return (
    <p
      data-visual="profile-follow-counts"
      className="mt-2 flex items-center justify-center gap-2 text-sm font-medium text-muted-foreground"
    >
      {stats.map((stat, index) => (
        <span key={stat.key} className="flex items-center gap-2">
          {index > 0 && (
            <span aria-hidden="true" className="text-muted-foreground/50">
              ·
            </span>
          )}
          {isOwner ? (
            <Link
              href={stat.href}
              className="rounded-full transition-safe duration-200 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              {stat.label}
            </Link>
          ) : (
            <span>{stat.label}</span>
          )}
        </span>
      ))}
    </p>
  );
}
