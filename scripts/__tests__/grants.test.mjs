import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

import {
  applyPendingChanges,
  buildBaseline,
  compare,
  fetchGrants,
  main,
  normalizeRows,
  pendingChanges,
  serializeBaseline,
} from '../check-grants.mjs';

const tempDirs = [];
function tempDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const collect = () => {
  const lines = [];
  return { lines, log: (line) => lines.push(String(line)) };
};

const rows = [
  { relation: 'notes', grantee: 'anon', privileges: ['SELECT'] },
  {
    relation: 'notes',
    grantee: 'authenticated',
    privileges: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
  },
  { relation: 'users', grantee: 'authenticated', privileges: ['SELECT'] },
];

/**
 * The shape #2330 found live on `public.certificates`: the table has no `anon`
 * relation grant, while `anon` reads one column. The two catalogs are
 * independent, and the baseline has to say so.
 */
const certificateRows = [
  {
    relation: 'certificates',
    grantee: 'authenticated',
    privileges: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
  },
  {
    relation: 'certificates',
    column: 'certificate_code',
    grantee: 'anon',
    privileges: ['SELECT'],
  },
];
const jsonResponse = (payload) => ({
  ok: true,
  status: 201,
  statusText: 'Created',
  json: async () => payload,
  text: async () => JSON.stringify(payload),
});

describe('normalizeRows', () => {
  it('accepts the read-only endpoint array and its data envelope', () => {
    expect(normalizeRows(rows)).toEqual(normalizeRows({ data: rows }));
  });

  it('drops other roles and empty privilege lists', () => {
    const normalized = normalizeRows([
      ...rows,
      { relation: 'notes', grantee: 'service_role', privileges: ['SELECT'] },
      { relation: 'notes', grantee: 'anon', privileges: [] },
    ]);
    expect(normalized).toEqual(rows);
  });
});

describe('buildBaseline', () => {
  it('records both roles for every relation, sorted', () => {
    const baseline = buildBaseline(rows);
    expect(Object.keys(baseline.relations)).toEqual(['notes', 'users']);
    expect(baseline.relations.notes).toEqual({
      anon: ['SELECT'],
      authenticated: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
    });
    expect(baseline.relations.users.anon).toEqual([]);
  });

  it('serializes in the Prettier-stable shape, with arrays on one line', () => {
    expect(serializeBaseline(buildBaseline(rows))).toContain(
      '"authenticated": ["DELETE", "INSERT", "SELECT", "UPDATE"]'
    );
  });

  it('records a column grant next to its relation grants', () => {
    const baseline = buildBaseline(certificateRows);
    expect(baseline.relations.certificates.anon).toEqual([]);
    expect(baseline.relations.certificates.columns).toEqual({
      certificate_code: { anon: ['SELECT'], authenticated: [] },
    });
    expect(baseline.source).toContain('attacl');
  });

  it('round-trips the columns block through the serializer', () => {
    const text = serializeBaseline(buildBaseline(certificateRows));
    expect(text).toContain('"columns": {');
    expect(JSON.parse(text).relations.certificates.columns).toEqual({
      certificate_code: { anon: ['SELECT'], authenticated: [] },
    });
  });
});

