#!/usr/bin/env node
/**
 * The personal news digest's turn record (#2253, ADR-0079).
 *
 * One row per reader-night (`news_personal_digest_turns`) records what the
 * nightly queue claimed and what happened to it:
 *
 *   claimed → generated (published) | skipped | failed (with last_error)
 *
 * The prepare step claims; only a successful publish marks generated, and a
 * deliberate skip marks skipped. A failed, rejected or timed-out reader stays
 * `failed`/`claimed` and is retried first on the next load, and the run summary
 * lists every turn still unfinished for the night.
 *
 * CLI used by the workflow:
 *   node scripts/news/personal-digest-turns.mjs fail --user <uuid> --date <date> --error <message>
 *   node scripts/news/personal-digest-turns.mjs summary --date <date>
 */

const FETCH_TIMEOUT_MS = 20_000;
const COMPLETED_STATES = new Set(['generated', 'skipped']);
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function readConfig(env = process.env) {
  const url = env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
  return { url: url.replace(/\/+$/, ''), key };
}

function assertDate(digestDate) {
  if (!DATE_PATTERN.test(String(digestDate ?? ''))) {
    throw new Error(`digestDate must be YYYY-MM-DD, got ${String(digestDate)}`);
  }
}

/**
 * Claims a turn for one reader and digest day. The RPC increments `attempts`
 * when the same reader-date turn is claimed again, so a retry is visible.
 */
export async function claimTurn(config, { userId, digestDate }) {
  if (!userId) throw new Error('userId is required');
  assertDate(digestDate);

  const response = await fetch(`${config.url}/rest/v1/rpc/claim_news_personal_digest_turn`, {
    method: 'POST',
    headers: {
      apikey: config.key,
      'content-type': 'application/json',
    },
    // The caller is the operator-run digest workflow; both values come from its
    // validated manifest and env, never from an HTTP request.
    // codeql[js/file-access-to-http]
    body: JSON.stringify({ p_user_id: userId, p_digest_date: digestDate }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`claiming the turn for ${userId} failed: HTTP ${response.status}`);
  }
}

/**
 * Moves a claimed turn to a terminal state. Only `generated` (after a
 * successful publish) and `skipped` (a deliberate skip) set `completed_at`;
 * `failed` keeps the reader unfinished and records why.
 */
export async function completeTurn(
  config,
  { userId, digestDate, state, error = null, now = new Date() }
) {
  if (!userId) throw new Error('userId is required');
  assertDate(digestDate);
  if (!['generated', 'skipped', 'failed'].includes(state)) {
    throw new Error(`cannot complete a turn as ${String(state)}`);
  }

  const completed = COMPLETED_STATES.has(state);
  const body = {
    state,
    completed_at: completed ? now.toISOString() : null,
    last_error: state === 'failed' ? String(error ?? 'failed').slice(0, 1000) : null,
    updated_at: now.toISOString(),
  };

  const response = await fetch(
    // The caller is the operator-run digest workflow; userId is a Supabase uuid
    // and digestDate passed the YYYY-MM-DD check above.
    // codeql[js/file-access-to-http]
    `${config.url}/rest/v1/news_personal_digest_turns?user_id=eq.${encodeURIComponent(userId)}&digest_date=eq.${encodeURIComponent(digestDate)}`,
    {
      method: 'PATCH',
      headers: {
        apikey: config.key,
        'content-type': 'application/json',
        prefer: 'return=minimal',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    }
  );

  if (!response.ok) {
    throw new Error(`recording ${state} for ${userId} failed: HTTP ${response.status}`);
  }
}

/**
 * Every turn for the digest day that was claimed but never confirmed
 * (`completed_at is null`): claimed leftovers and failed attempts alike.
 */
export async function listUnfinishedTurns(config, digestDate) {
  assertDate(digestDate);
  const endpoint =
    `${config.url}/rest/v1/news_personal_digest_turns` +
    `?select=user_id,state,claimed_at,attempts,last_error` +
    `&digest_date=eq.${encodeURIComponent(digestDate)}` +
    `&completed_at=is.null` +
    `&order=claimed_at.asc,user_id.asc`;

  const response = await fetch(endpoint, {
    headers: { apikey: config.key },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`listing unfinished personal digest turns failed: HTTP ${response.status}`);
  }

  const rows = await response.json();
  return (Array.isArray(rows) ? rows : []).map((row) => ({
    userId: String(row.user_id ?? ''),
    state: String(row.state ?? ''),
    claimedAt: String(row.claimed_at ?? ''),
    attempts: Number(row.attempts ?? 0),
    lastError: row.last_error == null ? null : String(row.last_error),
  }));
}

function escapeCell(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ');
}

async function printSummary(config, digestDate) {
  const rows = await listUnfinishedTurns(config, digestDate);
  const lines = ['', '### Personal digests claimed but unfinished', ''];

  if (rows.length === 0) {
    lines.push(`No claimed-but-unfinished personal digests for ${digestDate}.`);
  } else {
    lines.push('| Reader | State | Attempts | Claimed at | Last error |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const row of rows) {
      lines.push(
        `| ${escapeCell(row.userId)} | ${escapeCell(row.state)} | ${row.attempts} | ${escapeCell(
          row.claimedAt
        )} | ${escapeCell(row.lastError ?? '')} |`
      );
    }
  }

  lines.push('');
  process.stdout.write(`${lines.join('\n')}\n`);
}

function parseCli(argv) {
  const [command = '', ...rest] = argv;
  const options = { command, user: '', date: '', error: '' };

  for (let index = 0; index < rest.length; index += 1) {
    const flag = rest[index];
    const value = rest[index + 1];
    if (value === undefined) continue;
    if (flag === '--user') options.user = value;
    else if (flag === '--date') options.date = value;
    else if (flag === '--error') options.error = value;
    else continue;
    index += 1;
  }

  return options;
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseCli(argv);
  const config = readConfig();

  if (options.command === 'fail') {
    if (!options.user) throw new Error('--user is required');
    assertDate(options.date);
    await completeTurn(config, {
      userId: options.user,
      digestDate: options.date,
      state: 'failed',
      error: options.error || 'the digest failed',
    });
    console.log(`Recorded failed turn for ${options.user} on ${options.date}`);
    return;
  }

  if (options.command === 'summary') {
    assertDate(options.date);
    await printSummary(config, options.date);
    return;
  }

  throw new Error(
    'usage: personal-digest-turns.mjs fail --user <uuid> --date <YYYY-MM-DD> --error <message> | summary --date <YYYY-MM-DD>'
  );
}

const invokedDirectly =
  process.argv[1] !== undefined && /(^|[\\/])personal-digest-turns\.mjs$/.test(process.argv[1]);

if (invokedDirectly) {
  main().catch((error) => {
    console.error(
      `personal-digest-turns failed: ${error instanceof Error ? error.message : error}`
    );
    process.exitCode = 1;
  });
}
