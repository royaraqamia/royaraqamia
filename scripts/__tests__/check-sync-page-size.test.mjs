import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

import { pullBody, pullFilesFor, syncRoutes, unboundedReason } from '../check-sync-page-size.mjs';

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

const blogpress = `
const page = SYNC_PAGE_SIZE;
async listPostsByAuthorIncludingDeleted(authorId: string, cursor?: SyncCursor | null) {
  const { data, error } = await supabase
    .from('posts')
    .select('*')
    .eq('author_id', authorId)
    .order('server_updated_at')
    .order('id')
    .limit(page + 1);
  return { posts: data, hasMore: false, cursor: null };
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

  it('recognizes the BlogPress pull method and fails when its page is unbounded (#2630)', () => {
    expect(unboundedReason(blogpress)).toBeNull();
    expect(unboundedReason(blogpress.replace('.limit(page + 1)', ''))).toMatch(/no `\.limit\(`/);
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

  it('resolves the community sync route to its BlogPress pull, not transitive Notes (#2630)', () => {
    const community = syncRoutes().find((file) =>
      file.endsWith(join('app', 'api', 'community', 'sync', 'route.ts'))
    );
    expect(community).toBeTruthy();
    expect(
      pullFilesFor(community).map((file) => {
        const marker = join('backend', 'repositories') + '/';
        return file.replace(/\\/g, '/').split(marker)[1];
      })
    ).toEqual(['blogpress/posts.ts']);
  });

  it('follows the handler call chain in a synthetic tree instead of every import', () => {
    const root = mkdtempSync(join(tmpdir(), 'sync-pulls-'));
    tempDirs.push(root);
    routeFile(root, 'app/thing/api/sync/route.ts');
    const route = join(root, 'app/thing/api/sync/route.ts');
    writeFileSync(
      route,
      `import { syncThing } from '@/backend/controllers/thing';\n` +
        `export async function GET() { return syncThing(); }\n`
    );
    const controller = join(root, 'backend/controllers/thing.ts');
    mkdirSync(join(controller, '..'), { recursive: true });
    writeFileSync(
      controller,
      `import { createThingService } from '@/backend/config/thing';\n` +
        `import { createOtherService } from '@/backend/config/other';\n` +
        `export async function syncThing() {\n` +
        `  void createOtherService;\n` +
        `  return createThingService().getThingPage();\n` +
        `}\n`
    );
    const config = join(root, 'backend/config/thing.ts');
    mkdirSync(join(config, '..'), { recursive: true });
    writeFileSync(
      config,
      `import { thingRepo } from '@/backend/repositories/thing/repo';\n` +
        `export function createThingService() {\n` +
        `  return { getThingPage: () => thingRepo.listPostsByAuthorIncludingDeleted() };\n` +
        `}\n`
    );
    const otherConfig = join(root, 'backend/config/other.ts');
    writeFileSync(
      otherConfig,
      `import { otherRepo } from '@/backend/repositories/other/repo';\n` +
        `export function createOtherService() { return otherRepo; }\n`
    );
    const thingRepo = join(root, 'backend/repositories/thing/repo.ts');
    mkdirSync(join(thingRepo, '..'), { recursive: true });
    writeFileSync(
      thingRepo,
      `export async listPostsByAuthorIncludingDeleted(authorId: string) {\n` +
        `  return supabase.from('posts').select('*').eq('author_id', authorId).order('server_updated_at').order('id').limit(SYNC_PAGE_SIZE + 1);\n` +
        `}\n`
    );
    const otherRepo = join(root, 'backend/repositories/other/repo.ts');
    mkdirSync(join(otherRepo, '..'), { recursive: true });
    writeFileSync(
      otherRepo,
      `export async getSyncSnapshot() {\n` +
        `  return supabase.from('other').select('*').order('server_updated_at').order('id').limit(SYNC_PAGE_SIZE + 1);\n` +
        `}\n`
    );

    const pulls = pullFilesFor(route).map((file) => file.slice(root.length + 1));
    expect(pulls).toEqual([join('backend', 'repositories', 'thing', 'repo.ts')]);
  });
});
