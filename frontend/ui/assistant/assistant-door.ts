/**
 * Where the floating assistant door is not drawn (ADR-0143).
 *
 * `/chats` already is the conversation — the panel over it would be a second
 * composer for the same thread — and `/auth` is a flow whose whole job is to
 * leave the page it started on, so a member-only door there opens onto a wall.
 */
const HIDDEN_PREFIXES = ['/auth', '/chats'] as const;

/** Whether the floating assistant door is drawn on this pathname. */
export function assistantDoorIsDrawn(pathname: string): boolean {
  return !HIDDEN_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}
