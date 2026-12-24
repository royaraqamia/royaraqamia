import { spawn } from 'node:child_process';

import { env } from '@/backend/config/env';
import { logger } from '@/backend/shared/logger';
import {
  CHAT_VOICE_NOTE_BYTES_PER_SECOND,
  CHAT_VOICE_NOTE_MAX_UPLOAD_BYTES,
} from '@/shared/contracts/chat-constants';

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
/** The multimodal Gemini model that can hear music and ambient sound too. */
export const GEMINI_AUDIO_MODEL = 'gemini-helium';
/** Conservative free-tier caps for non-speech audio understanding (5 RPM / 20 RPD). */
export const GEMINI_AUDIO_MINUTE_CALLS = 5;
export const GEMINI_AUDIO_DAILY_CALLS = 20;
/** The instruction for the audio-understanding path. */
export const AUDIO_UNDERSTAND_PROMPT = [
  'استمع إلى هذا الملف الصوتي واكتب ما يحتويه بدقة كما تسمعه.',
  'إن كان كلاماً فافرغه حرفياً بلغته كما قيل، دون تلخيص أو تصحيح للأسماء أو الأرقام.',
  'وإن كان موسيقى أو أصواتاً أو ضجيجاً فصف نوعه ومحتواه وما يميّزه، ولا تخترع كلاماً.',
  'إن لم يكن فيه صوت فاكتب: صمت.',
].join(' ');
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
/** Each provider call takes at most a one-minute 16 kHz mono WAV. */
export const SPEECH_CLIP_MAX_MS = 60_000;
export const SPEECH_CLIP_WAV_MAX_BYTES =
  44 + (SPEECH_CLIP_MAX_MS / 1_000) * CHAT_VOICE_NOTE_BYTES_PER_SECOND;
/** The whole ten-minute ceiling, with the recorder's one-second tolerance. */
export const SPEECH_WAV_MAX_BYTES = CHAT_VOICE_NOTE_MAX_UPLOAD_BYTES;
/** A ten-minute note splits into at most eleven bounded provider calls. */
export const SPEECH_MAX_CHUNKS = Math.ceil(
  (SPEECH_WAV_MAX_BYTES - 44) / (SPEECH_CLIP_WAV_MAX_BYTES - 44)
);
/** Long audio never holds a turn past its own clock, however many chunks. */
export const SPEECH_TOTAL_TIMEOUT_MS = 45_000;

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
  /**
   * What an audio file contains: speech, music, ambient sound or silence.
   * `null` when no configured model could hear it or the cap was spent.
   */
  understand?(audio: Uint8Array, mimeType: string): Promise<string | null>;
}

export interface AiSpeechClientOptions {
  /** Gemini's free-tier API key; when present Gemini is tried first. */
  geminiApiKey?: string;
  geminiModel?: string;
  /** Reserve one bounded clip from Gemini's free per-minute and per-day caps. */
  reserveGemini?: () => Promise<boolean>;
  /** Reserve one audio-understanding call from its own free-tier caps. */
  reserveGeminiAudio?: () => Promise<boolean>;
  /** Override the multimodal audio-understanding model (tests). */
  audioModel?: string;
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
 * this adds no binary or service. A result over the ten-minute ceiling is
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

/** The RIFF `data` chunk's byte range, or null when the WAV is malformed. */
function wavDataRange(wav: Uint8Array): { offset: number; size: number } | null {
  if (wav.byteLength < 44) return null;
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const tag = (offset: number) =>
    String.fromCharCode(wav[offset]!, wav[offset + 1]!, wav[offset + 2]!, wav[offset + 3]!);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
  let offset = 12;
  while (offset + 8 <= wav.byteLength) {
    const id = tag(offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === 'data') {
      return { offset: body, size: Math.min(size, wav.byteLength - body) };
    }
    offset = body + size + (size % 2);
  }
  return null;
}

/** A canonical 44-byte mono 16-bit PCM WAV header. */
function writeWavHeader(target: Uint8Array, dataBytes: number, sampleRate: number): void {
  const view = new DataView(target.buffer, target.byteOffset, target.byteLength);
  const text = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) {
      view.setUint8(offset + index, value.charCodeAt(index));
    }
  };
  text(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, dataBytes, true);
}

/**
 * Split a normalized 16 kHz mono WAV into provider-sized clips. A tiny clip is
 * returned unchanged, so injected bytes and short recordings take the same path
 * they always did. `null` means the file is over the ceiling or not a WAV this
 * splitter can read without guessing.
 */
export function splitSpeechWav(wav: Uint8Array): Uint8Array[] | null {
  if (wav.byteLength > SPEECH_WAV_MAX_BYTES) return null;
  if (wav.byteLength <= SPEECH_CLIP_WAV_MAX_BYTES) return [wav];
  const range = wavDataRange(wav);
  if (!range || range.size === 0) return null;
  const maxData = SPEECH_CLIP_WAV_MAX_BYTES - 44;
  const clips: Uint8Array[] = [];
  for (let offset = 0; offset < range.size; offset += maxData) {
    if (clips.length >= SPEECH_MAX_CHUNKS) return null;
    const size = Math.min(maxData, range.size - offset);
    const clip = new Uint8Array(44 + size);
    writeWavHeader(clip, size, 16_000);
    clip.set(wav.subarray(range.offset + offset, range.offset + offset + size), 44);
    clips.push(clip);
  }
  return clips.length > 0 ? clips : null;
}

