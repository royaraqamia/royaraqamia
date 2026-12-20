#!/usr/bin/env node
/**
 * A failure the screen can act on carries a code (ADR-0279, #2477).
 *
 * A controller that answers prose makes the wire a second author: the member
 * reads whatever sentence the route composed, so a reworded reply is a changed
 * screen. The plan-card refusal was that class in the MCP store — the copy source
 * said «تعذّر تحميل بيانات اشتراكك.» and the route answered «…بيانات الاشتراك.»,
 * two correct sentences no comparison could call different (#2459, #2477).
 *
 * The shape is ADR-0263's, extended from 401/403 to the 4xx a member can act on:
 * `{ success: false, code, error }`. The screen draws the sentence its copy
 * source maps the code to, and `error` stays for the readers that are not a
 * screen — an MCP client, a log, an older build.
 *
 * So this gate refuses three things:
 *
 *   1. a 4xx failure body answered by a mapped route without a `code` — the
 *      route the surface's copy source names in `failures.route`;
 *   2. a code a source maps that no backend file produces — a sentence for a
 *      refusal nobody can receive;
 *   3. a `failures.nativeProperty` the Kotlin file drawing the surface never
 *      reads — a generated table no screen draws, which is how the app kept
 *      printing the wire's prose after the site had its own sentence (#2487).
 *
 * 5xx is out of scope: no screen draws it, and the prose is the log's.
 *
 * The list of mapped routes grows by area, measured rather than guessed: a
 * surface joins the list by declaring `failures` in its copy source, exactly the
 * way the copy gates widened before it.
 *
 * Usage: `npm run check:failure-codes`.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const COPY_DIR = 'shared/copy';

/** The `jsonResult(` calls one file makes, with the body of each. */
export function failureCalls(text) {
  const calls = [];
  for (let at = text.indexOf('jsonResult('); at >= 0; at = text.indexOf('jsonResult(', at + 1)) {
    const lineStart = text.lastIndexOf('\n', at) + 1;
    const line = text.slice(lineStart, at);
    // A comment explains the shape; it does not answer a body.
    if (/^\s*(\*|\/\*|\/\/)/.test(line)) continue;
    const open = at + 'jsonResult('.length - 1;
    const close = closingParen(text, open);
    if (close < 0) continue;
    const args = splitTopLevel(text.slice(open + 1, close));
    calls.push({
      offset: at,
      line: text.slice(0, at).split('\n').length,
      status: (args[0] ?? '').trim(),
      body: args[1] ?? '',
      text: text.slice(at, close + 1),
    });
  }
  return calls;
}

/** The index of the `)` that closes the `(` at `open`, or -1. */
function closingParen(text, open) {
  let depth = 0;
  for (let at = open; at < text.length; at += 1) {
    const char = text[at];
    if (char === "'" || char === '"' || char === '`') {
      at = closingQuote(text, at);
      if (at < 0) return -1;
      continue;
    }
    if (char === '(') depth += 1;
    else if (char === ')') {
      depth -= 1;
      if (depth === 0) return at;
    }
  }
  return -1;
}

/** The index of the quote that closes the one at `open`, honouring `\`. */
function closingQuote(text, open) {
  const quote = text[open];
  for (let at = open + 1; at < text.length; at += 1) {
    if (text[at] === '\\') {
      at += 1;
      continue;
    }
    if (text[at] === quote) return at;
  }
  return -1;
}

/** The call's arguments, split at the commas between them. */
function splitTopLevel(source) {
  const args = [];
  let depth = 0;
  let start = 0;
  for (let at = 0; at < source.length; at += 1) {
    const char = source[at];
    if (char === "'" || char === '"' || char === '`') {
      at = closingQuote(source, at);
      if (at < 0) break;
      continue;
    }
    if (char === '(' || char === '[' || char === '{') depth += 1;
    else if (char === ')' || char === ']' || char === '}') depth -= 1;
    else if (char === ',' && depth === 0) {
      args.push(source.slice(start, at));
      start = at + 1;
    }
  }
  args.push(source.slice(start));
  return args;
}

/** A 4xx status: written out, or computed by the caller. */
const FOURXX = /^\s*4\d\d\s*$/;

/**
 * `{ line, rule, text }` for every rule the route breaks: a 4xx failure body
 * without a code. A status the route computes (the plan cap's 402 beside a 400)
 * carries the rule too, and a 5xx is left alone.
 */
export function routeViolations(text) {
  const found = [];
  for (const call of failureCalls(text)) {
    if (!/\bsuccess\s*:\s*false\b/.test(call.body)) continue;
    const written = /^\s*\d{3}\s*$/.test(call.status);
    if (written && !FOURXX.test(call.status)) continue;
    if (/\bcode\s*:/.test(call.body)) continue;
    found.push({ line: call.line, rule: 'missing-code', text: call.text ?? '' });
  }
  return found;
}

