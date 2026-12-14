import { describe, expect, it } from 'vitest';

import {
  entryModulesOf,
  importsOf,
  stripProse,
  violationsOf,
  walkNativeGraph,
} from '../lib/native-graph.mjs';

const ROOT = '/repo';

function tree(files) {
  return {
    read: (file) => files[file] ?? null,
    exists: (file) => file in files,
  };
}

describe('stripProse', () => {
  it('removes comments and string bodies', () => {
    const source = `// searchParams in a comment\nconst label = "cookies()";\n/* searchParams */\nconst x = 1;`;
    const stripped = stripProse(source);
    expect(stripped).not.toContain('searchParams');
    expect(stripped).not.toContain('cookies');
    expect(stripped).toContain('const x = 1;');
  });
});

describe('importsOf', () => {
  it('finds static, re-exported and dynamic imports', () => {
    const source = `
      import a from './a';
      import { b } from "@/shared/b";
      export { c } from './c';
      const d = await import('./d');
      const e = require('./e');
    `;
    expect(importsOf(source).sort()).toEqual(['./a', './c', './d', './e', '@/shared/b'].sort());
  });
});

describe('violationsOf', () => {
  it('refuses a Server Action', () => {
    expect(violationsOf('x.ts', `'use server';\nexport async function save() {}`)).toContainEqual(
      expect.objectContaining({ rule: 'server-action' })
    );
  });

  it('refuses the server layer and the server-only modules', () => {
    for (const specifier of ['@/backend/services/x', 'next/headers', 'server-only']) {
      expect(
        violationsOf('x.tsx', `import { x } from '${specifier}';`).map((v) => v.rule)
      ).toContain('server-only-module');
    }
  });

  it('refuses a cookie or header read', () => {
    expect(violationsOf('x.ts', 'const jar = cookies();').map((v) => v.rule)).toContain(
      'cookie-read'
    );
  });

  it('allows a route stylesheet under app/, which runs no code', () => {
    expect(violationsOf('x.tsx', `import '@/app/news/app.css';`)).toEqual([]);
  });

  it('allows a generated build constant a client module reads', () => {
    expect(
      violationsOf('x.tsx', `import { appVersion } from '@/backend/config/generated/app-version';`)
    ).toEqual([]);
  });

  it('still refuses the rest of backend/', () => {
    expect(violationsOf('x.ts', `import { db } from '@/backend/db';`).map((v) => v.rule)).toContain(
      'server-only-module'
    );
  });

  it('refuses a searchParams read, in a prop or a destructure', () => {
    expect(
      violationsOf('x.tsx', 'export default function Page({ searchParams }) { return null; }').map(
        (v) => v.rule
      )
    ).toContain('search-params');
  });

  it('allows the client hook and the URL API’s own searchParams', () => {
    const source = `
      const searchParams = useSearchParams();
      const q = searchParams.get('q');
      const params = new URLSearchParams(searchParams.toString());
      const secret = url.searchParams.get('secret');
      export function X() { return [q, params, secret]; }
    `;
    expect(violationsOf('x.tsx', source)).toEqual([]);
  });

  it('still refuses the server prop beside the client hook', () => {
    const source = `
      const searchParams = useSearchParams();
      export default function Page({ searchParams }: { searchParams: string }) {
        return searchParams;
      }
    `;
    expect(violationsOf('x.tsx', source).map((v) => v.rule)).toContain('search-params');
  });

  it('allows the client-safe next modules and plain React', () => {
    const source = `
      import Link from 'next/link';
      import { useRouter } from 'next/navigation';
      import { useState } from 'react';
      export function X() { return <Link href="/">x</Link>; }
    `;
    expect(violationsOf('x.tsx', source)).toEqual([]);
  });

  it('does not mistake a label for a read', () => {
    const source = `const label = "searchParams are not read here"; // cookies()`;
    expect(violationsOf('x.tsx', source)).toEqual([]);
  });
});

