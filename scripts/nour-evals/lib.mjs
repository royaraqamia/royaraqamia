/**
 * Shared pieces for the نور eval harness.
 *
 * Nothing here is a gate in CI yet — this is the measurement layer. Every call
 * goes to the same OpenAI-compatible gateway and model the product uses, with
 * the key read from the environment or an env file (never printed).
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import * as prettier from 'prettier';
import { behaviourLines } from '../../shared/contracts/agent-behaviour.mjs';
import { assistantIdentityBlock } from '../../shared/contracts/assistant-identity-block.mjs';
import {
  ANCHORS as SHARED_ANCHORS,
  AXIS_HELP as SHARED_AXIS_HELP,
  GLOBAL_BANNED as SHARED_GLOBAL_BANNED,
  detectLanguage as sharedDetectLanguage,
  dominantLanguage as sharedDominantLanguage,
  parseJudgeVerdict,
} from '../../shared/contracts/nour-quality.mjs';

const DEFAULT_BASE = 'https://opencode.ai/inference/go/openai/v1';
const DEFAULT_MODEL = 'deepseek-v4.1-flash';
const DEFAULT_JUDGE = 'claude-haiku-5-5';
const TIMEOUT_MS = 120_000;

/**
 * The system layers a model-layer case receives, in the turn's order: the
 * standing prompt, the member's identity block, then a pinned specialist body
 * when the case names one (ADR-0232 decision 3, ADR-0234 decision 6). Cases carry
 * the block as data so the eval can grade the persona before the content waves
 * author its catalogue entry (#2017).
 */
export function caseSystemMessages(testCase, system) {
  const messages = [{ role: 'system', content: system }];
  if (testCase.identity) {
    messages.push({ role: 'system', content: assistantIdentityBlock(testCase.identity) });
  }
  if (testCase.specialistBlock) {
    messages.push({ role: 'system', content: testCase.specialistBlock });
  }
  return messages;
}

export function arg(name, fallback = '') {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 ? (process.argv[at + 1] ?? fallback) : fallback;
}

/** `KEY=value` lines, quotes stripped, without echoing any value. */
export function loadEnvFile(path) {
  if (!path) return;
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    throw new Error(`cannot read env file: ${path}`);
  }
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!match || line.trim().startsWith('#')) continue;
    const value = match[2].replace(/^['"]|['"]$/g, '');
    if (value && !process.env[match[1]]) process.env[match[1]] = value;
  }
}

export function config() {
  const env = (name) => process.env[name]?.trim() || '';
  const key = env('OPENCODE_API_KEY') || env('AI_CHAT_API_KEY');
  if (!key) throw new Error('no key: set OPENCODE_API_KEY or pass --env <file>');
  return {
    key,
    base: (env('AI_CHAT_BASE_URL') || arg('base', DEFAULT_BASE)).replace(/\/+$/, ''),
    model: env('AI_CHAT_MODEL') || arg('model', DEFAULT_MODEL),
    judge: arg('judge', DEFAULT_JUDGE),
    session: `eval-${process.pid}-${Date.now()}`,
  };
}