/** Every copy source that declares a `failures` map, with the route it names. */
export function mappedSources(cwd = process.cwd()) {
  const directory = resolve(cwd, COPY_DIR);
  const sources = [];
  for (const entry of readdirSync(directory)
    .filter((name) => name.endsWith('.json'))
    .sort()) {
    const source = JSON.parse(readFileSync(resolve(directory, entry), 'utf8'));
    const failures = source.failures;
    if (!failures) continue;
    sources.push({
      file: `${COPY_DIR}/${entry}`,
      route: failures.route,
      codes: (failures.entries ?? []).map((row) => row.code),
      nativeProperty: failures.nativeProperty,
      nativeObject: source.native?.object,
    });
  }
  return sources;
}

/** The backend files a code could be produced in: source, not tests. */
function backendText(cwd = process.cwd()) {
  const listed = execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }
  );
  return listed
    .split('\0')
    .filter((file) => file.startsWith('backend/'))
    .filter((file) => file.endsWith('.ts') && !file.includes('/__tests__/'))
    .map((file) => {
      try {
        return readFileSync(resolve(cwd, file), 'utf8');
      } catch {
        return '';
      }
    })
    .join('\n');
}

/** Every mapped code that no backend file produces. */
export function unproducedCodes(sources, text) {
  const missing = [];
  for (const source of sources) {
    for (const code of source.codes) {
      if (code === undefined) continue;
      const literal = new RegExp(`['"\`]${code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"\`]`);
      if (!literal.test(text)) missing.push({ file: source.file, code });
    }
  }
  return missing;
}

/** The parity rows that pair a copy source with the Kotlin file drawing it. */
export function drawingRows(file, cwd = process.cwd(), manifest) {
  let rows = manifest;
  if (!rows) {
    try {
      rows = JSON.parse(readFileSync(resolve(cwd, 'docs/mobile/parity.json'), 'utf8'));
    } catch {
      return [];
    }
  }
  return (rows.components ?? []).filter(
    (row) => row?.copySource === file && typeof row?.native?.component === 'string'
  );
}

/**
 * A native map is a rendering, not a receipt (#2487).
 *
 * The site reads its `failures` export, so a sentence a code names is drawn
 * there by construction. The app has the same table generated into its copy
 * object, and a table nothing reads is exactly the shape this issue started
 * from: `CONNECT_BLOCKED` and `CONNECT_PLAN_LIMIT` were generated, correct, and
 * invisible while the tab drew the wire's prose. So a source that declares
 * `nativeProperty` must be read through it by the Kotlin file that draws the
 * surface, and the pairing lives in `docs/mobile/parity.json` rather than being
 * guessed from a path.
 */
export function nativeViolations(sources, cwd = process.cwd(), manifest) {
  const found = [];
  for (const source of sources) {
    if (!source.nativeProperty) continue;
    if (!source.nativeObject) {
      found.push({
        file: source.file,
        rule: 'native-object-missing',
        text: '"failures.nativeProperty" is declared but "native.object" is not',
      });
      continue;
    }
    const rows = drawingRows(source.file, cwd, manifest);
    if (rows.length === 0) {
      found.push({
        file: source.file,
        rule: 'native-drawer-missing',
        text: `"failures.nativeProperty" is declared but no parity row names the Kotlin file that draws it`,
      });
      continue;
    }
    const read = `${source.nativeObject}.${source.nativeProperty}`;
    const drawers = rows.map((row) => row.native.component);
    const drawn = drawers.some((component) => {
      try {
        return readFileSync(resolve(cwd, component), 'utf8').includes(read);
      } catch {
        return false;
      }
    });
    if (!drawn) {
      found.push({
        file: source.file,
        rule: 'native-map-unread',
        text: `"failures.nativeProperty" is ${read}, which ${drawers.join(', ')} does not read`,
      });
    }
  }
  return found;
}

export function main({ cwd = process.cwd(), log = console.log } = {}) {
  const sources = mappedSources(cwd);
  let failed = 0;

  for (const source of sources) {
    if (!source.route) {
      log(`${source.file}: "failures.route" is required`);
      failed = 1;
      continue;
    }
    let text;
    try {
      text = readFileSync(resolve(cwd, source.route), 'utf8');
    } catch {
      log(`${source.file}: "failures.route" names ${source.route}, which does not exist`);
      failed = 1;
      continue;
    }
    for (const { line, rule, text: excerpt } of routeViolations(text)) {
      log(`${source.route}:${line}: ${rule}: ${excerpt.slice(0, 120)}`);
      failed = 1;
    }
  }

  for (const { file, code } of unproducedCodes(sources, backendText(cwd))) {
    log(`${file}: code "${code}" is mapped to a sentence no backend file produces`);
    failed = 1;
  }

  for (const { file, rule, text } of nativeViolations(sources, cwd)) {
    log(`${file}: ${rule}: ${text}`);
    failed = 1;
  }

  if (failed === 0) {
    log(
      'Every mapped 4xx carries a code, every mapped code has a route, and every native map is drawn.'
    );
    return 0;
  }

  log('');
  log('A 4xx a screen can act on answers `{ success: false, code, error }`, and the');
  log("code is one the surface's copy source maps in `failures` (ADR-0279, #2477).");
  log('Where the app draws the surface, that map is generated into its copy object and');
  log('read by the Kotlin file itself (#2487).');
  return 1;
}

const invokedDirectly =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  process.exitCode = main();
}
