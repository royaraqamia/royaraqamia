import { spawn } from 'node:child_process';

import { env } from '@/backend/config/env';
import { logger } from '@/backend/shared/logger';
import { CHAT_VOICE_NOTE_MAX_BYTES } from '@/shared/contracts/chat-constants';

/**
 * The assistant's speech-to-text seam (ADR-0302, ADR-0303).
 *
 * Transcription is its own provider chain, not a mode of the chat model. The
 * OpenCode gateway answers chat and vision but has no Arabic dialect ASR worth
 * the name. Gemini Transcribe 1 runs first when its free-tier key is present;
 * Cloudflare Workers AI's Whisper large-v3-turbo, on the account already used
 * for R2 and embeddings, is next; the gateway's `mimo-v2.6-flash` is the final
 * fallback. Every rung is a separate budget gate, so a missing credential, a
 * spent free allowance or a refusal steps down without a bill or a broken turn.
 */

export const GEMINI_SPEECH_MODEL = 'gemini-transcribe-1';
export const GEMINI_SPEECH_RPM = 30;
export const GEMINI_SPEECH_RPD = 300;
/** Stay below the free 30 RPM and 300 RPD limits, leaving headroom for retries. */
export const GEMINI_SPEECH_MINUTE_CLIPS = 25;
export const GEMINI_SPEECH_DAILY_CLIPS = 280;
/** Terms seen in the assistant's chats that generic ASR tends to rewrite. */
export const GEMINI_SPEECH_CUSTOM_VOCABULARY = ['ليرة سورية', 'ليرة', 'ريال', 'دولار'];

export const CLOUDFLARE_SPEECH_MODEL = '@cf/openai/whisper-large-v3-turbo';
export const CLOUDFLARE_SPEECH_NEURONS_PER_MINUTE = 46.63;
/** Stay below the 10,000 free daily Neurons so the embedding traffic has room. */
export const CLOUDFLARE_SPEECH_NEURONS_PER_DAY = 9_000;
/** Every clip is bounded to one minute, so clips are a conservative neuron unit. */
export const CLOUDFLARE_SPEECH_DAILY_CLIPS = Math.floor(
  CLOUDFLARE_SPEECH_NEURONS_PER_DAY / CLOUDFLARE_SPEECH_NEURONS_PER_MINUTE
);

export const SPEECH_TIMEOUT_MS = 60_000;
export const SPEECH_TRANSCODE_TIMEOUT_MS = 15_000;
/** One clip is at most a minute at 16 kHz mono 16-bit PCM. */
export const SPEECH_WAV_MAX_BYTES = CHAT_VOICE_NOTE_MAX_BYTES;

/**
 * Bias Whisper toward literal Arabic as spoken, across dialects. Whisper
 * otherwise drifts toward MSA and "repairs" names, numbers and currency words.
 */
export const SPEECH_INITIAL_PROMPT = [
  'تفريغ حرفي للكلام العربي كما قيل، باللهجة المحكية (شامية/سورية، مصرية، خليجية، مغاربية) أو بالفصحى.',
  'لا تلخّص ولا تصحّح أسماء الناس أو الأرقام أو العملات، واكتبها كما سُمعت.',
  'أمثلة على كلمات قد ترد: ليرة سورية، ريال، دولار، هلق، كتير، منيح، شو.',
].join(' ');

export interface AiSpeechClient {
  /** The words said in the clip, or `null` when every provider failed. */
  transcribe(audio: Uint8Array, mimeType: string): Promise<string | null>;
}

export interface AiSpeechClientOptions {
  /** Gemini's free-tier API key; when present Gemini is tried first. */
  geminiApiKey?: string;
  geminiModel?: string;
  /** Reserve one bounded clip from Gemini's free per-minute and per-day caps. */
  reserveGemini?: () => Promise<boolean>;
  /** Cloudflare account id and Workers AI key. */
  accountId?: string;
  apiKey?: string;
  model?: string;
  /** Reserve one bounded clip from the daily Cloudflare allowance. */
  reserve?: () => Promise<boolean>;
  /** The OpenCode Go transcription client used when every primary is out. */
  fallback?: Pick<AiSpeechClient, 'transcribe'> | null;
  /** Tests inject a fake; production uses ffmpeg from the runtime image. */
  transcode?: (audio: Uint8Array) => Promise<Uint8Array | null>;
}

