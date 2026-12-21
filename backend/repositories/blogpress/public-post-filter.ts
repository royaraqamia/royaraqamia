/**
 * The TypeScript mirror of `private.post_is_public` (#2710).
 *
 * A post is public only when it is `published`, community-visible, not
 * tombstoned, and its `published_at` is not null and not in the future. A
 * scheduled post is not public before `publish_due_scheduled_posts` promotes
 * it, and a published row with a null date is not public either; the database
 * backfills that state and refuses it with a trigger.
 *
 * Every public read path applies this one filter so the repository and the SQL
 * doors cannot drift apart again.
 */
export interface PublicPostFilterable<Self> {
  eq(column: string, value: unknown): Self;
  is(column: string, value: null): Self;
  lte(column: string, value: string): Self;
}

export function applyPublicPostFilter<T extends PublicPostFilterable<T>>(query: T): T {
  return query
    .eq('status', 'published')
    .eq('community_visible', true)
    .is('deleted_at', null)
    .lte('published_at', new Date().toISOString());
}
