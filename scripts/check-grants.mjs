#!/usr/bin/env node
/**
 * Keeps the Postgres privilege boundary a generated, checked artifact (issue
 * #1823). `security/grant-baseline.json` is the committed record of what the
 * two Data API roles may reach in `public` — per relation *and* per column —
 * this script reads the live ACL through the Management API's read-only query
 * endpoint and fails when they disagree. `docs/security.md:106-110` is the
 * prose form of the same claim.
 *
 * Postgres keeps relation privileges in `pg_class.relacl` and column
 * privileges in `pg_attribute.attacl`, and this schema uses both: the public
 * certificate read was narrowed with a column grant (#2330). A relation-only
 * read therefore recorded `anon: []` for a table `anon` could read eight
 * columns of, and a `grant update (column)` on a member table would have been
 * invisible to the forbidden-write check. Both catalogs are read and both are
 * compared against the baseline.
 *
 * Two details keep it usable on a pull request:
 *
 *   - a pending migration's GRANTs and REVOKEs are simulated before the
 *     comparison, column lists included. The integration applies migrations
 *     after the merge (ADR-0041), so a pull request that moves the boundary
 *     would otherwise be checked against the pre-merge ACL. Simulating both
 *     directions makes a widening fail at once unless the baseline is
 *     regenerated in the same pull request, while a tightening passes until it
 *     lands. Relation and column grants are independent namespaces in Postgres
 *     — `revoke select on t` does not clear a column grant — so they are
 *     applied independently here too.
 *   - `--from <file>` reads a captured `{ versions, grants }` snapshot, where
 *     `versions` is the pending migration list, for an operator whose region
 *     cannot reach api.supabase.com. The CI run always reads the live project.
 *
 * Usage:
 *   node scripts/check-grants.mjs                 # --check against the project
 *   node scripts/check-grants.mjs --generate      # rewrite the baseline
 *   node scripts/check-grants.mjs --from file.json --generate
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { fetchRemoteVersions, localMigrations, MIGRATIONS_DIR } from './check-migration-drift.mjs';
import { splitTopLevelCommas, statements } from './check-migration-safety.mjs';

const PROJECT_ROOT = process.cwd();
const API_ROOT = 'https://api.supabase.com/v1/projects';

export const BASELINE_PATH = resolve(PROJECT_ROOT, 'security/grant-baseline.json');
export const ROLES = ['anon', 'authenticated'];

/** The privileges docs/security.md says the public roles never hold. */
export const FORBIDDEN = {
  anon: ['DELETE', 'INSERT', 'UPDATE'],
  authenticated: [],
};
export const FORBIDDEN_TO_BOTH = ['MAINTAIN', 'REFERENCES', 'TRIGGER', 'TRUNCATE'];

/**
 * One row per (relation, role). The read-only endpoint runs as
 * `supabase_read_only_user`, for whom information_schema.role_table_grants
 * hides every public row, so the same ACL is read from pg_catalog.relacl with
 * aclexplode (tables, partitioned/foreign tables and views — not sequences).
 */
export const GRANTS_QUERY = `select c.relname as relation, r.rolname as grantee,
       array_agg(p.privilege_type order by p.privilege_type) as privileges
from pg_catalog.pg_class c
join pg_catalog.pg_namespace n on n.oid = c.relnamespace
cross join lateral pg_catalog.aclexplode(c.relacl)
  as p(grantor_oid, grantee_oid, privilege_type, is_grantable)
join pg_catalog.pg_authid r on r.oid = p.grantee_oid
where n.nspname = 'public' and c.relkind in ('r', 'p', 'f', 'v', 'm')
  and r.rolname in ('anon', 'authenticated')
group by c.relname, r.rolname
order by c.relname, r.rolname`;

/**
 * One row per (relation, column, role). `attacl` is where a column grant lives;
 * `attnum > 0 and not attisdropped` keeps the table's own composite and any
 * dead column out, and `attacl is not null` is the cheap prefilter for columns
 * that carry no ACL of their own.
 */
