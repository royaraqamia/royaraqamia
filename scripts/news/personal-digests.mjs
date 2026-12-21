#!/usr/bin/env node
/**
 * Prepares one prompt per reader who asked for a digest of their own.
 *
 * ADR-0079: the personal digest is the *same* fetched candidate list, narrowed
 * to the sources the reader kept. ADR-0106 adds one thing: the feeds that only
 * this reader holds (`news_user_sources`) are candidates for them and for nobody
 * else, and the shared list never contains them.
 *
 *   node scripts/news/personal-digests.mjs --candidates .news/candidates.json --out .news/personal
 *
 * Output, per reader:
 *   <out>/<user-id>/candidates.json  the narrowed candidate list
 *   <out>/<user-id>/prompt.txt       the editor prompt for that list
 * and one <out>/manifest.json the workflow loops over.
 *
 * A reader with no selection and no private source, or with fewer than
 * MIN_CANDIDATES usable stories, is skipped and named in the summary: publishing
 * a nearly empty digest would be worse than leaving them on the shared one.
 *
 * Queue (#2253): each reader-night is a turn in
 * `news_personal_digest_turns`, claimed here before any prompt is written and
 * completed only after the workflow publishes the digest (state `generated`)
 * or deliberately skips it (`skipped`). `loadReaders` reads the queue view
 * `news_personal_digest_queue`, which orders failed turns first, then claimed
 * leftovers, then never-served readers, then the oldest confirmed completion.
 * A failed or cut-off reader is therefore not stamped as served and is retried
 * at the front of the next run.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { buildPrompt } from './build-prompt.mjs';
import { claimTurn, completeTurn } from './personal-digest-turns.mjs';

const MIN_CANDIDATES = 3;
const TARGET_STORIES = 8;
const MAX_STORIES = 12;
const DEFAULT_LIMIT = 20;
const FETCH_TIMEOUT_MS = 20_000;

/** The PostgREST order the queue view declares for this workflow. */
export const QUEUE_ORDER =
  'queue_rank.asc,completed_at.asc.nullsfirst,claimed_at.asc.nullsfirst,updated_at.asc';

function parseArgs(argv) {
  const options = {
    candidates: resolve('.news', 'candidates.json'),
    out: resolve('.news', 'personal'),
    limit: DEFAULT_LIMIT,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (!value) continue;
    if (flag === '--candidates') options.candidates = resolve(value);
    else if (flag === '--out') options.out = resolve(value);
    else if (flag === '--limit') options.limit = Math.max(1, Number(value) || DEFAULT_LIMIT);
    else continue;
    index += 1;
  }

  return options;
}

function readConfig(env = process.env) {
  const url = env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
  return { url: url.replace(/\/+$/, ''), key };
}

/**
 * Readers who opted in, in queue order: failed turns first, then claimed
 * leftovers from a cut-off run, then never-served readers, then the oldest
 * confirmed completion (`generated` or `skipped`). `updated_at` breaks ties so
 * a busy week still reaches everyone instead of spending every run on the same
 * first twenty.
 *
 * The ordering lives in the view and the request URL below so the database
 * applies `limit` after it. Exported for the test.
 */
export async function loadReaders(config, limit) {
  const endpoint =
    `${config.url}/rest/v1/news_personal_digest_queue` +
    `?select=user_id,source_ids,state,queue_rank,claimed_at,completed_at,attempts,last_error,updated_at` +
    `&order=${QUEUE_ORDER}` +
    `&limit=${limit}`;

  const response = await fetch(endpoint, {
    headers: { apikey: config.key },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`reading news preferences failed: HTTP ${response.status}`);
  }

  const rows = await response.json();
  return (Array.isArray(rows) ? rows : []).map((row) => ({
    userId: String(row.user_id ?? ''),
    sourceIds: Array.isArray(row.source_ids) ? row.source_ids.map(String) : [],
    state: row.state == null ? 'never' : String(row.state),
    completedAt: row.completed_at == null ? null : String(row.completed_at),
  }));
}

/**
 * Exported for the test: which candidates a reader's selection leaves, and
 * whether that is enough to ask the model for a digest at all.
 */
export function narrowCandidates(items, sourceIds) {
  const wanted = new Set(sourceIds);
  return items.filter((item) => wanted.has(item.sourceId));
}

/**
 * One reader's candidate list: the shared digest narrowed to what they kept,
 * plus the feeds only they hold (ADR-0106).
 *
 * A reader with no selection means "every shared source", exactly as before. The
 * private items are merged after, deduplicated by URL — a feed that is both in
 * the catalogue and in their own list is one story, and the catalogue's copy is
 * the one every other reader sees.
 */