/**
 * Convert any uploaded/bridged audio to the 16 kHz mono WAV the speech providers
 * read. The runtime image already carries ffmpeg for the motion renderer, so
 * this adds no binary or service. A result over the one-minute ceiling is
 * refused rather than sent: it bounds the cost of every primary call.
 */
export function transcodeToWav(
  audio: Uint8Array,
  timeoutMs: number = SPEECH_TRANSCODE_TIMEOUT_MS
): Promise<Uint8Array | null> {
  return new Promise((resolve) => {
    const child = spawn(
      'ffmpeg',
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        'pipe:0',
        '-ar',
        '16000',
        '-ac',
        '1',
        '-f',
        'wav',
        'pipe:1',
      ],
      { stdio: ['pipe', 'pipe', 'ignore'] }
    );
    const chunks: Buffer[] = [];
    let bytes = 0;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const finish = (value: Uint8Array | null) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (!value) child.kill('SIGKILL');
      resolve(value);
    };

    timer = setTimeout(() => finish(null), timeoutMs);
    child.on('error', () => finish(null));
    child.stdout.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > SPEECH_WAV_MAX_BYTES) {
        finish(null);
        return;
      }
      chunks.push(chunk);
    });
    child.on('close', (code) => {
      if (code === 0 && bytes > 44) finish(Buffer.concat(chunks));
      else finish(null);
    });
    child.stdin.on('error', () => undefined);
    child.stdin.end(Buffer.from(audio));
  });
}

type CloudflareSpeechPayload = {
  success?: unknown;
  result?: { text?: unknown };
  text?: unknown;
};

/** The text in either the Workers AI envelope or a bare result body. */
export function cloudflareSpeechText(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const body = payload as CloudflareSpeechPayload;
  if (body.success === false) return null;
  const result = body.result ?? body;
  const text = typeof result.text === 'string' ? result.text.trim() : '';
  return text || null;
}

/**
 * The text in a Gemini Transcribe response. Parts carry both `text` and
 * `audioTranscription.text`; prefer the latter so a diarized or code-switched
 * reply joins each part once, with a space between turns.
 */
export function geminiSpeechText(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const candidates = (payload as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates)) return null;

  const parts: string[] = [];
  for (const candidate of candidates) {
    if (typeof candidate !== 'object' || candidate === null) continue;
    const content = (candidate as { content?: unknown }).content;
    if (typeof content !== 'object' || content === null) continue;
    const contentParts = (content as { parts?: unknown }).parts;
    if (!Array.isArray(contentParts)) continue;

    for (const part of contentParts) {
      if (typeof part !== 'object' || part === null) continue;
      const transcription = (part as { audioTranscription?: unknown }).audioTranscription;
      const transcriptionText =
        typeof transcription === 'object' &&
        transcription !== null &&
        typeof (transcription as { text?: unknown }).text === 'string'
          ? (transcription as { text: string }).text.trim()
          : '';
      const partText =
        typeof (part as { text?: unknown }).text === 'string'
          ? (part as { text: string }).text.trim()
          : '';
      const text = transcriptionText || partText;
      if (text) parts.push(text);
    }
  }

  const joined = parts.join(' ').replace(/\s+/g, ' ').trim();
  return joined || null;
}

function isWav(mimeType: string): boolean {
  const mime = mimeType.trim().toLowerCase();
  return mime.includes('wav') || mime.includes('wave');
}

/**
 * The configured speech client, or `null` when no provider is available.
 * Missing credentials are a supported state: each configured rung is optional
 * and the chain steps down to whatever remains, down to the gateway fallback.
 */
