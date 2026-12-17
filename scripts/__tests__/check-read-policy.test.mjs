import { describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { mountReads, validate } from '../check-read-policy.mjs';

/** A throwaway tree, so a test never depends on the real one. */
function makeRepo(files) {
  const root = mkdtempSync(join(tmpdir(), 'read-policy-'));
  for (const [path, content] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, content);
  }
  return root;
}

const surface = (overrides = {}) => ({
  id: 'one',
  routes: ['/one'],
  owner: 'server',
  read: 'snapshot',
  write: 'none',
  shell: 'swr',
  edge: 'never',
  specs: [],
  ungated: 'no paint budget yet',
  readPolicy: { tier: 'none' },
  ...overrides,
});

const REASON =
  'The list is another moderator’s live record and every row leads to a decision, so it is asked for per visit.';

const clientPage = (body) => `'use client';\n${body}\n`;

describe('mount read detection', () => {
  it('sees an API read started by a mount effect', () => {
    const reads = mountReads(
      clientPage(`
        import { getRows } from '@/frontend/api/rows';
        export function View() {
          useEffect(() => { void getRows(); }, []);
          return null;
        }`)
    );
    expect(reads.map((read) => read.name)).toEqual(['getRows']);
  });

  it('follows one local loader the effect calls', () => {
    const reads = mountReads(
      clientPage(`
        import { getRows } from '@/frontend/api/rows';
        export function View() {
          const load = useCallback(async () => { setRows(await getRows()); }, []);
          useEffect(() => { void load(); }, [load]);
          return null;
        }`)
    );
    expect(reads.map((read) => read.name)).toEqual(['getRows']);
  });

  it('does not count a write, a subscription or an effect with no read', () => {
    expect(
      mountReads(
        clientPage(`
          import { createRow, subscribeToRows } from '@/frontend/api/rows';
          export function View() {
            useEffect(() => { void subscribeToRows(handler); }, []);
            useEffect(() => { window.addEventListener('resize', resize); }, []);
            return null;
          }`)
      )
    ).toEqual([]);
  });

  it('sees the hook the policy replaced', () => {
    expect(
      mountReads(
        clientPage(`
          export function View() {
            const read = useGatedRead({ user, isSessionLoading, read, fallbackError });
            return null;
          }`)
      ).map((read) => read.name)
    ).toEqual(['useGatedRead']);
  });
});

describe('the policy table', () => {
  it('fails a route that reads on mount with no policy', () => {
    const root = makeRepo({
      'app/one/page.tsx': clientPage(`
        import { getRows } from '@/frontend/api/rows';
        export default function Page() {
          useEffect(() => { void getRows(); }, []);
          return null;
        }`),
    });
    const errors = validate({
      matrix: { surfaces: [surface()] },
      repoRoot: root,
      routes: [{ route: '/one', dir: join(root, 'app', 'one') }],
    });
    expect(errors.join('\n')).toContain('reads getRows on mount');
  });

  it('passes the same route when the surface says live and gives a reason', () => {
    const root = makeRepo({
      'app/one/page.tsx': clientPage(`
        import { getRows } from '@/frontend/api/rows';
        export default function Page() {
          useEffect(() => { void getRows(); }, []);
          return null;
        }`),
    });
    const errors = validate({
      matrix: { surfaces: [surface({ readPolicy: { tier: 'live', reason: REASON } })] },
      repoRoot: root,
      routes: [{ route: '/one', dir: join(root, 'app', 'one') }],
    });
    expect(errors).toEqual([]);
  });

  it('refuses a live row with no reason and a device row with no module', () => {
    const root = makeRepo({
      'app/one/page.tsx': clientPage('export default function Page(){return null;}'),
    });
    const errors = validate({
      matrix: {
        surfaces: [
          surface({ id: 'live', readPolicy: { tier: 'live', reason: 'too short' } }),
          surface({ id: 'device', readPolicy: { tier: 'device', cache: 'snapshot', reads: [] } }),
        ],
      },
      repoRoot: root,
      routes: [],
    });
    expect(errors.join('\n')).toContain('live read names why it must not paint stale');
    expect(errors.join('\n')).toContain('names at least one module');
  });

  it('refuses a device module that keeps no device copy', () => {
    const root = makeRepo({
      'frontend/ui/one-view.tsx': clientPage('export function One(){return null;}'),
    });
    const errors = validate({
      matrix: {
        surfaces: [
          surface({
            readPolicy: {
              tier: 'device',
              cache: 'snapshot',
              reads: ['frontend/ui/one-view.tsx'],
            },
          }),
        ],
      },
      repoRoot: root,
      routes: [],
    });
    expect(errors.join('\n')).toContain('claims a device copy but names none of');
  });

  it('follows the route page into the UI module it renders', () => {
    const root = makeRepo({
      'app/one/page.tsx': `import { View } from '@/frontend/ui/one-view';\nexport default function Page(){ return <View />; }`,
      'frontend/ui/one-view.tsx': clientPage(`
        import { getRows } from '@/frontend/api/rows';
        export function View() {
          useEffect(() => { void getRows(); }, []);
          return null;
        }`),
    });
    const errors = validate({
      matrix: { surfaces: [surface()] },
      repoRoot: root,
      routes: [{ route: '/one', dir: join(root, 'app', 'one') }],
    });
    expect(errors.join('\n')).toContain('frontend/ui/one-view.tsx:5 reads getRows on mount');
  });

  it('accepts an account list read through the shared first-paint seam', () => {
    const root = makeRepo({
      'frontend/ui/one-view.tsx': clientPage(
        'export function One(){ const { list } = useAccountList<Row>({}); return list; }'
      ),
    });
    const errors = validate({
      matrix: {
        surfaces: [
          surface({
            readPolicy: {
              tier: 'device',
              cache: 'indexeddb',
              reads: ['frontend/ui/one-view.tsx'],
            },
          }),
        ],
      },
      repoRoot: root,
      routes: [],
    });
    expect(errors).toEqual([]);
  });

  it('fails a hook call site no device row names', () => {
    const root = makeRepo({
      'frontend/ui/orphan-view.tsx': clientPage(
        'export function Orphan(){ const rows = useCachedRead({}); return rows; }'
      ),
    });
    const errors = validate({
      matrix: { surfaces: [surface()] },
      repoRoot: root,
      routes: [],
    });
    expect(errors.join('\n')).toContain('calls useCachedRead but no device surface lists it');
  });
});
