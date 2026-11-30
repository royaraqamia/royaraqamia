/**
 * The account's audit page is bounded like the memory page: a hand-edited
 * `?limit=` is clamped, never refused, and the query asks for one extra row so
 * the repository can tell a last page from a full one.
 */
export const AUDIT_PAGE_SIZE = 25;
export const AUDIT_PAGE_MAX = 100;

export interface AgentAuditCursor {
  createdAt: string;
  id: string;
}