export function createAiSpeechClient(options: AiSpeechClientOptions = {}): AiSpeechClient | null {
  const geminiKey = (options.geminiApiKey ?? env.aiSpeechGeminiApiKey)?.trim();
  const geminiModel = options.geminiModel?.trim() || GEMINI_SPEECH_MODEL;
  const gemini = geminiKey ? { apiKey: geminiKey, model: geminiModel } : null;

  const accountId = (options.accountId ?? env.aiSpeechAccountId)?.trim();
  const cloudflareKey = (options.apiKey ?? env.aiSpeechApiKey)?.trim();
  const cloudflareModel = options.model?.trim() || CLOUDFLARE_SPEECH_MODEL;
  const cloudflare =
    accountId && cloudflareKey
      ? { accountId, apiKey: cloudflareKey, model: cloudflareModel }
      : null;

  const fallback = options.fallback ?? null;
  if (!gemini && !cloudflare && !fallback) return null;

  const transcode = options.transcode ?? transcodeToWav;
  const reserveGemini = options.reserveGemini ?? (async () => true);
  const reserveCloudflare = options.reserve ?? (async () => true);

  async function transcribeGemini(audio: Uint8Array): Promise<string | null> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${gemini!.model}:generateContent`;
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'x-goog-api-key': gemini!.apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  inlineData: {
                    mimeType: 'audio/wav',
                    data: Buffer.from(audio).toString('base64'),
                  },
                },
              ],
            },
          ],
          generationConfig: {
            audioTranscriptionConfig: {
              mode: 'VERBATIM',
              customVocabulary: GEMINI_SPEECH_CUSTOM_VOCABULARY,
            },
          },
        }),
        signal: AbortSignal.timeout(SPEECH_TIMEOUT_MS),
        cache: 'no-store',
      });
    } catch (error) {
      logger.warn('Gemini speech transcription failed', {
        model: geminiModel,
        error: String(error),
      });
      return null;
    }

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      logger.warn('Gemini speech transcription refused', {
        status: response.status,
        model: geminiModel,
        detail: detail.slice(0, 300),
      });
      return null;
    }

    const payload = await response.json().catch(() => null);
    const text = geminiSpeechText(payload);
    if (!text) {
      logger.warn('Gemini speech transcription answered nothing', { model: geminiModel });
      return null;
    }
    return text;
  }

  async function transcribeCloudflare(audio: Uint8Array): Promise<string | null> {
    const baseUrl = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cloudflare!.accountId)}/ai/run/${cloudflare!.model}`;
    let response: Response;
    try {
      response = await fetch(baseUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cloudflare!.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          audio: Buffer.from(audio).toString('base64'),
          task: 'transcribe',
          language: 'ar',
          vad_filter: true,
          initial_prompt: SPEECH_INITIAL_PROMPT,
          beam_size: 5,
          condition_on_previous_text: false,
        }),
        signal: AbortSignal.timeout(SPEECH_TIMEOUT_MS),
        cache: 'no-store',
      });
    } catch (error) {
      logger.warn('Cloudflare speech transcription failed', {
        model: cloudflareModel,
        error: String(error),
      });
      return null;
    }

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      logger.warn('Cloudflare speech transcription refused', {
        status: response.status,
        model: cloudflareModel,
        detail: detail.slice(0, 300),
      });
      return null;
    }

    const payload = await response.json().catch(() => null);
    const text = cloudflareSpeechText(payload);
    if (!text) {
      logger.warn('Cloudflare speech transcription answered nothing', { model: cloudflareModel });
      return null;
    }
    return text;
  }

  return {
    async transcribe(audio, mimeType) {
      let speechAudio: Uint8Array | null = null;
      if (gemini || cloudflare) {
        const converted = await transcode(audio);
        speechAudio = converted ?? (isWav(mimeType) ? audio : null);
        if (!speechAudio) {
          logger.warn('Speech audio could not be converted to WAV', { mimeType });
        } else if (speechAudio.byteLength > SPEECH_WAV_MAX_BYTES) {
          logger.warn('Speech clip exceeds the one-minute transcription ceiling', {
            bytes: speechAudio.byteLength,
          });
          speechAudio = null;
        }
      }

      if (gemini && speechAudio) {
        const allowed = await reserveGemini().catch(() => false);
        if (allowed) {
          const text = await transcribeGemini(speechAudio);
          if (text) return text;
        } else {
          logger.warn('Gemini speech budget is spent; trying the next provider');
        }
      }

      if (cloudflare && speechAudio) {
        const allowed = await reserveCloudflare().catch(() => false);
        if (allowed) {
          const text = await transcribeCloudflare(speechAudio);
          if (text) return text;
        } else {
          logger.warn('Cloudflare speech daily budget is spent; using the gateway fallback');
        }
      }

      return fallback ? fallback.transcribe(audio, mimeType) : null;
    },
  };
}