export const COLUMN_GRANTS_QUERY = `select c.relname as relation, a.attname as column_name,
       r.rolname as grantee,
       array_agg(p.privilege_type order by p.privilege_type) as privileges
from pg_catalog.pg_attribute a
join pg_catalog.pg_class c on c.oid = a.attrelid
join pg_catalog.pg_namespace n on n.oid = c.relnamespace
cross join lateral pg_catalog.aclexplode(a.attacl)
  as p(grantor_oid, grantee_oid, privilege_type, is_grantable)
join pg_catalog.pg_authid r on r.oid = p.grantee_oid
where n.nspname = 'public' and c.relkind in ('r', 'p', 'f', 'v', 'm')
  and a.attnum > 0 and not a.attisdropped and a.attacl is not null
  and r.rolname in ('anon', 'authenticated')
group by c.relname, a.attname, r.rolname
order by c.relname, a.attname, r.rolname`;

const PRIVILEGES = new Set([
  'SELECT',
  'INSERT',
  'UPDATE',
  'DELETE',
  'TRUNCATE',
  'REFERENCES',
  'TRIGGER',
  'MAINTAIN',
  'ALL',
]);

function compareRows(a, b) {
  return (
    a.relation.localeCompare(b.relation) ||
    (a.column ?? '').localeCompare(b.column ?? '') ||
    a.grantee.localeCompare(b.grantee)
  );
}

function rowKey(relation, column, grantee) {
  return `${relation}\0${column ?? ''}\0${grantee}`;
}

/** Accept the endpoint's array, and the `{ data: [...] }` envelope it may use. */
export function normalizeRows(payload) {
  const rows = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.data)
      ? payload.data
      : Array.isArray(payload?.result)
        ? payload.result
        : null;
  if (rows === null) throw new Error('the read-only query did not return a row array');

  return rows
    .map((row) => {
      const relation = row?.relation ?? row?.table_name ?? row?.table;
      const column = row?.column ?? row?.column_name;
      const grantee = row?.grantee;
      const raw = row?.privileges;
      const privileges = Array.isArray(raw)
        ? raw
        : String(raw ?? '')
            .split(',')
            .map((part) => part.trim());
      const normalized = {
        relation: String(relation ?? '').toLowerCase(),
        grantee: String(grantee ?? '').toLowerCase(),
        privileges: privileges
          .map((part) => String(part).trim().toUpperCase())
          .filter((part) => PRIVILEGES.has(part)),
      };
      // Omit the key entirely for a relation grant, so a snapshot of the old
      // shape normalizes to the same rows.
      if (column) normalized.column = String(column).toLowerCase();
      return normalized;
    })
    .filter((row) => row.relation && ROLES.includes(row.grantee) && row.privileges.length > 0)
    .sort(compareRows);
}

/** Relation -> role -> sorted privileges, the shape of the baseline. */
export function grantMap(rows) {
  const map = {};
  for (const row of rows) {
    map[row.relation] ??= { anon: [], authenticated: [] };
    if (row.column) continue;
    for (const privilege of row.privileges) {
      if (!map[row.relation][row.grantee].includes(privilege)) {
        map[row.relation][row.grantee].push(privilege);
      }
    }
  }
  for (const roles of Object.values(map)) {
    for (const role of ROLES) roles[role].sort();
  }
  return Object.fromEntries(
    Object.entries(map)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([relation, roles]) => [
        relation,
        { anon: roles.anon, authenticated: roles.authenticated },
      ])
  );
}

/** Relation -> column -> role -> sorted privileges. */
export function columnMap(rows) {
  const map = {};
  for (const row of rows) {
    if (!row.column) continue;
    map[row.relation] ??= {};
    map[row.relation][row.column] ??= { anon: [], authenticated: [] };
    for (const privilege of row.privileges) {
      if (!map[row.relation][row.column][row.grantee].includes(privilege)) {
        map[row.relation][row.column][row.grantee].push(privilege);
      }
    }
  }
  return Object.fromEntries(
    Object.entries(map)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([relation, columns]) => [
        relation,
        Object.fromEntries(
          Object.entries(columns)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([column, roles]) => [
              column,
              {
                anon: roles.anon.sort(),
                authenticated: roles.authenticated.sort(),
              },
            ])
        ),
      ])
  );
}