describe('pendingChanges', () => {
  it('reads table and view GRANT/REVOKEs but not functions or default privileges', () => {
    const dir = tempDir('grants-sql-');
    const file = join(dir, '20270102000000_revoke.sql');
    writeFileSync(
      file,
      `-- rollback: revoke insert on public.notes from anon;
       revoke insert, update, delete on public.notes, public.following_feed from anon;
       revoke truncate, references, trigger on public.following_feed from anon, authenticated;
       revoke execute on function private.helper() from public;
       alter default privileges for role postgres in schema public revoke all on tables from anon;`
    );
    const changes = pendingChanges([file]);
    expect(changes).toHaveLength(2);
    expect(changes[0]).toMatchObject({
      kind: 'revoke',
      privileges: ['INSERT', 'UPDATE', 'DELETE'],
      relations: ['notes', 'following_feed'],
      roles: ['anon'],
    });
    expect(changes[1]).toMatchObject({
      kind: 'revoke',
      privileges: ['TRUNCATE', 'REFERENCES', 'TRIGGER'],
      relations: ['following_feed'],
      roles: ['anon', 'authenticated'],
    });
  });

  it('reads a pending GRANT too, so a widening is caught before the merge', () => {
    const changes = pendingChangesFrom(`grant insert on table public.users to anon;`);
    expect(changes[0]).toMatchObject({
      kind: 'grant',
      privileges: ['INSERT'],
      relations: ['users'],
      roles: ['anon'],
    });
  });

  it('reads a column list as a column-level change instead of dropping it', () => {
    const changes = pendingChangesFrom(
      `grant select (id, certificate_code) on public.certificates to anon;`
    );
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      kind: 'grant',
      privileges: ['SELECT'],
      relations: ['certificates'],
      roles: ['anon'],
      columns: ['id', 'certificate_code'],
    });
  });

  it('splits a statement that widens both namespaces', () => {
    const changes = pendingChangesFrom(
      `grant select, update (name) on public.profiles to authenticated;`
    );
    expect(changes).toHaveLength(2);
    expect(changes[0]).toMatchObject({ privileges: ['SELECT'], relations: ['profiles'] });
    expect(changes[0].columns).toBeUndefined();
    expect(changes[1]).toMatchObject({ privileges: ['UPDATE'], columns: ['name'] });
  });
});

describe('applyPendingChanges', () => {
  it('simulates a pending revoke without touching other roles', () => {
    const revoked = pendingChangesFrom(`revoke insert, update, delete on public.notes from anon;`);
    expect(applyPendingChanges(rows, revoked)).toEqual([
      { relation: 'notes', grantee: 'anon', privileges: ['SELECT'] },
      {
        relation: 'notes',
        grantee: 'authenticated',
        privileges: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      },
      { relation: 'users', grantee: 'authenticated', privileges: ['SELECT'] },
    ]);
  });

  it('keeps relation and column grants independent, as Postgres does', () => {
    const relationRevoke = pendingChangesFrom(`revoke select on public.certificates from anon;`);
    expect(applyPendingChanges(certificateRows, relationRevoke)).toEqual(certificateRows);

    const columnRevoke = pendingChangesFrom(
      `revoke select (certificate_code) on public.certificates from anon;`
    );
    expect(applyPendingChanges(certificateRows, columnRevoke)).toEqual([certificateRows[0]]);
  });

  it('simulates a pending column grant', () => {
    const widened = pendingChangesFrom(
      `grant select (student_name) on public.certificates to anon;`
    );
    expect(applyPendingChanges(certificateRows, widened)).toContainEqual({
      relation: 'certificates',
      column: 'student_name',
      grantee: 'anon',
      privileges: ['SELECT'],
    });
  });
});

function pendingChangesFrom(sql) {
  const dir = tempDir('grants-changes-');
  const file = join(dir, '20270102000000_x.sql');
  writeFileSync(file, sql);
  return pendingChanges([file]);
}

