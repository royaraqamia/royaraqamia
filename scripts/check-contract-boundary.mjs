#!/usr/bin/env node
/**
 * Contract boundary check (#2607).
 *
 * A zod-bearing contract module may export schemas (and helpers that actually
 * run one), but its plain constants and helpers belong in a schema-free sibling
 * (`<contract>-constants.ts` or an existing split like `plans.constants.ts`).
 * A client module that value-imports a constant from the zod module pays for
 * the validator in the initial bundle even though it never parses anything.
 *
 * Scans `frontend/**` and `app/**` (tests excluded) for value imports from
 * `shared/contracts/**` files that import zod. A binding is allowed only when
 * it is a schema (`*Schema`/`*schema`) or a parser function whose body uses a
 * schema. Everything else fails with the schema-free module to import instead.
 *
 * Run: `npm run check:contract-boundary`. Needs no server and no build.
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.env.CONTRACT_BOUNDARY_ROOT
  ? resolve(process.env.CONTRACT_BOUNDARY_ROOT)
  : resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CONTRACTS = join(ROOT, 'shared', 'contracts');
const SCAN_DIRS = ['frontend', 'app', 'shared'];

function walk(dir, predicate) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.next') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__') continue;
      out.push(...walk(full, predicate));
    } else if (predicate(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function isTestFile(name) {
  return /\.(test|spec)\.(ts|tsx|js|jsx|mjs|cjs)$/.test(name);
}

function toPosix(path) {
  return path.split(sep).join('/');
}

function importsZod(source) {
  return /from\s+['"]zod['"]/.test(source);
}

/** Runtime exports of a module, following `export *` and `export { ... } from`. */
function runtimeExports(file, seen = new Set()) {
  if (seen.has(file)) return new Map();
  seen.add(file);
  let source;
  try {
    source = readFileSync(file, 'utf8');
  } catch {
    return new Map();
  }
  const exports = new Map();

  // Direct declarations.
  for (const match of source.matchAll(
    /^export\s+(?:async\s+)?(const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/gm
  )) {
    const kind = match[1];
    const name = match[2];
    const start = match.index ?? 0;
    // Capture a reasonable slice of the declaration body for parser detection.
    const tail = source.slice(start, start + 4000);
    exports.set(name, { kind, body: tail });
  }

  // Re-exports with named bindings.
  for (const match of source.matchAll(/^export\s*\{([\s\S]*?)\}\s+from\s+['"]([^'"]+)['"]/gm)) {
    const target = resolveSpec(file, match[2]);
    for (const part of match[1].split(',')) {
      const raw = part.trim();
      if (!raw || raw.startsWith('type ')) continue;
      const bits = raw.split(/\s+as\s+/);
      const local = (bits[1] ?? bits[0]).trim();
      const original = bits[0].trim();
      const targetExports = target ? runtimeExports(target, seen) : new Map();
      const found = targetExports.get(original);
      exports.set(local, found ?? { kind: 'reexport', body: '' });
    }
  }

  // Star re-exports.
  for (const match of source.matchAll(/^export\s*\*\s+from\s+['"]([^'"]+)['"]/gm)) {
    const target = resolveSpec(file, match[1]);
    if (!target) continue;
    for (const [name, info] of runtimeExports(target, seen)) {
      if (!exports.has(name)) exports.set(name, info);
    }
  }

  return exports;
}

function resolveSpec(fromFile, spec) {
  let base;
  if (spec.startsWith('@/')) base = join(ROOT, spec.slice(2));
  else if (spec.startsWith('.')) base = resolve(dirname(fromFile), spec);
  else return null;
  const candidates = [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts')];
  for (const candidate of candidates) {
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // keep looking
    }
  }
  return null;
}

/** Parse the import statements of a source file into module + bindings. */
function parseImports(source) {
  const lines = source.split('\n');
  const result = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith('import ')) continue;
    const startLine = i + 1;
    let statement = lines[i];
    while (
      !/from\s+['"][^'"]+['"]\s*;?\s*$/.test(statement) &&
      !/^import\s+['"][^'"]+['"]\s*;?\s*$/.test(statement) &&
      i + 1 < lines.length
    ) {
      i += 1;
      statement += `\n${lines[i]}`;
    }
    const match = statement.match(
      /^import\s+(type\s+)?([\s\S]*?)\s+from\s+['"]([^'"]+)['"]\s*;?\s*$/
    );
    if (!match) {
      const sideEffect = statement.match(/^import\s+['"]([^'"]+)['"]/);
      if (sideEffect) result.push({ line: startLine, module: sideEffect[1], bindings: [] });
      continue;
    }
    const isTypeOnly = Boolean(match[1]);
    const clause = match[2].trim();
    const module = match[3];
    if (isTypeOnly) continue;
    const bindings = [];
    const braces = clause.match(/\{([\s\S]*)\}/);
    if (braces) {
      for (const part of braces[1].split(',')) {
        const raw = part.trim();
        if (!raw || raw.startsWith('type ')) continue;
        const cleaned = raw.replace(/^type\s+/, '');
        const bits = cleaned.split(/\s+as\s+/);
        bindings.push({ imported: bits[0].trim(), local: (bits[1] ?? bits[0]).trim() });
      }
      const pre = clause.slice(0, braces.index).trim().replace(/^,|,$/g, '').trim();
      if (pre) bindings.push({ imported: 'default', local: pre });
    } else if (clause.startsWith('*')) {
      bindings.push({ imported: '*', local: clause.replace(/^\*\s+as\s+/, '').trim() });
    } else {
      bindings.push({ imported: 'default', local: clause });
    }
    result.push({ line: startLine, module, bindings });
  }
  return result;
}

