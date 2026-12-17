/** The marketplace contract's values, apart from its schemas. */

/** The three levels a connection can hold, in order of widening. */
export const MCP_PERMISSION_LEVELS = ['ask', 'reads', 'all'] as const;

/**
 * The three tabs of the apps surface, carried in `?tab=` on the page so a tab
 * is a shareable state and the back button still works.
 *
 * `internal` is the apps we ship (the picker's own rows), `external` is what
 * نور reaches through the marketplace, and `inbound` is what reaches the
 * member through our MCP server. `external` is the page's default, which is
 * what `/mcp/apps` has always meant; `apps` stays accepted as its old spelling.
 */
export const APPS_TABS = ['internal', 'external', 'inbound'] as const;

export type AppsTab = (typeof APPS_TABS)[number];

export function appsTab(value: string | null | undefined): AppsTab {
  if (value === 'internal' || value === 'inbound') return value;
  return 'external';
}
