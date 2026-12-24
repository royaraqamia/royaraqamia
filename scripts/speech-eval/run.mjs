#!/usr/bin/env node
/**
 * Compare speech-to-text providers on the same local clips.
 *
 * This is an evaluation harness, not production code: it reads a manifest of
 * audio files and reference transcripts, calls each configured provider, and
 * writes per-clip transcripts plus WER/CER summaries. Clips and results stay
 * outside git; only the harness is committed.
 *
 * Usage:
 *   node scripts/speech-eval/run.mjs --manifest /tmp/opencode/speech-eval/manifest.json
 *   node scripts/speech-eval/run.mjs --manifest ... --providers whisper
 *
 * Keys:
 *   Gemini: GEMINI_API_KEY or AI_SPEECH_GEMINI_API_KEY
 *   Cloudflare: CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN
 *               (or AI_SPEECH_ACCOUNT_ID + AI_SPEECH_API_KEY)
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const GEMINI_MODEL = process.env.GEMINI_SPEECH_MODEL?.trim() || 'gemini-transcribe-1';
const WHISPER_MODEL =
  process.env.WHISPER_SPEECH_MODEL?.trim() || '@cf/openai/whisper-large-v3-turbo';
const TIMEOUT_MS = 60_000;
const GEMINI_CUSTOM_VOCABULARY = ['ليرة سورية', 'ليرة', 'ريال', 'دولار'];
const WHISPER_INITIAL_PROMPT = [
  'تفريغ حرفي للكلام العربي كما قيل، باللهجة المحكية (شامية/سورية، مصرية، خليجية، مغاربية) أو بالفصحى.',
  'لا تلخّص ولا تصحّح أسماء الناس أو الأرقام أو العملات، واكتبها كما سُمعت.',
  'أمثلة على كلمات قد ترد: ليرة سورية، ريال، دولار، هلق، كتير، منيح، شو.',
].join(' ');

/** Arabic orthography folded for scoring, not for display. */
export function normalizeArabic(value) {
  return String(value ?? '')
    .replace(/\[[^\]]*\]|<[^>]*>/g, ' ')
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function editDistance(left, right) {
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    let diagonal = previous[0];
    previous[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const above = previous[j];
      previous[j] = Math.min(
        previous[j] + 1,
        previous[j - 1] + 1,
        diagonal + (left[i - 1] === right[j - 1] ? 0 : 1)
      );
      diagonal = above;
    }
  }
  return previous[right.length];
}

export function wordErrorRate(reference, hypothesis) {
  const ref = normalizeArabic(reference).split(' ').filter(Boolean);
  const hyp = normalizeArabic(hypothesis).split(' ').filter(Boolean);
  const edits = editDistance(ref, hyp);
  return { edits, referenceWords: ref.length, wer: ref.length > 0 ? edits / ref.length : 0 };
}

export function characterErrorRate(reference, hypothesis) {
  const ref = normalizeArabic(reference).replace(/\s+/g, '');
  const hyp = normalizeArabic(hypothesis).replace(/\s+/g, '');
  const edits = editDistance([...ref], [...hyp]);
  return { edits, referenceChars: ref.length, cer: ref.length > 0 ? edits / ref.length : 0 };
}

function arg(name, fallback = '') {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? (process.argv[index + 1] ?? '') : fallback;
}

