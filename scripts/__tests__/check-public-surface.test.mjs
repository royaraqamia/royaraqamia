import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  MANIFEST,
  apiRoutes,
  bodyBounded,
  bodyKind,
  handlerParts,
  reportsClosedOutcome,
  validate,
  weakestWho,
  whoSite,
} from '../check-public-surface.mjs';

/** A throwaway tree, so a test never depends on the real one. */
function makeRepo(files) {
  const root = mkdtempSync(join(tmpdir(), 'api-surface-'));
  for (const [path, content] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, content);
  }
  return root;
}

const manifest = (rows, extra = {}) => ({
  version: 1,
  unbounded: { issue: 2101, routes: [] },
  routes: rows,
  ...extra,
});

const row = (overrides = {}) => ({
  who: 'public',
  limiter: 'none',
  body: 'none',
  telemetry: 'none',
  ...overrides,
});

const route = (body) => `export async function POST(req) {\n${body}\n}\n`;

describe('route discovery', () => {
  it('finds every route file and reads its body kind', () => {
    const root = makeRepo({
      'app/api/one/route.ts': route('  return req.json();'),
      'app/api/two/route.ts': route('  return req.text();'),
      'app/api/three/route.ts': route('  const form = await readMultipartWithin(req, 10);'),
      'app/api/four/route.ts': route('  return NextResponse.json({ ok: true });'),
      'app/api/four/page.tsx': 'export default function Page() { return null; }',
    });

    expect(apiRoutes(root)).toEqual([
      'app/api/four/route.ts',
      'app/api/one/route.ts',
      'app/api/three/route.ts',
      'app/api/two/route.ts',
    ]);
    expect(bodyKind('app/api/one/route.ts', root)).toBe('json');
    expect(bodyKind('app/api/two/route.ts', root)).toBe('json');
    expect(bodyKind('app/api/three/route.ts', root)).toBe('multipart');
    expect(bodyKind('app/api/four/route.ts', root)).toBe('none');
    expect(bodyBounded('app/api/three/route.ts', root)).toBe(true);
    expect(bodyBounded('app/api/one/route.ts', root)).toBe(false);
  });

  it('reads who can reach a file from its weakest method', () => {
    const root = makeRepo({
      'app/api/mixed/route.ts':
        "import { list, submit } from '@/backend/controllers/x';\n" +
        'export async function GET() { return list(); }\n' +
        'export async function POST(req) { return submit(await req.json()); }',
      'backend/controllers/x.ts':
        "import { withAdminUser } from '@/backend/transport/admin-handler';\n" +
        'export function list() { return withAdminUser(async () => null); }\n' +
        'export function submit(body) { return body; }',
    });

    expect(weakestWho('app/api/mixed/route.ts', root)).toBe('public');
    expect(whoSite('app/api/mixed/route.ts', root)).toBeNull();
  });
});

