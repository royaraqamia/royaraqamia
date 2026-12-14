/**
 * The app target's graph rules (#2503).
 *
 * The bundled document is not a server: it has no request, no cookie jar, no
 * RSC payload and no Server Action. An entry that reaches one of those compiles
 * here and fails on the phone — or worse, ships a component that silently paints
 * nothing — so the reachable graph is refused before the APK is built.
 *
 * The rules are deliberately about what the module *is*, not about style:
 * importing the backend layer, `next/headers`, `next/server` or `next/cache`,
 * declaring `'use server'`, reading cookies or headers, and reading
 * `searchParams` are each a server door. `next/link`, `next/navigation` and
 * `next/image` are client-safe and stay allowed.
 */

import path from 'node:path';
import { readFileSync } from 'node:fs';

/** Bare specifiers that only exist inside a server render. */
export const SERVER_ONLY_SPECIFIERS = [
  'server-only',
  'next/headers',
  'next/server',
  'next/cache',
  'next/og',
];

/**
 * Path prefixes that belong to the server side of this repository.
 *
 * `backend/` is always a door: it is the layer that reads the database and the
 * request. `app/` is not decided by its path — a module there is a server
 * component unless it declares `'use client'`, and the walker reads that
 * declaration (see {@link isAppServerModule}). Phase 3 could keep the prefix
 * absolute because it only imported `frontend/ui/**`; the member surfaces of
 * phase 4 share their views with pages whose client components already live
 * under `app/`, and a client module is not a server door (#2506).
 */
export const SERVER_ONLY_PREFIXES = ['backend/'];

/**
 * Generated build constants (version strings) that a server module and a client
 * module both read. They are values written by a script, not the backend layer:
 * importing one loads no database, no secret and no request.
 */
export const GENERATED_CONSTANTS = [
  'backend/config/generated/app-version',
  'backend/config/generated/asset-version',
];

export const RULES = {
  serverAction: 'server-action',
  serverModule: 'server-only-module',
  cookieRead: 'cookie-read',
  searchParams: 'search-params',
};

const SCRIPT_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs']);

/**
 * Removes comments, string bodies and JSX text, so a word in prose or in a
 * label cannot be mistaken for a read. It is not a parser; it is a filter that
 * makes a false positive require a deliberate construct.
 */
export function stripProse(source) {
  let out = '';
  let index = 0;
  let quote = null;

  while (index < source.length) {
    const char = source[index];
    const next = source[index + 1];

    if (quote !== null) {
      if (char === '\\') {
        out += '  ';
        index += 2;
        continue;
      }
      if (char === quote) quote = null;
      out += char === '\n' ? '\n' : ' ';
      index += 1;
      continue;
    }

    if (char === '/' && next === '/') {
      while (index < source.length && source[index] !== '\n') {
        out += ' ';
        index += 1;
      }
      continue;
    }
    if (char === '/' && next === '*') {
      index += 2;
      while (index < source.length && !(source[index] === '*' && source[index + 1] === '/')) {
        out += source[index] === '\n' ? '\n' : ' ';
        index += 1;
      }
      out += '  ';
      index += 2;
      continue;
    }
    if (char === '"' || char === "'" || char === '`') {
      quote = char;
      out += ' ';
      index += 1;
      continue;
    }

    out += char;
    index += 1;
  }

  return out;
}

/** Every module specifier the file imports or re-exports, static or dynamic. */
export function importsOf(source) {
  const specifiers = new Set();
  const patterns = [
    /\bimport\s+(?:type\s+)?(?:[\w$*{},\s]+?\s+from\s+)?['"]([^'"]+)['"]/g,
    /\bexport\s+(?:type\s+)?[\w$*{},\s]+?\s+from\s+['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      if (match[1]) specifiers.add(match[1]);
    }
  }
  return [...specifiers];
}

function isServerAction(source) {
  const withoutComments = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^(?:\s*\/\/[^\n]*\n)+/, '')
    .trimStart();
  return /^['"]use server['"]/.test(withoutComments);
}

/** A stylesheet carries no runtime: `app/<surface>/app.css` is not a server door. */
function isStylesheet(specifier) {
  return /\.css$/.test(specifier);
}

/**
 * Whether a module under `app/` is the server side of the App Router.
 *
 * A `.tsx` file there is a server component unless its first statement is the
 * `'use client'` directive: Next compiles it for the request, so a bundle that
 * imported it would carry a door. A `.ts` file holds no JSX and no component —
 * a copy table, a reducer, a constants module — and its own imports are still
 * walked, so a server module it reached would be refused at that hop. A `.tsx`
 * that declares the directive is a client module wherever it sits; the walker
 * descends into it and checks everything it imports.
 */
