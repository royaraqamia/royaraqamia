/**
 * One copy source, two clients (#647, ADR-0098).
 *
 * Arabic writes a word's combining marks in two orders — fatha/damma/kasra then
 * shadda, or shadda then the vowel. They render identically and compare unequal,
 * so a label retyped into Kotlin is a label that fails an exact-text test later
 * while looking right on a device. The plan card used to carry that hazard as a
 * comment ("copied from the site, byte for byte"); this script makes it a fact
 * instead.
 *
 * Each `shared/copy/<surface>.json` names the files it is generated into and the
 * words themselves. Most sources feed the site and the app; one may also — or
 * instead — feed the server when the words are delivered rather than drawn. It
 * emits
 *
 *   - the site's module, a frozen object the component imports;
 *   - the app's object, one `const val` per string.
 *
 * Every output is committed, so a pull request that edits a string without
 * regenerating fails CI (`npm run check:copy`), and `npm run check:parity` fails
 * a string the reference component does not render.
 *
 * Usage:
 *
 *   node scripts/generate-copy.mjs            # write every output
 *   node scripts/generate-copy.mjs --check    # fail if they are stale
 */
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { format, resolveConfig } from 'prettier';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const SOURCE_DIR = 'shared/copy';

/** `planFree` -> `PLAN_FREE`, the app's name for the same string. */
export function constantName(key) {
  return key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase();
}

/** `{date}` -> `['date']`, in the order the sentence uses them. */
export function placeholders(value) {
  return [...value.matchAll(/\{([a-z][a-zA-Z0-9]*)\}/g)].map((match) => match[1]);
}

/**
 * Reject a source the emitters would otherwise render as `undefined`, and reject
 * a string that reads as copy but is one client's mistake: an empty label, a
 * quote that would end a Kotlin literal, or a placeholder with no closing brace.
 */