describe('manifest validation', () => {
  it('fails a route with no row and a row with no route', () => {
    const root = makeRepo({
      'app/api/one/route.ts': route('  return null;'),
      'app/api/two/route.ts': route('  return null;'),
    });

    const errors = validate({
      manifest: manifest({
        'app/api/one/route.ts': row(),
        'app/api/gone/route.ts': row(),
      }),
      repoRoot: root,
    });

    expect(errors.some((error) => error.includes('app/api/two/route.ts: has no row'))).toBe(true);
    expect(errors.some((error) => error.includes('app/api/gone/route.ts: row names a route'))).toBe(
      true
    );
  });

  it('fails a public row whose route calls a limiter it does not name', () => {
    const root = makeRepo({
      'app/api/limited/route.ts':
        "import { checkRateLimitApi } from '@/backend/middleware/http';\n" +
        route('  return checkRateLimitApi({});'),
    });

    const errors = validate({
      manifest: manifest({ 'app/api/limited/route.ts': row() }),
      repoRoot: root,
    });
    expect(errors.some((error) => error.includes('says limiter: none'))).toBe(true);

    const claimed = validate({
      manifest: manifest({
        'app/api/limited/route.ts': row({ limiter: 'ip', limiterAt: 'app/api/limited/route.ts' }),
      }),
      repoRoot: root,
    });
    expect(claimed).toEqual([]);
  });

  it('fails a public row whose handler only answers a member', () => {
    const root = makeRepo({
      'app/api/private/route.ts':
        "import { read } from '@/backend/controllers/x';\n" + route('  return read();'),
      'backend/controllers/x.ts':
        "import { withAuthenticatedUser } from '@/backend/transport/session-handler';\n" +
        'export function read() { return withAuthenticatedUser(async () => null); }',
    });

    const errors = validate({
      manifest: manifest({ 'app/api/private/route.ts': row() }),
      repoRoot: root,
    });
    expect(errors.some((error) => error.includes('every exported method requires member'))).toBe(
      true
    );
  });

  it('fails a member row whose named module has no guard', () => {
    const root = makeRepo({
      'app/api/private/route.ts':
        "import { read } from '@/backend/controllers/x';\n" + route('  return read();'),
      'backend/controllers/x.ts': 'export function read() { return null; }',
    });

    const errors = validate({
      manifest: manifest({
        'app/api/private/route.ts': row({
          who: 'member',
          whoAt: 'backend/controllers/x.ts',
        }),
      }),
      repoRoot: root,
    });
    expect(errors.some((error) => error.includes('its weakest method is public'))).toBe(true);
  });

  it('fails a whoAt that names a module the guard does not live in', () => {
    const root = makeRepo({
      'app/api/private/route.ts':
        "import { read } from '@/backend/controllers/x';\n" +
        "import { helper } from '@/backend/controllers/y';\n" +
        route('  helper();\n  return read();'),
      'backend/controllers/x.ts':
        "import { withAuthenticatedUser } from '@/backend/transport/session-handler';\n" +
        'export function read() { return withAuthenticatedUser(async () => null); }',
      'backend/controllers/y.ts': 'export function helper() { return null; }',
    });

    const errors = validate({
      manifest: manifest({
        'app/api/private/route.ts': row({ who: 'member', whoAt: 'backend/controllers/y.ts' }),
      }),
      repoRoot: root,
    });
    expect(errors.some((error) => error.includes('applies no member guard'))).toBe(true);
  });

  it('fails an unbounded JSON body that is not on the ratchet, and a stale entry', () => {
    const root = makeRepo({
      'app/api/big/route.ts':
        "import { save } from '@/backend/controllers/x';\n" +
        route('  return save(await req.json());'),
      'app/api/small/route.ts': route('  return null;'),
      'backend/controllers/x.ts': 'export function save(body) { return body; }',
    });

    const missing = validate({
      manifest: manifest({
        'app/api/big/route.ts': row({ body: 'json' }),
        'app/api/small/route.ts': row(),
      }),
      repoRoot: root,
    });
    expect(missing.some((error) => error.includes('reads a JSON body with no ceiling'))).toBe(true);

    const listed = validate({
      manifest: manifest(
        {
          'app/api/big/route.ts': row({ body: 'json' }),
          'app/api/small/route.ts': row(),
        },
        { unbounded: { issue: 2101, routes: ['app/api/big/route.ts', 'app/api/small/route.ts'] } }
      ),
      repoRoot: root,
    });
    expect(listed.some((error) => error.includes('unbounded.routes but its body is none'))).toBe(
      true
    );

    const bounded = validate({
      manifest: manifest(
        {
          'app/api/big/route.ts': row({ body: 'json' }),
          'app/api/small/route.ts': row(),
        },
        { unbounded: { issue: 2101, routes: ['app/api/big/route.ts'] } }
      ),
      repoRoot: root,
    });
    expect(bounded).toEqual([]);
  });

  it('fails a duplicate row that JSON silently collapses', () => {
    const root = makeRepo({ 'app/api/one/route.ts': route('  return null;') });
    const raw = JSON.stringify(manifest({ 'app/api/one/route.ts': row() }), null, 2).replace(
      '{\n    "app/api/one/route.ts"',
      '{\n    "app/api/one/route.ts": {},\n    "app/api/one/route.ts"'
    );

    const errors = validate({
      manifest: JSON.parse(raw),
      raw,
      repoRoot: root,
    });
    expect(errors.some((error) => error.includes('appears more than once'))).toBe(true);
  });

  it('fails an outcome claim with no closed report, and takes the closed shape', () => {
    const root = makeRepo({
      'app/api/extra/route.ts':
        "import { run } from '@/backend/controllers/x';\n" + route('  return run();'),
      'app/api/closed/route.ts':
        "import { run } from '@/backend/controllers/y';\n" + route('  return run();'),
      'backend/controllers/x.ts':
        "import * as Sentry from '@sentry/nextjs';\n" +
        "export function run() { Sentry.captureMessage('x', { extra: { cache: 1 } }); }",
      'backend/controllers/y.ts':
        "import * as Sentry from '@sentry/nextjs';\n" +
        "export function run() { Sentry.captureMessage('y', { level: 'info' }); }",
    });

    const errors = validate({
      manifest: manifest({
        'app/api/extra/route.ts': row({
          telemetry: 'outcome',
          telemetryAt: 'backend/controllers/x.ts',
        }),
        'app/api/closed/route.ts': row({
          telemetry: 'outcome',
          telemetryAt: 'backend/controllers/y.ts',
        }),
      }),
      repoRoot: root,
    });

    expect(errors.some((error) => error.includes('reports no closed outcome'))).toBe(true);
    expect(reportsClosedOutcome(readFileSync(join(root, 'backend/controllers/y.ts'), 'utf8'))).toBe(
      true
    );
  });

  it('passes the real tree', () => {
    const raw = readFileSync(MANIFEST, 'utf8');
    expect(validate({ manifest: JSON.parse(raw), raw })).toEqual([]);
  });
});

describe('handler reach', () => {
  it('follows a same-module helper to the guard behind a pass-through', () => {
    const root = makeRepo({
      'app/api/archive/route.ts':
        "import { archive } from '@/backend/controllers/chat';\n" + route('  return archive();'),
      'backend/controllers/chat.ts':
        "import { withAuthenticatedUser } from '@/backend/transport/session-handler';\n" +
        'export function archive() { return setArchived(); }\n' +
        'async function setArchived() { return withAuthenticatedUser(async () => null); }',
    });

    expect(weakestWho('app/api/archive/route.ts', root)).toBe('member');
    expect(whoSite('app/api/archive/route.ts', root)).toBe('backend/controllers/chat.ts');
    expect(handlerParts('app/api/archive/route.ts', root).length).toBeGreaterThan(1);
  });
});