export function isAppServerModule(file, source) {
  if (!file.startsWith('app/')) return false;
  if (!file.endsWith('.tsx')) return false;
  const withoutComments = (source ?? '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^(?:\s*\/\/[^\n]*\n)+/, '')
    .trimStart();
  return !/^['"]use client['"]/.test(withoutComments);
}

/**
 * Whether a module reads the server's `searchParams` prop (#2504).
 *
 * Three shapes put the word in a module, and only one of them is a request the
 * bundled document cannot make:
 *
 * - `searchParams:` is a typed prop — the page passing the server's answer in,
 *   which the document has none of, so it is refused even beside the hook;
 * - `const searchParams = useSearchParams()` is the client hook the app target's
 *   shim answers, and every later bare use of it (`searchParams.get('q')`,
 *   `new URLSearchParams(searchParams.toString())`) belongs to that local;
 * - `url.searchParams` is the URL API's own, never the server's.
 *
 * A page that destructures `{ searchParams }` and never calls the hook is the
 * door this rule exists to catch.
 */
function readsServerSearchParams(prose) {
  if (/\bsearchParams\s*:/.test(prose)) return true;
  if (/\buseSearchParams\s*\(/.test(prose)) return false;
  return /(^|[^.\w])searchParams\b/.test(prose);
}

/**
 * What is wrong with one module on its own, before its importers are walked.
 * `file` is repository-relative and POSIX-separated.
 */
export function violationsOf(file, source) {
  const found = [];
  const prose = stripProse(source);

  if (isServerAction(source)) {
    found.push({ rule: RULES.serverAction, file, detail: "declares 'use server'" });
  }

  for (const specifier of importsOf(source)) {
    if (SERVER_ONLY_SPECIFIERS.includes(specifier)) {
      found.push({ rule: RULES.serverModule, file, detail: `imports ${specifier}` });
      continue;
    }
    const normalized = specifier.replace(/^@\//, '').replace(/\.(?:ts|tsx|js|jsx|mjs)$/, '');
    if (
      !isStylesheet(specifier) &&
      !GENERATED_CONSTANTS.includes(normalized) &&
      SERVER_ONLY_PREFIXES.some((prefix) => normalized.startsWith(prefix))
    ) {
      found.push({ rule: RULES.serverModule, file, detail: `imports ${specifier}` });
    }
  }

  if (/\b(?:cookies|headers|draftMode)\s*\(/.test(prose)) {
    found.push({ rule: RULES.cookieRead, file, detail: 'reads cookies, headers or draft mode' });
  }

  if (readsServerSearchParams(prose)) {
    found.push({ rule: RULES.searchParams, file, detail: 'reads searchParams' });
  }

  return found;
}

function resolveSpecifier(specifier, fromFile, root) {
  if (specifier.startsWith('@/')) return path.join(root, specifier.slice(2));
  if (specifier.startsWith('.'))
    return path.resolve(path.dirname(path.join(root, fromFile)), specifier);
  return null;
}

/** The files a specifier may name: itself, itself plus an extension, or its `index`. */
export function resolutionCandidates(candidate) {
  if (SCRIPT_EXTENSIONS.has(path.extname(candidate))) return [candidate];
  const candidates = [candidate];
  for (const extension of SCRIPT_EXTENSIONS) candidates.push(`${candidate}${extension}`);
  for (const extension of SCRIPT_EXTENSIONS) {
    candidates.push(path.join(candidate, `index${extension}`));
  }
  return candidates;
}

/**
 * Walks the import graph of the given entry modules and returns every file it
 * reaches with the violation that brought it in.
 *
 * `read` returns a file's source or `null`; `exists` says whether a resolved
 * path is a file. Both are injected so the gate's tests describe a tree.
 */
export function walkNativeGraph({ entries, root, read, exists }) {
  const visited = new Set();
  const violations = [];
  const queue = entries.map((entry) => ({ file: entry, chain: [] }));

  while (queue.length > 0) {
    const { file, chain } = queue.shift();
    if (visited.has(file)) continue;
    visited.add(file);

    const source = read(file);
    if (source === null) continue;

    for (const violation of violationsOf(file, source)) {
      violations.push({ ...violation, chain: [...chain, file] });
    }

    for (const specifier of importsOf(source)) {
      const resolved = resolveSpecifier(specifier, file, root);
      if (resolved === null) continue;
      const relative = resolutionCandidates(resolved)
        .map((candidate) => path.relative(root, candidate).split(path.sep).join('/'))
        .find((candidate) => exists(candidate));
      if (relative === undefined) continue;
      // A stylesheet is a document, not a module: it is compiled by the CSS
      // pipeline and runs no code, so `app/<surface>/app.css` is not a door.
      if (isStylesheet(relative)) continue;
      // A relative import can reach the server side without ever spelling it:
      // `../../app/page` and `../../backend/db` are the same door as `@/app/`
      // and `@/backend/`, so the resolved path is what the rule reads here.
      if (
        !GENERATED_CONSTANTS.includes(relative.replace(/\.(?:ts|tsx|js|jsx|mjs)$/, '')) &&
        (SERVER_ONLY_PREFIXES.some((prefix) => relative.startsWith(prefix)) ||
          isAppServerModule(relative, read(relative)))
      ) {
        violations.push({
          rule: RULES.serverModule,
          file,
          detail: `imports ${specifier} (resolves to ${relative})`,
          chain: [...chain, file],
        });
        continue;
      }
      queue.push({ file: relative, chain: [...chain, file] });
    }
  }

  return { files: [...visited], violations };
}

/** The `<script type="module" src>` files an entry document loads. */
export function entryModulesOf(html) {
  return [...html.matchAll(/<script[^>]*\ssrc=["']([^"']+)["'][^>]*>/g)]
    .map((match) => match[1])
    .filter((src) => typeof src === 'string' && !/^[a-z]+:/i.test(src))
    .map((src) => src.replace(/^\.\//, ''));
}

/**
 * The real tree: one entry list per document in the manifest, each with the
 * modules its `index.html` loads.
 */
export function readNativeEntries({ root, manifest }) {
  const fsRead = (file) => {
    try {
      return readFileSync(path.join(root, file), 'utf8');
    } catch {
      return null;
    }
  };
  const exists = (file) => {
    try {
      readFileSync(path.join(root, file));
      return true;
    } catch {
      return false;
    }
  };

  const entries = [];
  for (const document of manifest.documents) {
    const htmlFile = `app-native/entries/${document.entry}/index.html`;
    const html = fsRead(htmlFile);
    if (html === null) continue;
    for (const module of entryModulesOf(html)) {
      entries.push(`app-native/entries/${document.entry}/${module}`);
    }
  }
  return { entries, read: fsRead, exists };
}