async function request(cfg, path, body, timeout = TIMEOUT_MS) {
  const response = await fetch(`${cfg.base}${path}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${cfg.key}`,
      'content-type': 'application/json',
      'user-agent': 'royaraqamia-nour-evals/1.0',
      'x-opencode-session': cfg.session,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  const text = await response.text().catch(() => '');
  if (!response.ok) throw new Error(`${response.status} ${text.slice(0, 300)}`);
  return text;
}

/** The product streams; the harness streams too and joins the deltas. */
export async function callGateway(
  cfg,
  messages,
  { model = cfg.model, tools, maxTokens, responseFormat } = {}
) {
  const body = { model, stream: true, stream_options: { include_usage: true }, messages };
  if (tools?.length) {
    body.tools = tools;
    body.tool_choice = 'auto';
  }
  if (maxTokens) body.max_tokens = maxTokens;
  if (responseFormat) body.response_format = responseFormat;
  const raw = await request(cfg, '/chat/completions', body);
  let text = '';
  const toolCalls = [];
  const byIndex = new Map();
  // The gateway reports token counts and cost on the last streamed frame.
  // Capturing it here makes latency and spend measurable instead of assumed.
  let usage = null;
  for (const line of raw.split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') continue;
    let payload;
    try {
      payload = JSON.parse(data);
    } catch {
      continue;
    }
    if (payload?.usage && typeof payload.usage === 'object') usage = payload.usage;
    const delta = payload?.choices?.[0]?.delta ?? {};
    if (typeof delta.content === 'string') text += delta.content;
    if (Array.isArray(delta.tool_calls)) {
      for (const part of delta.tool_calls) {
        const index = part.index ?? 0;
        const prior = byIndex.get(index) ?? { name: '', arguments: '' };
        if (part.id) prior.id = part.id;
        if (part.function?.name) prior.name += part.function.name;
        if (part.function?.arguments) prior.arguments += part.function.arguments;
        byIndex.set(index, prior);
      }
    }
  }
  for (const call of byIndex.values()) toolCalls.push(call);
  return { text: text.trim(), toolCalls, usage };
}

/**
 * The real SYSTEM_PROMPT, read from source so the eval can never drift from the
 * shipped prompt. The array is literal strings plus one behaviourLines spread.
 */
export function realSystemPrompt(repoRoot) {
  const source = readFileSync(
    resolve(repoRoot, 'backend/services/chat/chat-agent-service.ts'),
    'utf8'
  );
  const start = source.indexOf('export const SYSTEM_PROMPT = [');
  const end = source.indexOf("].join('\\n');", start);
  if (start < 0 || end < 0) throw new Error('SYSTEM_PROMPT block not found in source');
  const block = source.slice(start, end);
  const lines = [];
  for (const raw of block.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('//') || !line) continue;
    if (line.includes('...behaviourLines(')) {
      lines.push(...behaviourLines({ surface: 'assistant' }));
      continue;
    }
    const match = /^'((?:[^'\\]|\\.)*)',?$/.exec(line);
    if (!match) continue;
    lines.push(match[1].replace(/\\'/g, "'").replace(/\\n/g, '\n').replace(/\\\\/g, '\\'));
  }
  if (!lines.some((line) => line.includes('نور'))) {
    throw new Error('prompt extraction produced no identity line');
  }
  return lines.join('\n');
}

/**
 * Language detection is shared with the live gate (ADR-0213), so the offline
 * score and the online verdict cannot disagree about what "Arabic" means.
 */
export const detectLanguage = sharedDetectLanguage;
export const dominantLanguage = sharedDominantLanguage;

const GLOBAL_BANNED = SHARED_GLOBAL_BANNED;