describe('walkNativeGraph', () => {
  it('reaches a server module through a client one and keeps the chain', () => {
    const files = {
      'app-native/entries/diagnostics/main.tsx': `import { Screen } from './screen';`,
      'app-native/entries/diagnostics/screen.tsx': `import { load } from "@/frontend/load";`,
      'frontend/load.ts': `import { db } from '@/backend/db';`,
      'backend/db.ts': `export const db = 1;`,
    };
    const result = walkNativeGraph({
      entries: ['app-native/entries/diagnostics/main.tsx'],
      root: ROOT,
      ...tree(files),
    });

    // The server file is refused at its importer, so the walk does not enter it.
    expect(result.files).not.toContain('backend/db.ts');
    expect(result.violations).toContainEqual(
      expect.objectContaining({
        file: 'frontend/load.ts',
        rule: 'server-only-module',
        chain: [
          'app-native/entries/diagnostics/main.tsx',
          'app-native/entries/diagnostics/screen.tsx',
          'frontend/load.ts',
        ],
      })
    );
  });

  it('resolves extensionless imports and index files', () => {
    const files = {
      'entry.ts': `import a from './lib';\nimport b from './dir';`,
      'lib.ts': `export default 1;`,
      'dir/index.tsx': `export default 2;`,
    };
    const result = walkNativeGraph({ entries: ['entry.ts'], root: ROOT, ...tree(files) });
    expect(result.files.sort()).toEqual(['dir/index.tsx', 'entry.ts', 'lib.ts']);
    expect(result.violations).toEqual([]);
  });

  it('refuses a relative import that resolves into the server layer', () => {
    const files = {
      'app-native/entries/diagnostics/main.tsx': `import { x } from '../../../backend/db';`,
      'backend/db.ts': `export const x = 1;`,
    };
    const result = walkNativeGraph({
      entries: ['app-native/entries/diagnostics/main.tsx'],
      root: ROOT,
      ...tree(files),
    });
    expect(result.violations).toContainEqual(
      expect.objectContaining({
        file: 'app-native/entries/diagnostics/main.tsx',
        rule: 'server-only-module',
      })
    );
  });

  it('allows a client module under app/ and still refuses what it imports', () => {
    const client = {
      'app-native/entries/community/main.tsx': `import { View } from '@/app/community/view';`,
      'app/community/view.tsx': `'use client';\nexport function View() { return null; }`,
    };
    const allowed = walkNativeGraph({
      entries: ['app-native/entries/community/main.tsx'],
      root: ROOT,
      ...tree(client),
    });
    expect(allowed.violations).toEqual([]);
    expect(allowed.files).toContain('app/community/view.tsx');

    const reachesServer = {
      ...client,
      'app/community/view.tsx': `'use client';\nimport { db } from '@/backend/db';`,
      'backend/db.ts': `export const db = 1;`,
    };
    const refused = walkNativeGraph({
      entries: ['app-native/entries/community/main.tsx'],
      root: ROOT,
      ...tree(reachesServer),
    });
    expect(refused.violations).toContainEqual(
      expect.objectContaining({ file: 'app/community/view.tsx', rule: 'server-only-module' })
    );
  });

  it('refuses a server component under app/ and allows a data module', () => {
    const files = {
      'app-native/entries/community/main.tsx': `import { Page } from '@/app/community/page';\nimport { copy } from '@/app/community/copy';`,
      'app/community/page.tsx': `export function Page() { return null; }`,
      'app/community/copy.ts': `export const copy = 'x';`,
    };
    const result = walkNativeGraph({
      entries: ['app-native/entries/community/main.tsx'],
      root: ROOT,
      ...tree(files),
    });
    expect(result.violations).toContainEqual(
      expect.objectContaining({ file: 'app-native/entries/community/main.tsx' })
    );
    expect(result.files).toContain('app/community/copy.ts');
  });

  it('stops at a module that does not exist rather than inventing one', () => {
    const files = { 'entry.ts': `import a from './missing';` };
    const result = walkNativeGraph({ entries: ['entry.ts'], root: ROOT, ...tree(files) });
    expect(result.files).toEqual(['entry.ts']);
    expect(result.violations).toEqual([]);
  });
});

describe('entryModulesOf', () => {
  it('reads the module scripts an entry document loads', () => {
    const html = `<script type="module" src="./main.tsx"></script><script src="https://x/y.js"></script>`;
    expect(entryModulesOf(html)).toEqual(['main.tsx']);
  });
});
