'use client';

import { useEffect, useState } from 'react';

/** The browser's current answer. Server rendering assumes reachable, matching hydration. */
export function isOnlineNow(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

/**
 * Subscribes to the browser's online/offline signal. Surfaces that paint a
 * cached page read-only while offline use this instead of guessing from a
 * failed request, so the quiet offline face appears before a network timeout.
 */
export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState(isOnlineNow);

  useEffect(() => {
    const update = () => setOnline(isOnlineNow());
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  return online;
}
