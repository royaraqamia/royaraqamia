import { describe, expect, it } from 'vitest';

import { pullBody, unboundedReason } from '../check-sync-page-size.mjs';

const bounded = `
const page = SYNC_PAGE_SIZE;
async getSyncSnapshot(userId: string, cursor?: SyncCursor | null) {
  let deckQuery = supabase.from('flashcard_decks').select('*').eq('user_id', userId);
  let cardQuery = supabase.from('flashcards').select('*').eq('user_id', userId);
  const [decks, cards] = await Promise.all([
    deckQuery.order('server_updated_at').order('id').limit(page + 1),
    cardQuery.order('server_updated_at').order('id').limit(page + 1),
  ]);
  return { decks, cards, hasMore: false, cursor: null };
}
`;

describe('check-sync-page-size', () => {
  it('passes a pull that bounds and orders every read with the shared page size', () => {
    expect(unboundedReason(bounded)).toBeNull();
  });

  it('fails a pull whose read has no limit — the whole set is the response', () => {
    const source = bounded.replaceAll('.limit(page + 1)', '');
    expect(unboundedReason(source)).toMatch(/no `\.limit\(`/);
  });

  it('fails a pull that cannot be resumed because a read has no order', () => {
    const source = bounded.replaceAll(".order('server_updated_at').order('id')", '');
    expect(unboundedReason(source)).toMatch(/no `\.order\(`/);
  });

  it('fails a pull that grows its own page size instead of the shared one', () => {
    const source = bounded.replaceAll('SYNC_PAGE_SIZE', '500');
    expect(unboundedReason(source)).toMatch(/SYNC_PAGE_SIZE/);
  });

  it('reports a file whose pull method it cannot find', () => {
    expect(pullBody('export function readEverything() {}')).toBeNull();
    expect(unboundedReason('export function readEverything() {}')).toMatch(/pull method/);
  });
});
