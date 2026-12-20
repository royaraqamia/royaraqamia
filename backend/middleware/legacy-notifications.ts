import { NextResponse, type NextRequest } from 'next/server';

/**
 * The old two-tab `/notifications?tab=` addresses (ADR-0244).
 *
 * They are resolved here rather than in `next.config.js` because Next forwards
 * a request's query string onto a redirect destination: an alerts rule whose
 * destination was `/notifications` matched itself forever, and the chats rule
 * landed on `/chats?tab=chats`. Building the destination URL here drops the
 * retired query in one temporary hop.
 */
const LEGACY_NOTIFICATION_TABS: Record<string, string> = {
  chats: '/chats',
  alerts: '/notifications',
};

/** The clean pathname a legacy `/notifications?tab=` address resolves to, or null. */
export function legacyNotificationsDestination(
  pathname: string,
  tab: string | null | undefined
): string | null {
  if (pathname !== '/notifications' || !tab) return null;
  if (!Object.prototype.hasOwnProperty.call(LEGACY_NOTIFICATION_TABS, tab)) return null;
  return LEGACY_NOTIFICATION_TABS[tab] ?? null;
}

/** A one-hop temporary redirect to the clean destination, without the retired query. */
export function withLegacyNotificationsRedirect(request: NextRequest): NextResponse | null {
  const { pathname, searchParams } = request.nextUrl;
  const destination = legacyNotificationsDestination(pathname, searchParams.get('tab'));
  if (!destination) return null;
  return NextResponse.redirect(new URL(destination, request.url));
}