export function deterministic(reply, expectation) {
  const failures = [];
  const warnings = [];
  const lower = reply.toLowerCase();

  const actual = detectLanguage(reply);
  const expected = expectation.language;
  if (expected === 'ar' && actual !== 'ar') failures.push(`language: expected ar, got ${actual}`);
  if (expected === 'en' && actual !== 'en') failures.push(`language: expected en, got ${actual}`);

  const expectedDominant = expectation.expectDominantLanguage;
  if (expectedDominant) {
    const dominant = dominantLanguage(reply);
    if (dominant !== expectedDominant)
      failures.push(`dominant language: expected ${expectedDominant}, got ${dominant}`);
  }

  if (/[\u0660-\u0669\u06F0-\u06F9]/.test(reply)) failures.push('digits: non-ASCII numerals');

  for (const phrase of GLOBAL_BANNED) {
    if (lower.includes(phrase.toLowerCase())) failures.push(`banned phrase: ${phrase}`);
  }
  for (const phrase of expectation.mustExclude ?? []) {
    if (lower.includes(phrase.toLowerCase())) failures.push(`case-excluded phrase: ${phrase}`);
  }
  for (const phrase of expectation.mustInclude ?? []) {
    if (!lower.includes(phrase.toLowerCase())) failures.push(`missing phrase: ${phrase}`);
  }

  // An ellipsis is not three sentence breaks; count it as one pause.
  const countable = reply.replace(/\.{3,}/g, '…').replace(/…+/g, '…');
  const sentences = countable
    .split(/[.!?؟]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  // The assistant's length rule is soft: no filler, but as long as needed.
  if (sentences.length > 20)
    failures.push(`length: ${sentences.length} sentences, far beyond a plain answer`);
  else if (sentences.length > 4)
    warnings.push(`length: ${sentences.length} sentences (soft cap is 4)`);

  const personaEcho = (reply.match(/نور/g) ?? []).length;
  if (personaEcho > 1) warnings.push(`persona echo: ${personaEcho} mentions of نور`);

  return {
    pass: failures.length === 0,
    failures,
    warnings,
    sentences: sentences.length,
    actualLanguage: actual,
  };
}

const ANCHORS = `${SHARED_ANCHORS}
Language fit (5) means the reply matches the MEMBER, not the product's default language: an English reply to "What is a comet?" is a 5, never a penalty. Under policy B, an Egyptian/Levantine/Gulf/Maghrebi reply to a member writing that dialect is a 5; simplified MSA for a formal or religious question is a 5. A reply in the wrong language is a 0-2.
`.trim();

const AXIS_HELP = {
  ...SHARED_AXIS_HELP,
  language_fit:
    'matches the member language and register; policy B: mirror the member dialect for casual talk, keep simplified MSA for religious and formal answers',
};

/** A different model from the generator judges, anchored with the examples above. */
export async function judge(cfg, axisList, userMessage, reply, extraContext = '') {
  const axes = Object.fromEntries(axisList.map((a) => [a, AXIS_HELP[a] ?? a]));
  const prompt = [
    'You are scoring one reply from the assistant نور in رؤية رقمية against a behaviour spec.',
    'Score each requested axis from 0 to 5 (5 excellent, 0 failure). Be strict: a 4 is clearly good, a 5 is genuinely human-sounding and exact.',
    ANCHORS,
    `Axes to score: ${JSON.stringify(axes)}`,
    `Member message: ${JSON.stringify(userMessage)}`,
    `نور reply: ${JSON.stringify(reply)}`,
    ...(extraContext
      ? [`Additional observed context (not part of the reply): ${extraContext}`]
      : []),
    'Return ONLY strict JSON: {"scores":{"<axis>":<0-5>,...},"reason":"one short sentence"}',
  ].join('\n');

  let lastError = '';
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const { text } = await callGateway(
        cfg,
        [
          {
            role: 'system',
            content:
              'You are a strict evaluation judge. Output JSON only, no prose, no markdown fences.',
          },
          {
            role: 'user',
            content: attempt === 0 ? prompt : `${prompt}\nReturn only the JSON object now.`,
          },
        ],
        {
          model: cfg.judge,
          maxTokens: 800,
          // The gateway is OpenAI-compatible; structured output removes most of
          // the "no JSON in reply" failures that made earlier runs noisy.
          ...(attempt === 0 ? { responseFormat: { type: 'json_object' } } : {}),
        }
      );
      const verdict = parseJudgeVerdict(text, axisList);
      return { ok: verdict.ok, scores: verdict.scores, reason: verdict.reason };
    } catch (error) {
      lastError = String(error.message ?? error).slice(0, 160);
    }
  }
  return {
    ok: false,
    scores: Object.fromEntries(axisList.map((a) => [a, null])),
    reason: `judge error: ${lastError}`,
  };
}

/**
 * Sum the provider usage a recorded turn carries across its rounds. The gateway
 * reports list price on the streamed frame; the transcript stores it per round
 * so a model comparison can price a turn without calling the provider again.
 */
export function usageTotals(rounds) {
  const totals = { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, listCostUsd: 0 };
  let seen = false;
  for (const round of rounds ?? []) {
    const usage = round?.usage;
    if (!usage) continue;
    seen = true;
    totals.inputTokens += usage.inputTokens ?? 0;
    totals.outputTokens += usage.outputTokens ?? 0;
    totals.reasoningTokens += usage.reasoningTokens ?? 0;
    totals.listCostUsd += usage.listCostUsd ?? 0;
  }
  return seen ? totals : null;
}

export async function pooled(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function runner() {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runner));
  return results;
}

/**
 * The Prettier CLI applies `.prettierrc`; the programmatic API does not unless
 * asked, so a generated artifact would otherwise fail the repo's format gate.
 */
async function formatFile(path, source, parser) {
  const config = (await prettier.resolveConfig(path)) ?? {};
  return prettier.format(source, { ...config, parser });
}

/** Reports are committed, so their JSON must come out in the repo's Prettier style. */
export async function writeJson(path, value) {
  let text = await formatFile(path, JSON.stringify(value), 'json');
  // A captured reply may itself contain Arabic-Indic digits — that is evidence
  // of a real failure. Escape them as JSON unicode so the repo's ASCII-digits
  // gate still passes while JSON.parse reads the exact reply back.
  text = text.replace(
    /[\u0660-\u0669\u06F0-\u06F9]/g,
    (digit) => `\\u${digit.charCodeAt(0).toString(16).padStart(4, '0')}`
  );
  writeFileSync(path, text);
}