export function buildBaseline(rows) {
  const relationGrants = grantMap(rows);
  const columnGrants = columnMap(rows);
  const relations = [...new Set([...Object.keys(relationGrants), ...Object.keys(columnGrants)])]
    .sort()
    .map((relation) => {
      const entry = {
        anon: relationGrants[relation]?.anon ?? [],
        authenticated: relationGrants[relation]?.authenticated ?? [],
      };
      const columns = columnGrants[relation];
      if (columns) entry.columns = columns;
      return [relation, entry];
    });

  return {
    version: 1,
    source: 'pg_catalog.pg_class.relacl + pg_catalog.pg_attribute.attacl',
    schema: 'public',
    relations: Object.fromEntries(relations),
  };
}

/** `"anon": ["SELECT"]` — Prettier keeps a short primitive array on one line. */
function privilegeArray(privileges) {
  return `[${privileges.map(JSON.stringify).join(', ')}]`;
}

/** Prettier keeps short arrays on one line; emit that shape so regeneration is stable. */
export function serializeBaseline(baseline) {
  const relations = Object.entries(baseline.relations);
  const body = relations
    .map(([relation, roles], index) => {
      const comma = index === relations.length - 1 ? '' : ',';
      const columns = Object.entries(roles.columns ?? {});
      const columnBody = columns
        .map(
          ([column, columnRoles], columnIndex) =>
            `        ${JSON.stringify(column)}: {\n` +
            `          "anon": ${privilegeArray(columnRoles.anon)},\n` +
            `          "authenticated": ${privilegeArray(columnRoles.authenticated)}\n` +
            `        }${columnIndex === columns.length - 1 ? '' : ','}\n`
        )
        .join('');
      return (
        `    ${JSON.stringify(relation)}: {\n` +
        `      "anon": ${privilegeArray(roles.anon)},\n` +
        `      "authenticated": ${privilegeArray(roles.authenticated)}` +
        (columns.length > 0 ? ',\n' : '\n') +
        (columns.length > 0 ? `      "columns": {\n${columnBody}      }\n` : '') +
        `    }${comma}\n`
      );
    })
    .join('');
  return (
    '{\n' +
    `  "version": ${baseline.version},\n` +
    `  "source": ${JSON.stringify(baseline.source)},\n` +
    `  "schema": ${JSON.stringify(baseline.schema)},\n` +
    '  "relations": {\n' +
    body +
    '  }\n' +
    '}\n'
  );
}

/**
 * `select, update (a, b)` -> [{ privilege: 'SELECT', columns: [] }, ...]. A
 * column list scopes its own privilege only, so a statement can widen both
 * namespaces at once.
 */
