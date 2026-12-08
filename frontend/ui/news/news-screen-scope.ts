import type { ScreenScope } from '@/frontend/state/screen-scopes';

/**
 * What `/news` registers while the digest is on screen (ADR-0181, #1420).
 *
 * The route draws one list now (ADR-0253), so there is no digest selection the
 * route cannot name: the search and category chips stay in the URL, where the
 * route provider already reads them, and the page publishes no `tab`.
 */
export function newsScreenScope(): ScreenScope {
  return { id: 'news.page', kind: 'screen' };
}