/** Map the browser's MIME spelling to the one Gemini documents for audio. */
export function geminiAudioMimeType(mimeType: string): string {
  const mime = mimeType.trim().toLowerCase().split(';')[0]?.trim() ?? '';
  if (mime === 'audio/x-wav' || mime === 'audio/wave') return 'audio/wav';
  if (mime === 'audio/mpeg' || mime === 'audio/mp3') return 'audio/mp3';
  if (mime === 'audio/x-m4a') return 'audio/m4a';
  if (mime === 'audio/x-aac') return 'audio/aac';
  if (mime === 'audio/opus') return 'audio/ogg';
  return mime || 'audio/wav';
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
  const audioModel = options.audioModel?.trim() || GEMINI_AUDIO_MODEL;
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
  const reserveGeminiAudio = options.reserveGeminiAudio ?? (async () => true);
  const reserveCloudflare = options.reserve ?? (async () => true);

  async function transcribeGemini(audio: Uint8Array, timeoutMs: number): Promise<string | null> {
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
        signal: AbortSignal.timeout(timeoutMs),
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

  async function transcribeCloudflare(
    audio: Uint8Array,
    timeoutMs: number
  ): Promise<string | null> {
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
        signal: AbortSignal.timeout(timeoutMs),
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

  async function transcribeUnderstanding(
    audio: Uint8Array,
    mimeType: string
  ): Promise<string | null> {
    if (audio.byteLength > SPEECH_WAV_MAX_BYTES) {
      logger.warn('Audio understanding refused an over-ceiling file', {
        bytes: audio.byteLength,
      });
      return null;
    }
    if (!gemini) return null;
    const allowed = await reserveGeminiAudio().catch(() => false);
    if (!allowed) {
      logger.warn('Gemini audio-understanding budget is spent');
      return null;
    }
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${audioModel}:generateContent`;
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'x-goog-api-key': gemini.apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  inlineData: {
                    mimeType: geminiAudioMimeType(mimeType),
                    data: Buffer.from(audio).toString('base64'),
                  },
                },
                { text: AUDIO_UNDERSTAND_PROMPT },
              ],
            },
          ],
        }),
        signal: AbortSignal.timeout(SPEECH_TIMEOUT_MS),
        cache: 'no-store',
      });
    } catch (error) {
      logger.warn('Gemini audio understanding failed', { model: audioModel, error: String(error) });
      return null;
    }
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      logger.warn('Gemini audio understanding refused', {
        status: response.status,
        model: audioModel,
        detail: detail.slice(0, 300),
      });
      return null;
    }
    const payload = await response.json().catch(() => null);
    const text = geminiSpeechText(payload);
    if (!text) {
      logger.warn('Gemini audio understanding answered nothing', { model: audioModel });
      return null;
    }
    return text;
  }

  return {
    async transcribe(audio, mimeType) {
      const startedAt = Date.now();
      if (!gemini && !cloudflare) {
        return fallback ? fallback.transcribe(audio, mimeType) : null;
      }
      const converted = await transcode(audio);
      let speechAudio: Uint8Array | null = converted ?? (isWav(mimeType) ? audio : null);
      if (!speechAudio) {
        logger.warn('Speech audio could not be converted to WAV', { mimeType });
      } else if (speechAudio.byteLength > SPEECH_WAV_MAX_BYTES) {
        logger.warn('Speech clip exceeds the ten-minute transcription ceiling', {
          bytes: speechAudio.byteLength,
        });
        speechAudio = null;
      }
      if (!speechAudio) {
        return fallback ? fallback.transcribe(audio, mimeType) : null;
      }
      const clips = splitSpeechWav(speechAudio);
      if (!clips) {
        logger.warn('Speech clip could not be split for transcription', {
          bytes: speechAudio.byteLength,
        });
        return fallback ? fallback.transcribe(audio, mimeType) : null;
      }
      const texts: string[] = [];
      for (const clip of clips) {
        const remaining = SPEECH_TOTAL_TIMEOUT_MS - (Date.now() - startedAt);
        if (remaining <= 0) {
          logger.warn('Speech transcription exceeded its whole-turn deadline');
          return null;
        }
        const timeoutMs = Math.min(SPEECH_TIMEOUT_MS, remaining);
        let text: string | null = null;
        if (gemini) {
          const allowed = await reserveGemini().catch(() => false);
          if (allowed) {
            text = await transcribeGemini(clip, timeoutMs);
          } else {
            logger.warn('Gemini speech budget is spent; trying the next provider');
          }
        }
        if (!text && cloudflare) {
          const allowed = await reserveCloudflare().catch(() => false);
          if (allowed) {
            text = await transcribeCloudflare(clip, timeoutMs);
          } else {
            logger.warn('Cloudflare speech daily budget is spent; using the gateway fallback');
          }
        }
        if (!text && fallback) {
          text = await fallback.transcribe(clip, 'audio/wav');
        }
        if (!text) return null;
        texts.push(text.trim());
      }
      const joined = texts.join(' ').replace(/\s+/g, ' ').trim();
      return joined || null;
    },
    ...(gemini ? { understand: transcribeUnderstanding } : {}),
  };
}