function geminiText(payload) {
  const parts = [];
  for (const candidate of payload?.candidates ?? []) {
    for (const part of candidate?.content?.parts ?? []) {
      const text = part?.audioTranscription?.text ?? part?.text;
      if (typeof text === 'string' && text.trim()) parts.push(text.trim());
    }
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

async function transcribeGemini(audio, apiKey) {
  const started = Date.now();
  // The operator chose the local test clip and this harness exists to send it
  // to the configured provider; the bytes never come from an HTTP request.
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
    {
      method: 'POST',
      headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
      // codeql[js/file-access-to-http]
      body: JSON.stringify({
        contents: [
          {
            parts: [
              {
                inlineData: {
                  mimeType: 'audio/wav',
                  data: audio.toString('base64'),
                },
              },
            ],
          },
        ],
        generationConfig: {
          audioTranscriptionConfig: {
            mode: 'VERBATIM',
            customVocabulary: GEMINI_CUSTOM_VOCABULARY,
          },
        },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }
  );
  const latencyMs = Date.now() - started;
  const body = await response.text();
  if (!response.ok) throw new Error(`Gemini ${response.status}: ${body.slice(0, 300)}`);
  let payload;
  try {
    payload = JSON.parse(body);
  } catch {
    throw new Error(`Gemini returned non-JSON: ${body.slice(0, 200)}`);
  }
  return { text: geminiText(payload), latencyMs };
}

async function transcribeWhisper(audio, accountId, apiToken) {
  const started = Date.now();
  // Same operator-owned clip sink as transcribeGemini: no server input reaches
  // this process, and the provider URL is fixed to the configured endpoint.
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${WHISPER_MODEL}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
      },
      // codeql[js/file-access-to-http]
      body: JSON.stringify({
        audio: audio.toString('base64'),
        task: 'transcribe',
        language: 'ar',
        vad_filter: true,
        initial_prompt: WHISPER_INITIAL_PROMPT,
        beam_size: 5,
        condition_on_previous_text: false,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }
  );
  const latencyMs = Date.now() - started;
  const body = await response.text();
  if (!response.ok) throw new Error(`Whisper ${response.status}: ${body.slice(0, 300)}`);
  let payload;
  try {
    payload = JSON.parse(body);
  } catch {
    throw new Error(`Whisper returned non-JSON: ${body.slice(0, 200)}`);
  }
  const text = payload?.result?.text ?? payload?.text ?? '';
  return { text: String(text).trim(), latencyMs };
}

function mean(values) {
  return values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function summarize(clips, provider) {
  const rows = clips
    .map((clip) => ({ dialect: clip.dialect, result: clip.results[provider] }))
    .filter(({ result }) => result && !result.error);
  const byDialect = {};
  for (const { dialect, result } of rows) {
    const bucket = (byDialect[dialect] ??= { wer: [], cer: [], latency: [], empty: 0, errors: 0 });
    bucket.wer.push(result.wer);
    bucket.cer.push(result.cer);
    bucket.latency.push(result.latencyMs);
    if (!result.text) bucket.empty += 1;
  }
  for (const clip of clips) {
    const result = clip.results[provider];
    if (result?.error) {
      const bucket = (byDialect[clip.dialect] ??= {
        wer: [],
        cer: [],
        latency: [],
        empty: 0,
        errors: 0,
      });
      bucket.errors += 1;
    }
  }
  const dialectRows = Object.entries(byDialect).map(([dialect, bucket]) => ({
    dialect,
    clips: bucket.wer.length,
    wer: mean(bucket.wer),
    cer: mean(bucket.cer),
    latencyMs: mean(bucket.latency),
    empty: bucket.empty,
    errors: bucket.errors,
  }));
  return {
    overall: {
      clips: rows.length,
      wer: mean(rows.map(({ result }) => result.wer)),
      cer: mean(rows.map(({ result }) => result.cer)),
      latencyMs: mean(rows.map(({ result }) => result.latencyMs)),
      empty: rows.filter(({ result }) => !result.text).length,
      errors: clips.filter((clip) => clip.results[provider]?.error).length,
    },
    byDialect: dialectRows,
  };
}

function markdownReport(results) {
  const lines = [
    '# Speech evaluation',
    '',
    `Generated: ${results.generatedAt}`,
    '',
    '| Provider | Dialect | Clips | WER | CER | Empty | Errors | Mean latency |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |',
  ];
  for (const [provider, summary] of Object.entries(results.summary)) {
    const overall = summary.overall;
    lines.push(
      `| ${provider} | all | ${overall.clips} | ${(overall.wer * 100).toFixed(1)}% | ${(overall.cer * 100).toFixed(1)}% | ${overall.empty} | ${overall.errors} | ${Math.round(overall.latencyMs)} ms |`
    );
    for (const row of summary.byDialect) {
      lines.push(
        `| ${provider} | ${row.dialect} | ${row.clips} | ${(row.wer * 100).toFixed(1)}% | ${(row.cer * 100).toFixed(1)}% | ${row.empty} | ${row.errors} | ${Math.round(row.latencyMs)} ms |`
      );
    }
  }
  lines.push('', '## Per-clip transcripts', '');
  for (const clip of results.clips) {
    lines.push(
      `### ${clip.id} · ${clip.dialect} · ${clip.duration_s}s`,
      '',
      `Reference: ${clip.reference}`,
      ''
    );
    for (const [provider, result] of Object.entries(clip.results)) {
      lines.push(
        `- **${provider}**${result.error ? ` (error: ${result.error})` : ` · WER ${(result.wer * 100).toFixed(1)}% · ${result.latencyMs} ms`}: ${result.text || '(empty)'}`
      );
    }
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

async function main() {
  const manifestArg = arg('manifest');
  const outArg = arg('out');
  if (!manifestArg || !outArg) {
    console.error(
      'Usage: run.mjs --manifest <manifest.json> --out <results.json> [--providers gemini,whisper]'
    );
    process.exitCode = 1;
    return;
  }
  const manifestPath = resolve(manifestArg);
  const outPath = resolve(outArg);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const baseDir = dirname(manifestPath);
  const requested = arg('providers', 'gemini,whisper')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  const dialectFilter = arg('dialect');
  const limit = Number(arg('limit', '0')) || 0;

  const geminiKey = process.env.GEMINI_API_KEY || process.env.AI_SPEECH_GEMINI_API_KEY || '';
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID || process.env.AI_SPEECH_ACCOUNT_ID || '';
  const apiToken = process.env.CLOUDFLARE_API_TOKEN || process.env.AI_SPEECH_API_KEY || '';

  const providers = [];
  if (requested.includes('gemini')) {
    if (geminiKey) providers.push('gemini');
    else console.warn('skip gemini: set GEMINI_API_KEY or AI_SPEECH_GEMINI_API_KEY');
  }
  if (requested.includes('whisper')) {
    if (accountId && apiToken) providers.push('whisper');
    else console.warn('skip whisper: set CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN');
  }
  if (providers.length === 0) {
    console.error('No provider configured.');
    process.exitCode = 1;
    return;
  }

  let clips = manifest.filter((clip) => !dialectFilter || clip.dialect === dialectFilter);
  if (limit > 0) clips = clips.slice(0, limit);

  const results = {
    generatedAt: new Date().toISOString(),
    manifest: manifestPath,
    providers,
    clips: [],
    summary: {},
  };

  for (const clip of clips) {
    const audio = readFileSync(join(baseDir, clip.audio));
    const row = {
      id: clip.id,
      dialect: clip.dialect,
      duration_s: clip.duration_s,
      reference: clip.reference,
      source: clip.source,
      license: clip.license,
      results: {},
    };
    for (const provider of providers) {
      try {
        const answer =
          provider === 'gemini'
            ? await transcribeGemini(audio, geminiKey)
            : await transcribeWhisper(audio, accountId, apiToken);
        const word = wordErrorRate(clip.reference, answer.text);
        const character = characterErrorRate(clip.reference, answer.text);
        row.results[provider] = {
          text: answer.text,
          latencyMs: answer.latencyMs,
          wer: word.wer,
          cer: character.cer,
          edits: word.edits,
          referenceWords: word.referenceWords,
        };
        console.log(
          `${clip.id} ${provider}: WER ${(word.wer * 100).toFixed(1)}% · ${answer.latencyMs} ms · ${answer.text.slice(0, 80)}`
        );
      } catch (error) {
        row.results[provider] = { error: String(error), text: '', latencyMs: 0, wer: 1, cer: 1 };
        console.log(`${clip.id} ${provider}: ERROR ${String(error)}`);
      }
    }
    results.clips.push(row);
  }

  for (const provider of providers) results.summary[provider] = summarize(results.clips, provider);

  writeFileSync(outPath, JSON.stringify(results, null, 2));
  writeFileSync(join(dirname(outPath), 'transcripts.md'), markdownReport(results));
  console.log('\n' + markdownReport(results).split('## Per-clip')[0]);
  console.log(`wrote ${outPath}`);
}

if (process.argv[1]?.endsWith('run.mjs')) {
  await main();
}