export function validate(source, file = SOURCE_DIR) {
  const errors = [];
  const where = `${file}`;

  for (const field of ['surface', 'component']) {
    if (typeof source[field] !== 'string' || source[field].length === 0) {
      errors.push(`${where}: no "${field}"`);
    }
  }
  // A source is written for at least one client. Most name both screens; a
  // refusal a database trigger raises also names the server (#1805), and a
  // sentence delivered as data — the budget alert (#2332) — names only the
  // server, because neither screen draws it as furniture.
  const clients = ['web', 'native', 'server'].filter((client) => source[client] !== undefined);
  if (clients.length === 0) {
    errors.push(`${where}: needs a "web", "native" or "server" client`);
  }
  for (const client of ['web', 'native']) {
    if (source[client] === undefined) continue;
    const entry = source[client];
    if (!entry || typeof entry.file !== 'string' || entry.file.length === 0) {
      errors.push(`${where}: "${client}.file" is required`);
    }
  }
  if (
    source.web !== undefined &&
    (typeof source.web?.export !== 'string' || !/^[A-Z][A-Z0-9_]*$/.test(source.web?.export ?? ''))
  ) {
    errors.push(`${where}: "web.export" must be an UPPER_SNAKE identifier`);
  }
  // A third client is optional: most copy is read only by the two screens. A
  // refusal a database trigger raises is also read by the server (#1805), and
  // its words must come from here rather than a hand-typed table there.
  if (source.server !== undefined) {
    const entry = source.server;
    if (!entry || typeof entry.file !== 'string' || entry.file.length === 0) {
      errors.push(`${where}: "server.file" is required`);
    }
    if (typeof entry?.export !== 'string' || !/^[A-Z][A-Z0-9_]*$/.test(entry?.export ?? '')) {
      errors.push(`${where}: "server.export" must be an UPPER_SNAKE identifier`);
    }
    // A server reader may want the identity-keyed view of `kind*` strings too
    // (#1789): `kindLink` -> `link`, so it cannot retype a mapping in code.
    if (entry?.kindMapExport !== undefined && !/^[A-Z][A-Z0-9_]*$/.test(entry.kindMapExport)) {
      errors.push(`${where}: "server.kindMapExport" must be an UPPER_SNAKE identifier`);
    }
  }
  if (
    source.native !== undefined &&
    (typeof source.native?.object !== 'string' ||
      !/^[A-Z][A-Za-z0-9]*$/.test(source.native?.object ?? ''))
  ) {
    errors.push(`${where}: "native.object" must be a Kotlin object name`);
  }

  const strings = source.strings ?? {};
  const keys = Object.keys(strings);
  if (keys.length === 0) {
    errors.push(`${where}: "strings" is empty`);
  }

  for (const key of keys) {
    if (!/^[a-z][a-zA-Z0-9]*$/.test(key)) {
      errors.push(`${where}: "${key}" is not a camelCase key`);
    }
    const value = strings[key];
    if (typeof value !== 'string' || value.trim().length === 0) {
      errors.push(`${where}: "${key}" is empty`);
      continue;
    }
    const opens = (value.match(/\{/g) ?? []).length;
    const closes = (value.match(/\}/g) ?? []).length;
    if (opens !== closes) {
      errors.push(`${where}: "${key}" has an unbalanced "{" or "}"`);
    }
    if (/["\\$\n]/.test(value.replace(/\{[a-z][a-zA-Z0-9]*\}/g, ''))) {
      errors.push(
        `${where}: "${key}" must be one line with no quote, backslash or dollar sign ` +
          '(a placeholder is `{name}`, and both emitters would need escaping otherwise)'
      );
    }
  }

  errors.push(...formatErrors(source.formats, where));
  errors.push(...failureErrors(source.failures, strings, where));

  return errors;
}

/**
 * The code-to-sentence table of ADR 0279 (#2477): a failure the screen can act
 * on carries a machine code, and the source says which sentence that code draws.
 *
 * A sentence here is a key of `strings`, never a literal: one sentence has one
 * spelling, and a code that named a key the source does not have would render
 * `undefined` at the moment a member is refused.
 */
export function failureErrors(failures, strings, where) {
  if (failures === undefined) return [];
  if (!failures || typeof failures !== 'object' || Array.isArray(failures)) {
    return [`${where}: "failures" must be an object`];
  }
  const errors = [];
  if (!/^[A-Z][A-Z0-9_]*$/.test(failures.webExport ?? '')) {
    errors.push(`${where}: "failures.webExport" must be an UPPER_SNAKE identifier`);
  }
  if (
    failures.nativeProperty !== undefined &&
    !/^[A-Z][A-Z0-9_]*$/.test(failures.nativeProperty ?? '')
  ) {
    errors.push(`${where}: "failures.nativeProperty" must be an UPPER_SNAKE identifier`);
  }
  if (typeof failures.route !== 'string' || !failures.route.startsWith('backend/')) {
    errors.push(`${where}: "failures.route" must be a backend controller path`);
  }
  if (!Array.isArray(failures.entries) || failures.entries.length === 0) {
    return [...errors, `${where}: "failures.entries" must be a non-empty array`];
  }
  const codes = new Set();
  failures.entries.forEach((row, index) => {
    const at = `${where}: failures.entries[${index}]`;
    if (!row || typeof row !== 'object') {
      errors.push(`${at} is not an object`);
      return;
    }
    if (!/^[a-z][a-z0-9_]*$/.test(row.code ?? '')) {
      errors.push(`${at}: "code" must be a lower_snake code`);
    } else if (codes.has(row.code)) {
      errors.push(`${at}: duplicate code "${row.code}"`);
    } else {
      codes.add(row.code);
    }
    if (typeof row.sentence !== 'string' || !(row.sentence in strings)) {
      errors.push(`${at}: "sentence" must name a key of "strings"`);
    }
  });
  return errors;
}

/**
 * An optional second table: names the detector and the contract give the same
 * thing, and the single label both clients print for it. Unlike `strings` this
 * is keyed by two vocabularies on purpose, but the mapping lives in one row of
 * one source, so adding a format cannot leave one client's word behind.
 */
export function formatErrors(formats, where) {
  if (formats === undefined) return [];
  const errors = [];
  if (!formats || typeof formats !== 'object' || Array.isArray(formats)) {
    return [`${where}: "formats" must be an object`];
  }
  for (const field of ['webExport', 'nativeProperty']) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(formats[field] ?? '')) {
      errors.push(`${where}: "formats.${field}" must be an UPPER_SNAKE identifier`);
    }
  }
  if (!Array.isArray(formats.entries) || formats.entries.length === 0) {
    return [...errors, `${where}: "formats.entries" must be a non-empty array`];
  }
  const detectors = new Set();
  const contracts = new Set();
  formats.entries.forEach((row, index) => {
    const at = `${where}: formats.entries[${index}]`;
    if (!row || typeof row !== 'object') {
      errors.push(`${at} is not an object`);
      return;
    }
    if (!/^[A-Z][A-Z0-9_]*$/.test(row.detector ?? '')) {
      errors.push(`${at}: "detector" must be an UPPER_SNAKE detector name`);
    } else if (detectors.has(row.detector)) {
      errors.push(`${at}: duplicate detector "${row.detector}"`);
    } else {
      detectors.add(row.detector);
    }
    if (!/^[a-z][a-z0-9_]*$/.test(row.contract ?? '')) {
      errors.push(`${at}: "contract" must be a lower_snake contract name`);
    } else if (contracts.has(row.contract)) {
      errors.push(`${at}: duplicate contract "${row.contract}"`);
    } else {
      contracts.add(row.contract);
    }
    if (typeof row.label !== 'string' || row.label.trim().length === 0) {
      errors.push(`${at}: "label" is empty`);
    } else if (/["\\$\n]/.test(row.label)) {
      errors.push(`${at}: "label" must be one line with no quote, backslash or dollar sign`);
    }
  });
  return errors;
}

