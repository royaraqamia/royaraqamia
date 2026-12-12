import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

import { isScanned, originLines, scan } from '../check-origin.mjs';

const tempDirs = [];

/** A throwaway tree holding `files` as `{ path: contents }`. Returns its root. */
function tree(files = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'origin-'));
  tempDirs.push(dir);
  for (const [name, contents] of Object.entries(files)) {
    const file = join(dir, name);
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, contents);
  }
  return dir;
}

afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

describe('originLines', () => {
  it('reports an origin built from a request URL', () => {
    expect(originLines(`const origin = new URL(req.url).origin;`)).toEqual([
      {
        line: 1,
        text: 'const origin = new URL(req.url).origin;',
        why: 'builds an origin from the request URL (use env.origin)',
      },
    ]);
    expect(originLines(`new URL(request.url).origin`)).toHaveLength(1);
    expect(originLines(`new URL( request.nextUrl ).origin`)).toHaveLength(1);
  });

  it('reports a Host header read', () => {
    expect(originLines(`request.headers.get('host')`)).toHaveLength(1);
    expect(originLines(`request.headers.get("x-forwarded-host")`)).toHaveLength(1);
  });

  it('accepts the configured origin and a relative base', () => {
    expect(originLines(`const base = env.origin;`)).toEqual([]);
    expect(originLines(`new URL('/mcp/callback', env.origin).toString()`)).toEqual([]);
    expect(originLines(`request.nextUrl.clone()`)).toEqual([]);
  });

  it('reports the request used as a URL base in a route handler', () => {
    expect(originLines(`const consentUrl = new URL('/mcp/connect', req.url);`)).toHaveLength(1);
    expect(originLines(`const loginUrl = new URL('/auth/login', request.nextUrl);`)).toHaveLength(
      1
    );
    expect(originLines(`new URL('/x', env.origin)`)).toEqual([]);
  });

  it('reads a query out of the request without flagging it', () => {
    expect(originLines(`const { searchParams } = new URL(req.url);`)).toEqual([]);
    expect(originLines(`return new URL(req.url).searchParams;`)).toEqual([]);
  });

  it('leaves middleware alone: Next rewrites its Location to a relative one', () => {
    expect(
      originLines(
        `return NextResponse.redirect(new URL(target, request.url));`,
        'backend/middleware/session.ts'
      )
    ).toEqual([]);
  });

  it('lets a comment name the pattern it forbids', () => {
    expect(originLines('// never new URL(req.url).origin')).toEqual([]);
    expect(originLines(' * `new URL(req.url).origin` is the bug')).toEqual([]);
    expect(originLines('/* header x-forwarded-host */')).toEqual([]);
  });

  it('reports 1-based line numbers, and only for the offending lines', () => {
    const text = ['ok', 'new URL(req.url).origin', 'ok', '.nextUrl.origin'].join('\n');
    expect(originLines(text).map(({ line }) => line)).toEqual([2, 4]);
  });

  it('reports the origin spellings ADR-0178 deleted', () => {
    expect(
      originLines(
        `export const APP_BASE_URL = process.env.NEXT_PUBLIC_APP_URL ?? '';`,
        'frontend/shared/constants.ts'
      )
    ).toHaveLength(1);
    expect(originLines('process.env.NEXT_PUBLIC_BASE_URL', 'backend/services/x.ts')).toHaveLength(
      1
    );
    expect(originLines('process.env.APP_URL', 'backend/services/x.ts')).toHaveLength(1);
  });

  it('accepts a deleted spelling only in the module that owns the origin', () => {
    expect(originLines('process.env.NEXT_PUBLIC_BASE_URL', 'backend/config/origin.ts')).toEqual([]);
    expect(originLines('process.env.NEXT_PUBLIC_APP_URL', 'backend/config/origin.ts')).toEqual([]);
  });

  it('lets the owner and the inlined reader read NEXT_PUBLIC_SITE_URL', () => {
    expect(originLines('process.env.NEXT_PUBLIC_SITE_URL', 'frontend/shared/constants.ts')).toEqual(
      []
    );
    expect(originLines('process.env.NEXT_PUBLIC_SITE_URL', 'backend/config/origin.ts')).toEqual([]);
    expect(originLines('process.env.NEXT_PUBLIC_SITE_URL', 'backend/services/x.ts')).toHaveLength(
      1
    );
  });

  it('does not flag a longer key that merely starts with a spelling', () => {
    expect(originLines('process.env.APP_URL_EXTRA', 'backend/x.ts')).toEqual([]);
  });
});

describe('isScanned', () => {
  it('covers server code and skips tests, generated files and docs', () => {
    expect(isScanned('app/[code]/route.ts')).toBe(true);
    expect(isScanned('backend/middleware/mcp-auth.ts')).toBe(true);
    expect(isScanned('proxy.ts')).toBe(true);
    expect(isScanned('app/[code]/__tests__/route.test.ts')).toBe(false);
    expect(isScanned('backend/config/generated/app-version.ts')).toBe(false);
    expect(isScanned('docs/architecture.md')).toBe(false);
    expect(isScanned('android/app/build.gradle')).toBe(false);
  });
});

describe('scan', () => {
  it('reports the offending files with their line numbers', () => {
    const dir = tree({
      'app/page.tsx': `ok\nconst o = new URL(req.url).origin;\n`,
      'backend/x.ts': `headers.get('host')\n`,
      'app/clean.ts': `env.origin\n`,
    });

    const found = scan(['app/page.tsx', 'backend/x.ts', 'app/clean.ts'], dir);

    expect(found.map(({ file }) => file)).toEqual(['app/page.tsx', 'backend/x.ts']);
    expect(found[0].lines[0].line).toBe(2);
  });

  it('ignores excluded files and files that are gone', () => {
    const dir = tree({
      'app/__tests__/route.test.ts': `new URL(req.url).origin\n`,
      'backend/middleware/session.ts': `new URL(target, request.url)\n`,
    });

    expect(
      scan(['app/__tests__/route.test.ts', 'backend/middleware/session.ts', 'gone.ts'], dir)
    ).toEqual([]);
  });
});
