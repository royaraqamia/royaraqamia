import type { NewsCategory } from '@/shared/contracts/news';

/**
 * A `/news` URL for a query.
 *
 * The page has one list (ADR-0253): a filter or a search rewrites the query and
 * leaves the digest the reader is looking at alone. The old `view` parameter is
 * ignored and no longer written, so an existing shared link lands on the same
 * unified list.
 */
export function newsHref(
  pathname: string,
  state: {
    q?: string;
    category?: NewsCategory | null;
    date?: string | null;
  }
): string {
  const params = new URLSearchParams();
  if (state.q) params.set('q', state.q);
  if (state.category) params.set('category', state.category);
  if (state.date) params.set('date', state.date);

  const search = params.toString();
  return search ? `${pathname}?${search}` : pathname;
}