/** The site's module: one frozen object, imported by name. */
export function renderWeb(source, where = `${SOURCE_DIR}/${source.component}.json`) {
  const { export: name, file } = source.web;
  const lines = [
    '// Generated by `npm run copy:generate` from',
    `// \`${where}\`. Do not edit: change the source`,
    '// and regenerate. `npm run check:copy` fails when this file is stale.',
    '',
    '/**',
    ` * The ${source.component} in the site's words (#647, ADR-0098). The app draws`,
    ' * the same strings from the same source, so a label cannot be right on one',
    ' * client and wrong on the other.',
    ' *',
    ' * A `{name}` is a placeholder the caller substitutes, not a format string.',
    ' */',
    `export const ${name} = {`,
  ];
  for (const [key, value] of Object.entries(source.strings)) {
    // Backslash first: escaping quotes ahead of it would let a value ending in
    // `\` swallow the closing quote of the generated string literal.
    lines.push(`  ${key}: '${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}',`);
  }
  lines.push('} as const;', '', `export type ${exportTypeName(name)} = typeof ${name};`, '');

  if (source.formats) {
    lines.push(
      '/**',
      " * The Scanner's format names (#1789, ADR-0098). One row in the source carries",
      " * the detector's name, the contract's name and the one label both clients print;",
      ' * either spelling resolves to the same word.',
      ' */',
      `export const ${source.formats.webExport}: Readonly<Record<string, string>> = {`
    );
    for (const { key, label } of formatEntries(source.formats)) {
      lines.push(`  ${key}: '${label.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}',`);
    }
    lines.push('};', '');
  }

  if (source.failures) {
    lines.push(
      '/**',
      ' * The refusal codes this surface can answer in its own words (#2477, ADR-0279).',
      ' * A route answers `{ success: false, code, error }`; the tab draws the sentence',
      ' * the code names here, so a reworded `error` on the wire reaches a log rather',
      ' * than a member. An unknown code falls back to that prose.',
      ' */',
      `export const ${source.failures.webExport}: Readonly<`,
      `  Record<string, keyof typeof ${name} | undefined>`,
      '> = {'
    );
    for (const { code, sentence } of source.failures.entries) {
      lines.push(`  ${code}: '${sentence}',`);
    }
    lines.push('};', '');
  }

  return { file, contents: lines.join('\n') };
}

