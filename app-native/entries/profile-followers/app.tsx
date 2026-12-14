'use client';

import { useSearchParams } from 'next/navigation';

import { AppProviders } from '../../app-providers';
import { ProfileFrame } from '@/app/u/_components/profile-frame';
import { FollowListScreen } from '../../screens/follow-list';

function decodeHandle(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** The page's own clamp: a page is a positive integer, never unbounded input. */
function parsePage(value: string | null): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) return 1;
  return Math.min(parsed, 1000);
}

/** `/u/[username]/followers`: the site's list, from the private device read (#2506). */
export function ProfileFollowersDocument({ handle }: { handle: string }) {
  return (
    <AppProviders>
      <ProfileFollowersScreen handle={decodeHandle(handle)} />
    </AppProviders>
  );
}

function ProfileFollowersScreen({ handle }: { handle: string }) {
  const search = useSearchParams();
  const page = parsePage(search.get('page'));

  return (
    <ProfileFrame>
      <FollowListScreen kind="followers" handle={handle} page={page} />
    </ProfileFrame>
  );
}
