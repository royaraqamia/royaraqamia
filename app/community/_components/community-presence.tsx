'use client';

import { useEffect, useRef, useState } from 'react';
import { fetchMemberPresence } from '@/frontend/api/community-members';
import { useSession } from '@/frontend/state/session-provider';
import type { MemberPresence } from '@/shared/contracts/community';

/**
 * Requests already in flight, keyed by id set.
 *
 * The roster is drawn by one of two responsive copies, and the first frame can
 * mount the mobile strip before the media query hands over to the desktop
 * panel. Without this, both would ask the same question in the same frame. It is
 * not a cache: the entry is dropped the moment the request settles, so every
 * open and every visibility change reads again.
 */
const inFlight = new Map<string, Promise<MemberPresence>>();

function readPresence(ids: string[]): Promise<MemberPresence> {
  const key = [...ids].sort().join(',');
  const pending = inFlight.get(key);
  if (pending) return pending;

  const request = fetchMemberPresence(ids).finally(() => inFlight.delete(key));
  inFlight.set(key, request);
  return request;
}

/**
 * The roster's live half, read when the list opens and again when the tab
 * becomes visible (ADR 0262).
 *
 * The document is cached and shared, so it cannot carry a stamp; this is the
 * one small, session-gated read that can. It is deliberately not a timer: ADR
 * 0218 moved lists off wall-clock re-reads, and a member who leaves ages out of
 * the same window anyway because each dot is derived from its stamp by the
 * shared `isOnline` tick. A failed read keeps the last answer — its stamps
 * expire on their own — rather than blanking dots that were true a moment ago.
 */
export function useRosterPresence(members: Array<{ id: string }>): MemberPresence {
  const { user, isLoading } = useSession();
  const [online, setOnline] = useState<MemberPresence>({});
  const viewer = user?.id ?? null;
  const ids = members.map((member) => member.id);
  const key = ids.join(',');
  const latest = useRef(0);

  useEffect(() => {
    if (isLoading || !viewer || key === '') {
      setOnline({});
      return;
    }

    let cancelled = false;
    const read = () => {
      const request = ++latest.current;
      readPresence(key.split(','))
        .then((next) => {
          if (!cancelled && request === latest.current) setOnline(next);
        })
        .catch(() => {
          // Presence is cosmetic: the last answer stays until its stamps age out.
        });
    };

    read();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') read();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', read);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', read);
    };
  }, [isLoading, viewer, key]);

  return online;
}
