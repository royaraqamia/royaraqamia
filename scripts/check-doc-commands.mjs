#!/usr/bin/env node
/**
 * Every `npm run <script>` a document names has to be a script this tree
 * defines, or a recorded exemption with a reason (issue #1858).
 *
 * Prose drifts: a command gets renamed, the ADR that cites it keeps reading as
 * proof, and a reader — human or agent — is sent to a script that cannot run.
 * Three assistant documents cited `check:tools` long after the tree stopped
 * defining it. This is the gate that turns those references into a checked
 * contract: a document either names a command that runs, or says why the
 * command is not here (retired, planned, or a one-off recorded in history).
 *
 * Scope is every Markdown file below `docs/`. The exemption rows below are
 * documents outside the assistant area whose command is deliberately absent
 * from this tree; each carries the reason the issue asked for.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(process.cwd());
const DOCS = join(ROOT, 'docs');

/**
 * Commands a document names that this tree does not define, with the reason.
 *
 * These are historical records or plans, not live instructions: the text is
 * kept because it explains what shipped or what is proposed, and the gate must
 * not force an edit to a page whose command is intentionally out of the tree.
 */
export const EXEMPT = {
  'android:drill':
    'Retired with the WebView drain (#651); docs/mobile/android-shell.md keeps it as the record of the shell that shipped.',
  'android:verify-bridge':
    'The bridge left the tree with the native app (ADR-0089); docs/mobile/android-shell.md records the removed command.',
  'check:design-tokens':
    'A planned native-app token gate; docs/mobile/native-app.md describes the contract before the generator exists.',
  'prune:deployments':
    'A Vercel routine this tree does not ship (docs/vercel-usage.md records the manual measurement).',
  'spike:apk':
    'The two-origin spike was a one-off; docs/mobile/two-origin-spike.md records its commands, not a script in this tree.',
  'spike:build':
    'The two-origin spike was a one-off; docs/mobile/two-origin-spike.md records its commands, not a script in this tree.',
  'spike:verify':
    'The two-origin spike was a one-off; docs/mobile/two-origin-spike.md records its commands, not a script in this tree.',
};

/** Every Markdown file below `dir`, in a stable order. */
export function markdownFiles(dir = DOCS) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...markdownFiles(full));
    else if (entry.name.endsWith('.md')) files.push(full);
  }
  return files.sort();
}

/**
 * `{ file, line, name }` for every reference to a script `package.json` does
 * not define and `exempt` does not record. A placeholder such as
 * `npm run check:<name>` is skipped: it is a template, not a command.
 */
export function scanDocs({ dir = DOCS, scripts, exempt = EXEMPT, root = ROOT } = {}) {
  const offenders = [];
  const reference = /npm run (?:--silent\s+)?([A-Za-z0-9][A-Za-z0-9:_-]*)/g;

  for (const file of markdownFiles(dir)) {
    const text = readFileSync(file, 'utf8');
    text.split('\n').forEach((line, index) => {
      reference.lastIndex = 0;
      let match;
      while ((match = reference.exec(line)) !== null) {
        const name = match[1];
        const after = line[match.index + match[0].length] ?? '';
        if (after === '<') continue;
        if (scripts.has(name) || Object.hasOwn(exempt, name)) continue;
        offenders.push({ file: relative(root, file), line: index + 1, name });
      }
    });
  }

  return offenders;
}

export function main() {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const scripts = new Set(Object.keys(pkg.scripts ?? {}));
  const offenders = scanDocs({ scripts });

  if (offenders.length > 0) {
    for (const offender of offenders) {
      console.error(
        `✗ ${offender.file}:${offender.line} names \`npm run ${offender.name}\`, ` +
          'which package.json does not define.'
      );
    }
    console.error(
      '  Add the script, fix the reference, or record a reasoned exemption in scripts/check-doc-commands.mjs.'
    );
    return 1;
  }

  console.log(
    `  ✓ every npm run reference in docs/ resolves to a package script ` +
      `(${Object.keys(EXEMPT).length} documented exemptions)`
  );
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