export function readerCandidates({ shared, privateItems = [], userId, sourceIds }) {
  const selected = sourceIds.length > 0 ? narrowCandidates(shared, sourceIds) : [...shared];
  const seen = new Set(selected.map((item) => item.url));

  for (const item of privateItems) {
    if (item.userId !== userId || seen.has(item.url)) continue;
    seen.add(item.url);
    selected.push(item);
  }

  return selected;
}

export async function preparePersonalDigests({
  readers,
  candidates,
  out,
  limit = DEFAULT_LIMIT,
  log = console.log,
  onClaim = async () => {},
  onFinished = async () => {},
}) {
  const users = [];
  const skipped = [];
  const privateItems = Array.isArray(candidates.privateItems) ? candidates.privateItems : [];

  for (const reader of readers.slice(0, limit)) {
    try {
      await onClaim(reader.userId);
    } catch (error) {
      log(`  could not claim ${reader.userId}: ${errorMessage(error)}`);
      continue;
    }

    try {
      const prepared = await prepareOne(reader);
      if (!prepared) {
        await outcome(reader.userId, 'skipped');
      }
    } catch (error) {
      const message = errorMessage(error);
      log(`  failed to prepare ${reader.userId}: ${message}`);
      await outcome(reader.userId, 'failed', message);
    }
  }

  async function outcome(userId, state, error = null) {
    try {
      await onFinished(userId, state, error);
    } catch (error) {
      log(`  could not record ${state} for ${userId}: ${errorMessage(error)}`);
    }
  }

  async function prepareOne(reader) {
    const mine = privateItems.filter((item) => item.userId === reader.userId);

    if (reader.sourceIds.length === 0 && mine.length === 0) {
      // "Everything" is the shared digest; a personal one would be a duplicate
      // of it. A reader with a private source is the exception: nothing else
      // would ever show it.
      skipped.push({ userId: reader.userId, reason: 'no selection' });
      return false;
    }

    const items = readerCandidates({
      shared: candidates.items,
      privateItems,
      userId: reader.userId,
      sourceIds: reader.sourceIds,
    });
    if (items.length < MIN_CANDIDATES) {
      skipped.push({ userId: reader.userId, reason: `only ${items.length} candidate(s)` });
      return false;
    }

    // The reader's own feeds lead the list they are read from (ADR-0106): the
    // shared candidates outnumber them ten to one, and a model reads a long list
    // in order. The prompt's own-source rule is what reserves the slots; this is
    // what makes those slots the first thing it sees.
    const ownSourceIds = [...new Set(mine.map((item) => item.sourceId))];
    const own = new Set(ownSourceIds);
    const ordered = [
      ...items.filter((item) => own.has(item.sourceId)),
      ...items.filter((item) => !own.has(item.sourceId)),
    ];

    const narrowed = { ...candidates, items: ordered };
    const prompt = buildPrompt(narrowed, {
      minStories: MIN_CANDIDATES,
      targetStories: TARGET_STORIES,
      maxStories: MAX_STORIES,
      personal: true,
      ownSourceIds,
    });

    const directory = join(out, reader.userId);
    await mkdir(directory, { recursive: true });
    await writeFile(
      join(directory, 'candidates.json'),
      `${JSON.stringify(narrowed, null, 2)}\n`,
      'utf8'
    );
    await writeFile(join(directory, 'prompt.txt'), prompt, 'utf8');

    users.push({
      userId: reader.userId,
      candidateCount: items.length,
      sourceCount: reader.sourceIds.length + mine.length,
      directory,
    });
    return true;
  }

  const manifest = { digestDate: candidates.digestDate, users, skipped };
  await mkdir(out, { recursive: true });
  await writeFile(join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  for (const skip of skipped) log(`  skipped ${skip.userId}: ${skip.reason}`);
  log(`Prepared ${users.length} personal digest prompt(s) for ${candidates.digestDate}`);

  return manifest;
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const candidates = JSON.parse(await readFile(options.candidates, 'utf8'));
  if (!Array.isArray(candidates.items) || candidates.items.length === 0) {
    throw new Error(`${options.candidates} has no items`);
  }

  const config = readConfig();
  const readers = await loadReaders(config, options.limit);
  await preparePersonalDigests({
    readers,
    candidates,
    out: resolve(options.out),
    limit: options.limit,
    onClaim: async (userId) => {
      await claimTurn(config, { userId, digestDate: candidates.digestDate });
    },
    onFinished: async (userId, state, error) => {
      await completeTurn(config, {
        userId,
        digestDate: candidates.digestDate,
        state,
        error,
      });
    },
  });
}

const invokedDirectly =
  process.argv[1] !== undefined && resolve(process.argv[1]).endsWith('personal-digests.mjs');

if (invokedDirectly) {
  main().catch((error) => {
    console.error(`personal-digests failed: ${errorMessage(error)}`);
    process.exitCode = 1;
  });
}
