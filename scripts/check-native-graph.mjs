#!/usr/bin/env node
/**
 * `npm run check:native-graph` — the app target's graph gate (#2503).
 *
 * Refuses an entry that reaches a server-only module, a cookie read, a
 * `searchParams` read or a Server Action. The rules and the walker live in
 * `scripts/lib/native-graph.mjs`, where the unit tests can describe a tree
 * instead of needing this one.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readNativeEntries, walkNativeGraph } from './lib/native-graph.mjs';
import { readFileSync } from 'node:fs';

// `npm run` resolves the repository root, and so does a test that imports the
// checker.
const ROOT = process.cwd();

export function checkNativeGraph(root = ROOT) {
  const manifest = JSON.parse(readFileSync(path.join(root, 'app-native', 'routes.json'), 'utf8'));
  const { entries, read, exists } = readNativeEntries({ root, manifest });
  if (entries.length === 0) {
    return { files: [], violations: [], error: 'no entry document loads a module' };
  }
  return walkNativeGraph({ entries, root, read, exists });
}

function main() {
  const result = checkNativeGraph();
  if (result.error) {
    console.error(`native graph: ${result.error}`);
    process.exit(1);
  }

  if (result.violations.length > 0) {
    console.error('native graph: an app entry reaches a server door');
    for (const violation of result.violations) {
      console.error(
        `  ${violation.file}: ${violation.detail} [${violation.rule}]\n    via ${violation.chain.join(' → ')}`
      );
    }
    process.exit(1);
  }

  console.log(
    `native graph: ${result.files.length} modules reachable from the entries, none server-only`
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