describe('compare', () => {
  const baseline = buildBaseline(rows);

  it('passes on a matching ACL', () => {
    expect(compare(baseline, rows)).toEqual([]);
  });

  it('fails on an unbaselined grant', () => {
    const live = [
      ...rows.filter((row) => !(row.relation === 'notes' && row.grantee === 'anon')),
      { relation: 'notes', grantee: 'anon', privileges: ['SELECT', 'INSERT'] },
    ];
    expect(compare(baseline, live).join('\n')).toContain('unbaselined anon grant INSERT');
  });

  it('fails when a baseline row is missing from the database', () => {
    expect(
      compare(
        baseline,
        rows.filter((row) => row.relation !== 'users')
      ).join('\n')
    ).toContain('baseline row is missing from the database');
  });

  it('fails when the baseline itself records a forbidden privilege', () => {
    const staleRows = [
      ...rows.filter((row) => !(row.relation === 'notes' && row.grantee === 'anon')),
      { relation: 'notes', grantee: 'anon', privileges: ['SELECT', 'DELETE'] },
    ];
    expect(compare(buildBaseline(staleRows), staleRows).join('\n')).toContain('docs/security.md');
  });

  it('fails on a column grant outside the baseline', () => {
    const baseline = buildBaseline(certificateRows.slice(0, 1));
    expect(compare(baseline, certificateRows).join('\n')).toContain(
      'certificates.certificate_code: holds grants but has no baseline row'
    );

    const stale = buildBaseline(certificateRows);
    stale.relations.certificates.columns.certificate_code.anon = [];
    expect(compare(stale, certificateRows).join('\n')).toContain(
      'certificates.certificate_code: unbaselined anon column grant SELECT'
    );
  });

  it('fails when a baseline column row is missing from the database', () => {
    const live = certificateRows.slice(0, 1);
    expect(compare(buildBaseline(certificateRows), live).join('\n')).toContain(
      'certificates.certificate_code: baseline row is missing from the database'
    );
  });

  it('fails when anon holds a column-level write privilege', () => {
    const live = [
      { relation: 'widgets', grantee: 'authenticated', privileges: ['SELECT'] },
      { relation: 'widgets', column: 'label', grantee: 'anon', privileges: ['UPDATE'] },
    ];
    expect(compare(buildBaseline(live), live).join('\n')).toContain(
      'widgets.label: anon holds UPDATE on the column'
    );
  });
});

describe('fetchGrants', () => {
  it('POSTs the read-only query with the management token', async () => {
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push({ url, init });
      return jsonResponse(rows);
    };
    const result = await fetchGrants({
      token: 'sbp_test',
      projectRef: 'abcdefghijklmnop',
      fetchImpl,
    });
    expect(result).toEqual(rows);
    expect(calls[0].url).toBe(
      'https://api.supabase.com/v1/projects/abcdefghijklmnop/database/query/read-only'
    );
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.headers.Authorization).toBe('Bearer sbp_test');
    expect(JSON.parse(calls[0].init.body).query).toContain('pg_catalog.aclexplode');
    expect(calls).toHaveLength(2);
    expect(JSON.parse(calls[1].init.body).query).toContain('pg_catalog.pg_attribute');
  });
});

