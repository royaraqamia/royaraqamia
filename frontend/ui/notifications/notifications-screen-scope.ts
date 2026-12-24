import type { ScreenScope } from '@/frontend/state/screen-scopes';

/**
 * What `/notifications` registers while the feed is on screen (ADR-0181).
 *
 * The feed is the member's own events and nothing on it is a form or a record
 * in hand, so the scope is the page itself: no fields, no excerpt and no
 * selected row are published. A turn that needs one of those events reads it
 * through its own tool (#1421).
 */
export function notificationsScreenScope(): ScreenScope {
  return { id: 'notifications.page', kind: 'screen' };
}
