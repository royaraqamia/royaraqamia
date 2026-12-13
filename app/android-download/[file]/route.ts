import type { NextRequest } from 'next/server';

import { apkDownload } from '@/backend/services/android/apk-download';

/**
 * `/android-download/<file>`: the origin's half of the APK download.
 *
 * A device never sees this path — `next.config.js` rewrites
 * `/android/<file>.apk` to it, which keeps the URL the manifest names
 * (ADR-0047) while letting the answer carry this app's headers instead of the
 * storage bucket's `Set-Cookie`. The route is reachable directly; it serves the
 * same public bytes either way.
 *
 * The work is in the service: this is a thin controller, and the cache policy
 * lives beside the whitelist of headers the bucket is allowed to contribute.
 */
export const runtime = 'nodejs';

type Context = { params: Promise<{ file: string }> };

export async function GET(request: NextRequest, { params }: Context) {
  const { file } = await params;
  return apkDownload({
    file,
    range: request.headers.get('range'),
    base: process.env.NEXT_PUBLIC_SUPABASE_URL,
  });
}

export async function HEAD(request: NextRequest, { params }: Context) {
  const { file } = await params;
  return apkDownload({
    file,
    range: request.headers.get('range'),
    base: process.env.NEXT_PUBLIC_SUPABASE_URL,
    head: true,
  });
}