function isAllowedBinding(name, info) {
  if (/Schema$/.test(name) || /schema$/.test(name)) return true;
  if (!info) return false;
  if (info.kind === 'function') {
    // A parser that actually runs a schema stays in the zod module.
    return /\bz\.|Schema\b|safeParse\s*\(|\.parse\s*\(/.test(info.body);
  }
  return false;
}

function constantsTarget(contractFile) {
  const rel = toPosix(relative(ROOT, contractFile)).replace(/\.ts$/, '');
  return `${rel}-constants`;
}

export function checkContractBoundary() {
  const violations = [];
  const contracts = new Map();

  const contractFiles = walk(CONTRACTS, (name) => name.endsWith('.ts'));
  for (const file of contractFiles) {
    const source = readFileSync(file, 'utf8');
    if (!importsZod(source)) continue;
    contracts.set(toPosix(relative(ROOT, file)).replace(/\.ts$/, ''), {
      file,
      exports: runtimeExports(file),
    });
  }

  for (const dir of SCAN_DIRS) {
    const scanRoot = join(ROOT, dir);
    if (!existsSync(scanRoot)) continue;
    for (const file of walk(scanRoot, (name) => /\.(ts|tsx)$/.test(name) && !isTestFile(name))) {
      const source = readFileSync(file, 'utf8');
      for (const statement of parseImports(source)) {
        const resolved = resolveSpec(file, statement.module);
        if (!resolved || !resolved.startsWith(CONTRACTS + sep)) continue;
        const contractBase = toPosix(relative(ROOT, resolved)).replace(/\.ts$/, '');
        const contract = contracts.get(contractBase);
        if (!contract) continue;
        for (const binding of statement.bindings) {
          if (binding.imported === 'default') {
            violations.push({
              file: toPosix(relative(ROOT, file)),
              line: statement.line,
              binding: 'default',
              contract: contractBase,
              target: constantsTarget(resolved),
            });
            continue;
          }
          if (binding.imported === '*') {
            if (contract.exports.size > 0) {
              violations.push({
                file: toPosix(relative(ROOT, file)),
                line: statement.line,
                binding: `* as ${binding.local}`,
                contract: contractBase,
                target: constantsTarget(resolved),
              });
            }
            continue;
          }
          const info = contract.exports.get(binding.imported);
          if (!info) continue; // type-only export, erased at compile time
          if (isAllowedBinding(binding.imported, info)) continue;
          violations.push({
            file: toPosix(relative(ROOT, file)),
            line: statement.line,
            binding: binding.imported,
            contract: contractBase,
            target: constantsTarget(resolved),
          });
        }
      }
    }
  }

  return violations;
}

const violations = checkContractBoundary();
if (violations.length > 0) {
  console.error('Client modules value-import from zod-bearing contracts:');
  for (const v of violations) {
    console.error(
      `  ${v.file}:${v.line} imports ${v.binding} from ${v.contract} (move it to ${v.target}.ts and import it there)`
    );
  }
  process.exit(1);
}
console.log('Contract boundary OK.');
