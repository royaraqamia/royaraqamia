import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

import { pullBody, syncRoutes, unboundedReason } from '../check-sync-page-size.mjs';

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

const linksnap = `
const page = SYNC_PAGE_SIZE;
async listByUserIdIncludingDeleted(userId: string, cursor?: SyncCursor | null) {
  const { data, error } = await supabase
    .from('short_links')
    .select('*')
    .eq('user_id', userId)
    .order('server_updated_at')
    .order('code')
    .limit(page + 1);
  return { links: data, hasMore: false, cursor: null };
}
`;

const tempDirs = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

function routeFile(root, relativePath) {
  const file = join(root, relativePath);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, 'export async function GET() {}\n');
  return file;
}

describe('check-sync-page-size', () => {
  it('passes a pull that bounds and orders every read with the shared page size', () => {
    expect(unboundedReason(bounded)).toBeNull();
  });

  it('recognizes the LinkSnap pull method and its bounded keyset read', () => {
    expect(unboundedReason(linksnap)).toBeNull();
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

  it('discovers a nested sync route such as LinkSnap /linksnap/api/links/sync (#2573)', () => {
    const root = mkdtempSync(join(tmpdir(), 'sync-routes-'));
    tempDirs.push(root);
    const nested = routeFile(root, 'app/linksnap/api/links/sync/route.ts');
    const direct = routeFile(root, 'app/cards/api/sync/route.ts');
    routeFile(root, 'app/linksnap/api/links/route.ts');
    routeFile(root, 'app/linksnap/sync/route.ts');

    expect(syncRoutes(root)).toEqual([direct, nested].sort());
  });

  it('enumerates the real LinkSnap sync route in this tree', () => {
    expect(
      syncRoutes().some((file) =>
        file.endsWith(join('app', 'linksnap', 'api', 'links', 'sync', 'route.ts'))
      )
    ).toBe(true);
  });
});
