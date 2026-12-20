import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  MANIFEST,
  apiRoutes,
  bodyBounded,
  bodyKind,
  checkSurface,
  descriptorFacts,
  handlerParts,
  renderRow,
  reportsClosedOutcome,
  validate,
  weakestWho,
  whoSite,
  writeManifest,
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
  it('finds every route file, inside and outside app/api, and reads its body kind', () => {
    const root = makeRepo({
      'app/api/one/route.ts': route('  return req.json();'),
      'app/api/two/route.ts': route('  return req.text();'),
      'app/api/three/route.ts': route('  const form = await readMultipartWithin(req, 10);'),
      'app/api/four/route.ts': route('  return NextResponse.json({ ok: true });'),
      'app/api/four/page.tsx': 'export default function Page() { return null; }',
      'app/cards/api/five/route.ts': route('  return readJsonWithin(req, 10);'),
    });

    expect(apiRoutes(root)).toEqual([
      'app/api/four/route.ts',
      'app/api/one/route.ts',
      'app/api/three/route.ts',
      'app/api/two/route.ts',
      'app/cards/api/five/route.ts',
    ]);
    expect(bodyKind('app/api/one/route.ts', root)).toBe('json');
    expect(bodyKind('app/api/two/route.ts', root)).toBe('json');
    expect(bodyKind('app/api/three/route.ts', root)).toBe('multipart');
    expect(bodyKind('app/api/four/route.ts', root)).toBe('none');
    expect(bodyKind('app/cards/api/five/route.ts', root)).toBe('json');
    expect(bodyBounded('app/api/three/route.ts', root)).toBe(true);
    expect(bodyBounded('app/cards/api/five/route.ts', root)).toBe(true);
    expect(bodyBounded('app/api/one/route.ts', root)).toBe(false);
  });

  it('fails a route outside app/api that has no row or exemption', () => {
    const root = makeRepo({ 'app/cards/api/one/route.ts': route('  return null;') });

    const missing = checkSurface({ manifest: manifest({}), repoRoot: root, exemptions: null });
    expect(missing.some((error) => error.includes('app/cards/api/one/route.ts: has no row'))).toBe(
      true
    );
    expect(missing.some((error) => error.includes('still exports a raw method'))).toBe(true);

    const exempt = checkSurface({
      manifest: manifest({ 'app/cards/api/one/route.ts': row() }),
      repoRoot: root,
      exemptions: {
        issue: 2470,
        expires: '2027-06-30',
        groups: [{ prefix: 'app/cards/api/', reason: 'migrating' }],
      },
    });
    expect(exempt).toEqual([]);
  });

  it('fails a route outside app/api that reads a body without the bounded reader', () => {
    const root = makeRepo({
      'app/cards/api/json/route.ts': route('  return req.json();'),
      'app/cards/api/form/route.ts': route('  return req.formData();'),
      'app/cards/api/bounded/route.ts': route('  return readJsonWithin(req, 10);'),
      'app/cards/api/bounded-form/route.ts': route('  return readMultipartWithin(req, 10);'),
    });
    const rows = {
      'app/cards/api/json/route.ts': row({ body: 'json' }),
      'app/cards/api/form/route.ts': row({ body: 'multipart' }),
      'app/cards/api/bounded/route.ts': row({ body: 'json' }),
      'app/cards/api/bounded-form/route.ts': row({ body: 'multipart' }),
    };
    // Even naming the route on #2101's ratchet cannot excuse a body outside app/api.
    const errors = validate({
      manifest: manifest(rows, {
        unbounded: { issue: 2101, routes: ['app/cards/api/json/route.ts'] },
      }),
      repoRoot: root,
    });

    expect(
      errors.some((error) => error.includes('app/cards/api/json/route.ts: reads a JSON body'))
    ).toBe(true);
    expect(
      errors.some((error) =>
        error.includes('app/cards/api/form/route.ts: reads a multipart body without')
      )
    ).toBe(true);
    expect(errors.some((error) => error.includes('app/cards/api/bounded/route.ts'))).toBe(false);
    expect(errors.some((error) => error.includes('app/cards/api/bounded-form/route.ts'))).toBe(
      false
    );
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

  it('passes the real tree and enumerates every route it carries', () => {
    const raw = readFileSync(MANIFEST, 'utf8');
    const manifest = JSON.parse(raw);
    expect(checkSurface({ manifest, raw })).toEqual([]);
    expect(apiRoutes()).toEqual(Object.keys(manifest.routes).sort());
    expect(apiRoutes().some((route) => !route.startsWith('app/api/'))).toBe(true);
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

describe('route descriptors', () => {
  const facts = (overrides = {}) => ({
    who: 'public',
    limiter: 'none',
    body: 'none',
    telemetry: 'none',
    ...overrides,
  });

  const descriptor = (method = 'GET', overrides = {}) => {
    const value = facts(overrides);
    return (
      `export const ${method} = defineRoute(\n` +
      `  { who: '${value.who}', limiter: '${value.limiter}', body: '${value.body}', telemetry: '${value.telemetry}' },\n` +
      '  { handler: async () => ({ status: 200, body: {} }) }\n' +
      ');\n'
    );
  };

  it('reads the four facts from the literal, before any handler', () => {
    const root = makeRepo({
      'app/api/one/route.ts': descriptor('POST', {
        who: 'member',
        limiter: 'ip',
        body: 'json',
        telemetry: 'outcome',
      }).replace('  { handler', '  { report: () => {}, handler'),
    });

    const read = descriptorFacts('app/api/one/route.ts', root);

    expect(read.errors).toEqual([]);
    expect(read.methods).toEqual([
      { method: 'POST', who: 'member', limiter: 'ip', body: 'json', telemetry: 'outcome' },
    ]);
    expect(read.raw).toEqual([]);
  });

  it('refuses a fact the gate cannot read, and an unknown fact', () => {
    const root = makeRepo({
      'app/api/one/route.ts':
        "export const GET = defineRoute({ who: WHO, limiter: 'none', body: 'none', telemetry: 'none' }, {});\n",
      'app/api/two/route.ts':
        "export const GET = defineRoute({ who: 'public', limiter: 'none', body: 'none', telemetry: 'none', extra: 'x' }, {});\n",
    });

    expect(descriptorFacts('app/api/one/route.ts', root).errors.join('\n')).toContain(
      'who must be a string literal'
    );
    expect(descriptorFacts('app/api/two/route.ts', root).errors.join('\n')).toContain(
      "unknown fact 'extra'"
    );
  });

  it('renders the weakest credential, the body, the ceiling and the outcome', () => {
    expect(
      renderRow([
        { method: 'GET', who: 'admin', limiter: 'none', body: 'none', telemetry: 'none' },
        { method: 'POST', who: 'public', limiter: 'ip', body: 'json', telemetry: 'outcome' },
      ])
    ).toEqual({
      who: 'public',
      limiter: 'ip',
      limiterAt: 'backend/transport/route.ts',
      body: 'json',
      telemetry: 'outcome',
      telemetryAt: 'backend/transport/route.ts',
    });
  });

  it('fails a raw export without a dated exemption, and takes it with one', () => {
    const root = makeRepo({ 'app/api/one/route.ts': route('  return null;') });
    const surface = manifest({ 'app/api/one/route.ts': row() });

    const missing = checkSurface({ manifest: surface, repoRoot: root, exemptions: null });
    expect(missing.some((error) => error.includes('still exports a raw method'))).toBe(true);

    const exempt = checkSurface({
      manifest: surface,
      repoRoot: root,
      exemptions: {
        issue: 2470,
        expires: '2027-06-30',
        groups: [{ prefix: 'app/api/', reason: 'migrating' }],
      },
    });
    expect(exempt).toEqual([]);
  });

  it('fails an expired exemption and a group that matches no route', () => {
    const root = makeRepo({ 'app/api/one/route.ts': route('  return null;') });
    const errors = checkSurface({
      manifest: manifest({ 'app/api/one/route.ts': row() }),
      repoRoot: root,
      today: new Date('2027-07-01'),
      exemptions: {
        issue: 2470,
        expires: '2027-06-30',
        groups: [
          { prefix: 'app/api/', reason: 'migrating' },
          { prefix: 'app/api/gone/', reason: 'stale' },
        ],
      },
    });

    expect(errors.some((error) => error.includes('expired on 2027-06-30'))).toBe(true);
    expect(errors.some((error) => error.includes("group 'app/api/gone/' matches no route"))).toBe(
      true
    );
  });

  it('fails a descriptor row that is not a fresh render, and write fixes it', () => {
    const root = makeRepo({
      'app/api/one/route.ts': descriptor('POST', { limiter: 'ip', body: 'json' }),
    });
    const target = join(root, 'security', 'api-surface.json');
    mkdirSync(join(root, 'security'), { recursive: true });
    writeFileSync(
      target,
      JSON.stringify(
        manifest({
          'app/api/one/route.ts': row({ limiter: 'none' }),
        })
      )
    );

    const manifestText = readFileSync(target, 'utf8');
    const stale = checkSurface({
      manifest: JSON.parse(manifestText),
      raw: manifestText,
      repoRoot: root,
      exemptions: null,
    });
    expect(stale.some((error) => error.includes('disagrees with its descriptor'))).toBe(true);

    writeManifest({ repoRoot: root, manifestPath: target });
    const written = readFileSync(target, 'utf8');
    const fixed = checkSurface({
      manifest: JSON.parse(written),
      raw: written,
      repoRoot: root,
      exemptions: null,
    });
    expect(fixed).toEqual([]);
    expect(JSON.parse(written).routes['app/api/one/route.ts']).toMatchObject({
      limiter: 'ip',
      limiterAt: 'backend/transport/route.ts',
    });
  });

  it('fails a descriptor route that still reads its own body or applies its own guard', () => {
    const root = makeRepo({
      'app/api/one/route.ts':
        "export const POST = defineRoute({ who: 'member', limiter: 'none', body: 'json', telemetry: 'none' }, {\n" +
        '  handler: async ({ request }) => request.json(),\n' +
        '});\n' +
        'withAuthenticatedUser(async () => ({}));\n',
    });

    const errors = checkSurface({
      manifest: manifest({
        'app/api/one/route.ts': row({
          who: 'member',
          whoAt: 'backend/transport/route.ts',
          body: 'json',
        }),
      }),
      repoRoot: root,
      exemptions: null,
    });

    expect(errors.some((error) => error.includes('reads a body directly'))).toBe(true);
    expect(errors.some((error) => error.includes('applies its own guard'))).toBe(true);
  });
});