describe('main', () => {
  it('generates a baseline from a snapshot including pending REVOKEs, then passes a check', async () => {
    const dir = tempDir('grants-main-');
    const baselinePath = join(dir, 'grant-baseline.json');
    const snapshot = join(dir, 'snapshot.json');
    const migrations = join(dir, 'migrations');
    const { mkdirSync } = await import('node:fs');
    mkdirSync(migrations);
    writeFileSync(
      join(migrations, '20270102000000_revoke.sql'),
      'revoke insert, update, delete on public.notes from anon;'
    );
    writeFileSync(
      snapshot,
      JSON.stringify({
        versions: ['20270102000000'],
        grants: [
          ...rows.filter((row) => !(row.relation === 'notes' && row.grantee === 'anon')),
          {
            relation: 'notes',
            grantee: 'anon',
            privileges: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
          },
        ],
      })
    );
    const first = collect();
    expect(
      await main(['--from', snapshot, '--generate'], {
        dir: migrations,
        baselinePath,
        log: first.log,
      })
    ).toBe(0);
    expect(JSON.parse(readFileSync(baselinePath, 'utf8')).relations.notes.anon).toEqual(['SELECT']);

    const second = collect();
    expect(
      await main(['--from', snapshot], { dir: migrations, baselinePath, log: second.log })
    ).toBe(0);
    expect(second.lines.join('\n')).toContain('1 pending migration(s) simulated');
  });

  it('writes the column block and then passes a check', async () => {
    const dir = tempDir('grants-columns-main-');
    const baselinePath = join(dir, 'grant-baseline.json');
    const snapshot = join(dir, 'snapshot.json');
    const migrations = join(dir, 'migrations');
    mkdirSync(migrations);
    writeFileSync(snapshot, JSON.stringify({ versions: [], grants: certificateRows }));

    const generated = collect();
    expect(
      await main(['--from', snapshot, '--generate'], {
        dir: migrations,
        baselinePath,
        log: generated.log,
      })
    ).toBe(0);
    expect(generated.lines.join('\n')).toContain('1 column grant rows');

    const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
    expect(baseline.relations.certificates.anon).toEqual([]);
    expect(baseline.relations.certificates.columns).toEqual({
      certificate_code: { anon: ['SELECT'], authenticated: [] },
    });

    expect(await main(['--from', snapshot], { dir: migrations, baselinePath, log: () => {} })).toBe(
      0
    );
  });

  it('fails when a grant is outside the baseline', async () => {
    const dir = tempDir('grants-fail-');
    const baselinePath = join(dir, 'grant-baseline.json');
    const snapshot = join(dir, 'snapshot.json');
    writeFileSync(baselinePath, JSON.stringify(buildBaseline(rows)));
    writeFileSync(
      snapshot,
      JSON.stringify({
        versions: [],
        grants: [
          ...rows.filter((row) => !(row.relation === 'notes' && row.grantee === 'anon')),
          { relation: 'notes', grantee: 'anon', privileges: ['SELECT', 'INSERT'] },
        ],
      })
    );
    const output = collect();
    expect(await main(['--from', snapshot], { baselinePath, log: output.log })).toBe(1);
    expect(output.lines.join('\n')).toContain('unbaselined anon grant INSERT');
  });

  it('fails on a grant a pending migration has not applied yet', async () => {
    const dir = tempDir('grants-pending-grant-');
    const baselinePath = join(dir, 'grant-baseline.json');
    const snapshot = join(dir, 'snapshot.json');
    const migrations = join(dir, 'migrations');
    const { mkdirSync } = await import('node:fs');
    mkdirSync(migrations);
    writeFileSync(
      join(migrations, '20270103000000_widen.sql'),
      'grant insert on public.notes to anon;'
    );
    writeFileSync(baselinePath, JSON.stringify(buildBaseline(rows)));
    writeFileSync(snapshot, JSON.stringify({ versions: ['20270103000000'], grants: rows }));
    const output = collect();
    expect(
      await main(['--from', snapshot], { dir: migrations, baselinePath, log: output.log })
    ).toBe(1);
    expect(output.lines.join('\n')).toContain('unbaselined anon grant INSERT');
  });

  it('fails on a column grant a pending migration has not applied yet', async () => {
    const dir = tempDir('grants-pending-column-');
    const baselinePath = join(dir, 'grant-baseline.json');
    const snapshot = join(dir, 'snapshot.json');
    const migrations = join(dir, 'migrations');
    mkdirSync(migrations);
    writeFileSync(
      join(migrations, '20270104000000_widen.sql'),
      'grant select (student_name) on public.certificates to anon;'
    );
    writeFileSync(baselinePath, JSON.stringify(buildBaseline(certificateRows)));
    writeFileSync(
      snapshot,
      JSON.stringify({ versions: ['20270104000000'], grants: certificateRows })
    );
    const output = collect();
    expect(
      await main(['--from', snapshot], { dir: migrations, baselinePath, log: output.log })
    ).toBe(1);
    expect(output.lines.join('\n')).toContain(
      'certificates.student_name: holds grants but has no baseline row'
    );
  });

  it('skips without credentials instead of pretending to have checked', async () => {
    const output = collect();
    expect(await main([], { env: {}, log: output.log })).toBe(0);
    expect(output.lines.join('\n')).toContain('Skipping');
  });
});