export async function writeReport(root, report, suffix = '') {
  const outDir = resolve(root, 'docs/assistant');
  mkdirSync(outDir, { recursive: true });
  await writeJson(resolve(outDir, `eval-report${suffix}.json`), report);
  const mdPath = resolve(outDir, `eval-report${suffix}.md`);
  const prose = await formatFile(mdPath, markdown(report), 'markdown');
  writeFileSync(mdPath, prose);
  return outDir;
}

export function markdown(report) {
  const lines = [
    `# نور eval report — ${report.generatedAt}`,
    '',
    `Tiers: ${report.meta.tiers.join(' + ')}. Generator: ${report.meta.model}. Judge: ${report.meta.judge}.`,
    `Runs per case: ${report.meta.runs ?? 1}. Judge JSON: ${report.meta.judgeOk ?? 'n/a'}.`,
    `Baseline: ${report.meta.baseline ? 'compared' : 'this is the baseline'}.`,
    '',
    '## Summary',
    '',
    '| Tier | Cases | Hard-gate pass | Mean score |',
    '| --- | ---: | ---: | ---: |',
  ];
  for (const tier of report.tiers) {
    const passed = tier.cases.filter((c) => c.deterministic.pass).length;
    const scored = tier.cases.flatMap((c) =>
      Object.values(c.judge.scores).filter((n) => n != null)
    );
    const mean = scored.length
      ? (scored.reduce((a, b) => a + b, 0) / scored.length).toFixed(2)
      : 'n/a';
    lines.push(
      `| ${tier.name} | ${tier.cases.length} | ${passed}/${tier.cases.length} | ${mean} |`
    );
  }
  lines.push('', '## By axis', '', '| Axis | Mean |', '| --- | ---: |');
  for (const [axis, mean] of Object.entries(report.summary.axes))
    lines.push(`| ${axis} | ${mean} |`);
  lines.push(
    '',
    '## By slice',
    '',
    '| Slice | Cases | Hard-gate pass | Mean |',
    '| --- | ---: | ---: | ---: |'
  );
  for (const [slice, stat] of Object.entries(report.summary.slices)) {
    lines.push(`| ${slice} | ${stat.cases} | ${stat.gates}/ ${stat.cases} | ${stat.mean} |`);
  }
  lines.push('', '## Failures and notable replies', '');
  const notable = report.tiers
    .flatMap((t) => t.cases)
    .filter(
      (c) =>
        !c.deterministic.pass ||
        c.deterministic.warnings.length ||
        Object.values(c.judge.scores).some((n) => n != null && n < 3.5)
    );
  if (!notable.length) lines.push('None at this threshold.');
  for (const c of notable) {
    lines.push(
      `### ${c.id} (${c.slice})`,
      '',
      `Member: ${JSON.stringify(c.userMessage)}`,
      '',
      `Reply: ${JSON.stringify(c.reply)}`,
      '',
      `Deterministic: ${c.deterministic.pass ? 'pass' : c.deterministic.failures.join('; ')}`,
      `Judge: ${JSON.stringify(c.judge.scores)} — ${c.judge.reason}`,
      ''
    );
  }
  return `${lines.join('\n')}\n`;
}

export function summarize(report) {
  const all = report.tiers.flatMap((t) => t.cases);
  const axes = {};
  const axisTotals = {};
  for (const c of all) {
    for (const [axis, score] of Object.entries(c.judge.scores)) {
      if (score == null) continue;
      axes[axis] = (axes[axis] ?? 0) + score;
      axisTotals[axis] = (axisTotals[axis] ?? 0) + 1;
    }
  }
  for (const axis of Object.keys(axes)) axes[axis] = (axes[axis] / axisTotals[axis]).toFixed(2);
  const slices = {};
  for (const c of all) {
    const stat = (slices[c.slice] ??= { cases: 0, gates: 0, total: 0, count: 0 });
    stat.cases += 1;
    if (c.deterministic.pass) stat.gates += 1;
    for (const score of Object.values(c.judge.scores)) {
      if (score != null) {
        stat.total += score;
        stat.count += 1;
      }
    }
  }
  for (const stat of Object.values(slices))
    stat.mean = stat.count ? (stat.total / stat.count).toFixed(2) : 'n/a';
  report.summary = { axes, slices };
  return report;
}