function privilegeParts(text) {
  const parts = [];
  for (const part of splitTopLevelCommas(text)) {
    const match = /^([a-z]+)(?:\s+privileges)?\s*(?:\(([\s\S]*)\))?$/i.exec(part);
    if (!match) continue;
    const privilege = match[1].toUpperCase();
    if (!PRIVILEGES.has(privilege)) continue;
    parts.push({
      privilege,
      columns: (match[2] ?? '')
        .split(',')
        .map((column) => column.trim().replace(/"/g, '').toLowerCase())
        .filter(Boolean),
    });
  }
  return parts;
}

/**
 * The GRANT/REVOKEs in migrations the project has not recorded yet. Both
 * directions are simulated: a revocation would otherwise fail the pull request
 * until it landed, and a widening would escape the check until after the merge.
 * A column list becomes a column-level change, so `grant select (a, b) on t`
 * is simulated (and checked) instead of dropped. Only privileges for the two
 * public roles are read — function EXECUTE, schema USAGE and
 * `alter default privileges` are not this baseline.
 */
export function pendingChanges(files, readFile = readFileSync) {
  const changes = [];
  for (const file of files) {
    let sql;
    try {
      sql = readFile(file, 'utf8');
    } catch {
      continue;
    }
    for (const statement of statements(sql)) {
      const match =
        /^(revoke|grant)\s+([\s\S]+?)\s+on\s+(?:table\s+)?([\w\s,".]+?)\s+(from|to)\s+([\w\s,]+)$/i.exec(
          statement
        );
      if (!match) continue;

      const parsed = privilegeParts(match[2]);
      const relations = match[3]
        .split(',')
        .map((part) => part.trim().replace(/"/g, '').split('.').pop().toLowerCase())
        .filter(Boolean);
      const roles = match[5]
        .split(',')
        .map((part) => part.trim().toLowerCase())
        .filter((role) => ROLES.includes(role));
      if (relations.length === 0 || roles.length === 0) continue;

      const tableWide = parsed
        .filter((part) => part.columns.length === 0)
        .map((part) => part.privilege);
      if (tableWide.length > 0) {
        changes.push({
          file,
          kind: match[1].toLowerCase(),
          privileges: tableWide,
          relations,
          roles,
        });
      }

      // One change per distinct column set, so `grant select (a), update (b)`
      // applies each privilege to the columns it names.
      const byColumns = new Map();
      for (const part of parsed) {
        if (part.columns.length === 0) continue;
        const key = part.columns.join(',');
        const group = byColumns.get(key) ?? { columns: part.columns, privileges: [] };
        group.privileges.push(part.privilege);
        byColumns.set(key, group);
      }
      for (const group of byColumns.values()) {
        changes.push({
          file,
          kind: match[1].toLowerCase(),
          privileges: group.privileges,
          relations,
          roles,
          columns: group.columns,
        });
      }
    }
  }
  return changes;
}

/** Apply the pending statements to a live snapshot so a pull request can be checked. */
export function applyPendingChanges(rows, changes) {
  const map = new Map(
    rows.map((row) => [
      rowKey(row.relation, row.column, row.grantee),
      { ...row, privileges: [...row.privileges] },
    ])
  );
  for (const change of changes) {
    for (const relation of change.relations) {
      for (const role of change.roles) {
        const targets = (change.columns?.length ? change.columns : [undefined]).map((column) => ({
          relation,
          column,
          grantee: role,
        }));
        for (const target of targets) {
          const key = rowKey(target.relation, target.column, target.grantee);
          const row = map.get(key) ?? { ...target, privileges: [] };
          for (const privilege of change.privileges) {
            if (privilege === 'ALL') continue;
            if (change.kind === 'revoke') {
              row.privileges = row.privileges.filter((item) => item !== privilege);
            } else if (!row.privileges.includes(privilege)) {
              row.privileges.push(privilege);
            }
          }
          map.set(key, row);
        }
      }
    }
  }
  return [...map.values()]
    .map((row) => ({ ...row, privileges: row.privileges.sort() }))
    .filter((row) => row.privileges.length > 0)
    .sort(compareRows);
}

/**
 * `relation.column -> role -> privileges`. The diff walks relations and columns
 * with the same code, so a column entry is flattened to one key per column.
 */
function flatColumnMap(rows) {
  const flat = {};
  for (const [relation, columns] of Object.entries(columnMap(rows))) {
    for (const [column, roles] of Object.entries(columns)) {
      flat[`${relation}.${column}`] = roles;
    }
  }
  return flat;
}

/** The baseline's nested `columns` block, flattened the same way. */
function baselineColumnMap(relations) {
  const flat = {};
  for (const [relation, roles] of Object.entries(relations ?? {})) {
    for (const [column, columnRoles] of Object.entries(roles?.columns ?? {})) {
      flat[`${relation}.${column}`] = {
        anon: [...(columnRoles?.anon ?? [])].sort(),
        authenticated: [...(columnRoles?.authenticated ?? [])].sort(),
      };
    }
  }
  return flat;
}

/**
 * Compare one map of `role -> privileges` entries. Relations and columns use
 * the same diff; `noun` keeps the finding readable for each.
 */
function diffRoles(expectedMap, actualMap, noun, label, findings) {
  const keys = new Set([...Object.keys(expectedMap), ...Object.keys(actualMap)]);
  for (const key of [...keys].sort()) {
    const expected = expectedMap[key];
    const actual = actualMap[key];
    if (!expected) {
      findings.add(`${label(key)}: holds grants but has no baseline row — regenerate`);
      continue;
    }
    if (!actual) {
      findings.add(`${label(key)}: baseline row is missing from the database — regenerate`);
      continue;
    }
    for (const role of ROLES) {
      const have = actual[role] ?? [];
      const want = expected[role] ?? [];
      for (const privilege of have.filter((item) => !want.includes(item))) {
        findings.add(
          `${label(key)}: unbaselined ${role} ${noun} ${privilege} — regenerate or revoke`
        );
      }
      for (const privilege of want.filter((item) => !have.includes(item))) {
        findings.add(
          `${label(key)}: baseline ${role} ${noun} ${privilege} is not in the database — regenerate`
        );
      }
    }
  }
}

function forbiddenFindings(map, label) {
  const findings = [];
  for (const [relation, roles] of Object.entries(map)) {
    for (const role of ROLES) {
      for (const privilege of roles[role] ?? []) {
        if (FORBIDDEN_TO_BOTH.includes(privilege) || FORBIDDEN[role].includes(privilege)) {
          findings.push(
            `${relation}: ${role} holds ${privilege} ${label} — docs/security.md:106-110 forbids it`
          );
        }
      }
    }
  }
  return findings;
}

function forbiddenColumnFindings(map, label) {
  const findings = [];
  for (const [column, roles] of Object.entries(map)) {
    for (const role of ROLES) {
      for (const privilege of roles[role] ?? []) {
        if (FORBIDDEN_TO_BOTH.includes(privilege) || FORBIDDEN[role].includes(privilege)) {
          findings.push(
            `${column}: ${role} holds ${privilege} on the column ${label} — docs/security.md:106-110 forbids it`
          );
        }
      }
    }
  }
  return findings;
}

/** Exact equality: a stale baseline fails in either direction. */
export function compare(baseline, liveRows) {
  const live = grantMap(liveRows);
  const wanted = baseline?.relations ?? {};
  const findings = new Set();

  diffRoles(wanted, live, 'grant', (relation) => relation, findings);

  const liveColumns = flatColumnMap(liveRows);
  const wantedColumns = baselineColumnMap(wanted);
  diffRoles(wantedColumns, liveColumns, 'column grant', (key) => key, findings);

  for (const finding of forbiddenFindings(live, 'in the database')) findings.add(finding);
  for (const finding of forbiddenFindings(wanted, 'in the baseline')) findings.add(finding);
  for (const finding of forbiddenColumnFindings(liveColumns, 'in the database')) {
    findings.add(finding);
  }
  for (const finding of forbiddenColumnFindings(wantedColumns, 'in the baseline')) {
    findings.add(finding);
  }
  return [...findings].sort();
}

/** One merge of the two query results, and of a snapshot's rows. */
function mergeRows(rows) {
  const map = new Map();
  for (const row of rows) {
    const key = rowKey(row.relation, row.column, row.grantee);
    const existing = map.get(key);
    if (!existing) {
      map.set(key, { ...row, privileges: [...row.privileges] });
      continue;
    }
    for (const privilege of row.privileges) {
      if (!existing.privileges.includes(privilege)) existing.privileges.push(privilege);
    }
    existing.privileges.sort();
  }
  return [...map.values()].sort(compareRows);
}

async function queryGrants({ query, token, projectRef, fetchImpl }) {
  const response = await fetchImpl(`${API_ROOT}/${projectRef}/database/query/read-only`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ query, parameters: [] }),
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `${response.status} ${response.statusText} — ${body.slice(0, 300).replace(/\s+/g, ' ')}`
    );
  }
  return normalizeRows(await response.json());
}

export async function fetchGrants({ token, projectRef, fetchImpl = fetch }) {
  const [relationRows, columnRows] = await Promise.all([
    queryGrants({ query: GRANTS_QUERY, token, projectRef, fetchImpl }),
    queryGrants({ query: COLUMN_GRANTS_QUERY, token, projectRef, fetchImpl }),
  ]);
  return mergeRows([...relationRows, ...columnRows]);
}

export async function pendingVersions({
  token,
  projectRef,
  fetchImpl = fetch,
  dir = MIGRATIONS_DIR,
}) {
  const remote = new Set(await fetchRemoteVersions({ token, projectRef, fetchImpl }));
  return localMigrations(dir)
    .map((migration) => migration.version)
    .filter((version) => !remote.has(version));
}

export async function main(argv = process.argv.slice(2), options = {}) {
  const {
    env = process.env,
    fetchImpl = fetch,
    log = console.log,
    dir = MIGRATIONS_DIR,
    baselinePath = BASELINE_PATH,
  } = options;

  let generate = false;
  let from = null;
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--generate') generate = true;
    else if (argv[index] === '--check') generate = false;
    else if (argv[index] === '--from') from = argv[++index];
    else {
      log(`Unknown argument: ${argv[index]}`);
      return 1;
    }
  }

  const token = env.SUPABASE_ACCESS_TOKEN;
  const projectRef = env.SUPABASE_PROJECT_REF;
  let rows;
  let pending = [];

  if (from) {
    try {
      const snapshot = JSON.parse(readFileSync(from, 'utf8'));
      rows = normalizeRows(snapshot.grants ?? snapshot.rows ?? snapshot);
      pending = Array.isArray(snapshot.versions) ? snapshot.versions : [];
    } catch (error) {
      log(`ERROR: could not read the captured grant snapshot: ${error.message}`);
      return 1;
    }
  } else {
    if (!token || !projectRef) {
      log(
        'SUPABASE_ACCESS_TOKEN / SUPABASE_PROJECT_REF are not set, so there is no live ACL to ' +
          'compare (fork pull requests do not receive repository secrets). Skipping.'
      );
      return 0;
    }
    try {
      [rows, pending] = await Promise.all([
        fetchGrants({ token, projectRef, fetchImpl }),
        pendingVersions({ token, projectRef, fetchImpl, dir }),
      ]);
    } catch (error) {
      log(`ERROR: could not read the linked project's grants: ${error.message}`);
      return 1;
    }
  }

  const files = new Map(
    localMigrations(dir).map((migration) => [migration.version, resolve(dir, migration.file)])
  );
  const changes = pendingChanges(
    pending.map((version) => files.get(version)).filter((file) => typeof file === 'string')
  );
  const simulated = applyPendingChanges(rows, changes);
  const columnRows = simulated.filter((row) => row.column).length;

  if (generate) {
    writeFileSync(baselinePath, serializeBaseline(buildBaseline(simulated)));
    log(
      `Wrote ${baselinePath} from ${simulated.length - columnRows} relation grant rows and` +
        ` ${columnRows} column grant rows (${changes.length} pending grant statement(s) simulated).`
    );
    return 0;
  }

  let baseline;
  try {
    baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
  } catch (error) {
    log(`ERROR: could not read ${baselinePath}: ${error.message}`);
    return 1;
  }

  const findings = compare(baseline, simulated);
  if (findings.length > 0) {
    log(`${findings.length} grant difference(s) against ${baselinePath}:`);
    for (const finding of findings) log(`  - ${finding}`);
    log('');
    log(
      'The grant layer is the outer wall of docs/security.md. Regenerate with' +
        ' `npm run grants:generate` in the change that moves it.'
    );
    return 1;
  }

  log(
    `Live grants match ${baselinePath} (${Object.keys(baseline.relations ?? {}).length} relations,` +
      ` ${columnRows} column grants, ${pending.length} pending migration(s) simulated).`
  );
  return 0;
}

const invokedDirectly =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  main().then((code) => {
    process.exitCode = code;
  });
}
