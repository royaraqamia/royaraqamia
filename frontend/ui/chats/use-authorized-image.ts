'use client';

import { useEffect, useState } from 'react';

import { fetchAuthorized } from '@/frontend/transport/http';
import { isBundledOrigin } from '@/shared/contracts/app-native';

export interface AuthorizedImageSource {
  /** The URL to draw, or null while the bundled fetch is still in flight. */
  readonly src: string | null;
  readonly failed: boolean;
}

/**
 * Draw an authenticated same-origin image in a document on the bundled origin.
 *
 * The site's `<img src="/api/...">` carries the session cookie itself. A
 * bundled document lives on `https://localhost`, where the same relative src
 * would ask the APK for the route, and a plain `<img>` cannot carry the shell's
 * Bearer token to the live origin. So the bundled client fetches the image
 * through `fetchAuthorized` and draws a short-lived object URL; the site keeps
 * the direct request it has always made.
 */
export function useAuthorizedImageSource(path: string): AuthorizedImageSource {
  const bundled = typeof location !== 'undefined' && isBundledOrigin(location.origin);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!bundled || !path) {
      setBlobUrl(null);
      setFailed(false);
      return;
    }

    let live = true;
    let objectUrl: string | null = null;
    setBlobUrl(null);
    setFailed(false);

    void fetchAuthorized(path, { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error(`image responded ${response.status}`);
        const blob = await response.blob();
        if (!live) return;
        objectUrl = URL.createObjectURL(blob);
        setBlobUrl(objectUrl);
      })
      .catch(() => {
        if (live) setFailed(true);
      });

    return () => {
      live = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [bundled, path]);

  return { src: bundled ? blobUrl : path, failed };
}