/** The server's module: the same words, where the trigger's refusal is named. */
export function renderServer(source, where = `${SOURCE_DIR}/${source.component}.json`) {
  const { export: name, file, kindMapExport } = source.server;
  const lines = [
    '// Generated by `npm run copy:generate` from',
    `// \`${where}\`. Do not edit: change the source`,
    '// and regenerate. `npm run check:copy` fails when this file is stale.',
    '',
    '/**',
    ` * The ${source.component} in the server's words (#647, ADR-0098, #1805).`,
    ' * A refusal a trigger raises and a sentence the server delivers both read',
    ' * their words here, so the member never reads two versions of one statement.',
    ' *',
    ' * A `{name}` is a placeholder the caller substitutes, not a format string.',
    ' */',
    `export const ${name} = {`,
  ];
  for (const [key, value] of Object.entries(source.strings)) {
    lines.push(`  ${key}: '${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}',`);
  }
  lines.push('} as const;', '', `export type ${exportTypeName(name)} = typeof ${name};`, '');
  if (kindMapExport) {
    lines.push(
      '/**',
      ' * The kind words keyed by the identity a server row carries (#1789).',
      ' * Derived from the same strings above, not retyped here.',
      ' */',
      `export const ${kindMapExport}: Readonly<Record<string, string>> = {`
    );
    for (const [key, value] of Object.entries(source.strings)) {
      const identity = /^kind([A-Z].*)$/.exec(key)?.[1];
      if (!identity) continue;
      const kind = identity.charAt(0).toLowerCase() + identity.slice(1);
      lines.push(`  ${kind}: '${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}',`);
    }
    lines.push('};', '');
  }
  return { file, contents: lines.join('\n') };
}

/** One format becomes two keys: the name each client actually receives. */
export function formatEntries(formats) {
  return formats.entries.flatMap(({ detector, contract, label }) => [
    { key: detector, label },
    { key: contract, label },
  ]);
}

/** `PLAN_CARD_COPY` -> `PlanCardCopy`, the object's Kotlin name. */
function exportTypeName(name) {
  return `${name
    .toLowerCase()
    .replace(/_([a-z0-9])/g, (_, letter) => letter.toUpperCase())
    .replace(/^[a-z]/, (letter) => letter.toUpperCase())}Strings`;
}

/**
 * `.../kotlin/com/royaraqamia/app/shell/TabBarCopy.kt` -> `com.royaraqamia.app.shell`.
 *
 * The package is where the file is, not a constant: the plan card was the only
 * generated object when this script was written, and a second surface in another
 * package would otherwise have been emitted into `plans`.
 */
export function packageOf(file) {
  const parts = file.split('/');
  const kotlin = parts.lastIndexOf('kotlin');
  if (kotlin < 0 || kotlin === parts.length - 2) {
    throw new Error(`generate-copy: "${file}" is not under a Kotlin source root`);
  }
  return parts.slice(kotlin + 1, -1).join('.');
}

/** The app's object: the same words as constants the card reads. */
export function renderNative(source, where = `${SOURCE_DIR}/${source.component}.json`) {
  const { object, file } = source.native;
  const lines = [
    '// Generated by `npm run copy:generate` from',
    `// \`${where}\`. Do not edit: change the source`,
    '// and regenerate. `npm run check:copy` fails when this file is stale.',
    `package ${packageOf(file)}`,
    '',
    '/**',
    ` * The ${source.component} in the site's words (#647, ADR-0098). One source,`,
    ' * two clients: these constants come from the same file that writes the site',
    ` * module (\`${where}\`), so Arabic that renders`,
    ' * identically but compares unequal cannot drift between them.',
    ' *',
    ' * A `{name}` is a placeholder the card substitutes, not a format string.',
    ' */',
    `object ${object} {`,
  ];
  for (const [key, value] of Object.entries(source.strings)) {
    lines.push(`    const val ${constantName(key)} = "${value}"`);
  }
  if (source.formats) {
    lines.push(
      '',
      '    /**',
      "     * The Scanner's format names (#1789, ADR-0098): the detector's name and",
      "     * the contract's name both resolve to the one label in the source.",
      '     */',
      `    val ${source.formats.nativeProperty}: Map<String, String> =`,
      '        mapOf('
    );
    for (const { key, label } of formatEntries(source.formats)) {
      lines.push(`            "${key}" to "${label}",`);
    }
    lines.push('        )');
  }
  if (source.failures?.nativeProperty) {
    lines.push(
      '',
      '    /**',
      '     * The refusal codes this surface can answer in its own words (#2477,',
      '     * ADR-0279): the same table the site reads, so the two clients draw one',
      '     * sentence for one `code`. A code this table does not name falls back to',
      '     * the sentence the server carried. The values are the constants above,',
      '     * never a second spelling of the same Arabic.',
      '     */',
      `    val ${source.failures.nativeProperty}: Map<String, String> =`,
      '        mapOf('
    );
    for (const { code, sentence } of source.failures.entries) {
      lines.push(`            "${code}" to ${constantName(sentence)},`);
    }
    lines.push('        )');
  }
  lines.push('}', '');
  return { file, contents: lines.join('\n') };
}

/** Every copy source in the tree, keyed by repo-relative output path. */
export async function sources(root = ROOT) {
  const directory = path.join(root, SOURCE_DIR);
  const entries = (await readdir(directory)).filter((entry) => entry.endsWith('.json')).sort();
  return Promise.all(
    entries.map(async (entry) => ({
      file: `${SOURCE_DIR}/${entry}`,
      source: JSON.parse(await readFile(path.join(directory, entry), 'utf8')),
    }))
  );
}

/** Every output, keyed by repo-relative path, without touching the disk. */
export async function generate(root = ROOT) {
  const files = new Map();
  const errors = [];
  for (const { file, source } of await sources(root)) {
    errors.push(...validate(source, file));
    const outputs = [];
    if (source.web) outputs.push(renderWeb(source, file));
    if (source.native) outputs.push(renderNative(source, file));
    if (source.server) outputs.push(renderServer(source, file));
    for (const rendered of outputs) {
      // Every TypeScript module is Prettier's to lay out: `check:copy`
      // compares these bytes against a fresh render, and `format:check` compares the
      // same file against Prettier. Emitting the layout here is what keeps the two
      // from disagreeing — a long label used to wrap in Prettier and not in the
      // emitter, which left `main` failing `format:check` for a generated file.
      // The config is read by path rather than assumed: the API does not load it.
      files.set(
        rendered.file,
        rendered.file.endsWith('.ts')
          ? await format(rendered.contents, {
              ...((await resolveConfig(path.join(root, rendered.file))) ?? {}),
              filepath: path.join(root, rendered.file),
            })
          : rendered.contents
      );
    }
  }
  if (errors.length > 0) {
    throw new Error(errors.join('\n'));
  }
  return files;
}

async function main(argv) {
  const check = argv.includes('--check');
  const files = await generate();

  if (!check) {
    for (const [file, contents] of files) {
      const target = path.join(ROOT, file);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, contents, 'utf8');
    }
    return 0;
  }

  const stale = [];
  for (const [file, contents] of files) {
    let onDisk = null;
    try {
      onDisk = await readFile(path.join(ROOT, file), 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (onDisk !== contents) stale.push(file);
  }
  if (stale.length > 0) {
    process.stderr.write(
      `Generated copy is stale: ${stale.join(', ')}\n` +
        'Run `npm run copy:generate` and commit the result.\n'
    );
    return 1;
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = 1;
    }
  );
}
