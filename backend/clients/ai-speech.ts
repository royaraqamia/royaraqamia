import { spawn } from 'node:child_process';

import { env } from '@/backend/config/env';
import { logger } from '@/backend/shared/logger';
import { CHAT_VOICE_NOTE_MAX_BYTES } from '@/shared/contracts/chat-constants';

/**
 * The assistant's speech-to-text seam (ADR-0302).
 *
 * Transcription is its own provider, not a mode of the chat model. The OpenCode
 * gateway answers chat and vision but has no Arabic dialect ASR worth the name;
 * Cloudflare Workers AI carries Whisper large-v3-turbo on the account already
 * used for R2 and embeddings. The gateway's `mimo-v2.6-flash` remains the
 * fallback for a missing credential, a capped day or a provider refusal, so a
 * voice note still gets an answer at zero marginal cost.
 *
 * `reserve` is the daily budget gate. A minute of Whisper large-v3-turbo costs
 * 46.63 Neurons against a 10,000-Neuron free allocation; 193 one-minute clips
 * stay under the 9,000-Neuron cap this deployment spends, leaving headroom for
 * the embedding traffic on the same account. If the gate is closed the primary
 * is never called.
 */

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
 * Bias the decoder toward literal Arabic as spoken, across dialects. Whisper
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
  accountId?: string;
  apiKey?: string;
  model?: string;
  /** The OpenCode Go transcription client used when the primary is out. */
  fallback?: Pick<AiSpeechClient, 'transcribe'> | null;
  /** Reserve one bounded clip from the daily Cloudflare allowance. */
  reserve?: () => Promise<boolean>;
  /** Tests inject a fake; production uses ffmpeg from the runtime image. */
  transcode?: (audio: Uint8Array) => Promise<Uint8Array | null>;
}

/**
 * Convert any uploaded/bridged audio to the 16 kHz mono WAV the speech provider
 * reads. The runtime image already carries ffmpeg for the motion renderer, so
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

function isWav(mimeType: string): boolean {
  const mime = mimeType.trim().toLowerCase();
  return mime.includes('wav') || mime.includes('wave');
}

/**
 * The configured speech client, or `null` when neither the Cloudflare primary
 * nor the gateway fallback is available. Missing Cloudflare credentials are a
 * supported state: every note goes through the fallback, as before ADR-0302.
 */
export function createAiSpeechClient(options: AiSpeechClientOptions = {}): AiSpeechClient | null {
  const accountId = (options.accountId ?? env.aiSpeechAccountId)?.trim();
  const apiKey = (options.apiKey ?? env.aiSpeechApiKey)?.trim();
  const model = options.model?.trim() || CLOUDFLARE_SPEECH_MODEL;
  const fallback = options.fallback ?? null;
  const primary = accountId && apiKey ? { accountId, apiKey, model } : null;
  if (!primary && !fallback) return null;

  const transcode = options.transcode ?? transcodeToWav;
  const reserve = options.reserve ?? (async () => true);

  async function transcribeCloudflare(audio: Uint8Array): Promise<string | null> {
    const baseUrl = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(primary!.accountId)}/ai/run/${primary!.model}`;
    let response: Response;
    try {
      response = await fetch(baseUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${primary!.apiKey}`,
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
      logger.warn('Cloudflare speech transcription failed', { model, error: String(error) });
      return null;
    }

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      logger.warn('Cloudflare speech transcription refused', {
        status: response.status,
        model,
        detail: detail.slice(0, 300),
      });
      return null;
    }

    const payload = await response.json().catch(() => null);
    const text = cloudflareSpeechText(payload);
    if (!text) {
      logger.warn('Cloudflare speech transcription answered nothing', { model });
      return null;
    }
    return text;
  }

  return {
    async transcribe(audio, mimeType) {
      if (primary) {
        const allowed = await reserve().catch(() => false);
        if (allowed) {
          const converted = await transcode(audio);
          const speechAudio = converted ?? (isWav(mimeType) ? audio : null);
          if (speechAudio && speechAudio.byteLength <= SPEECH_WAV_MAX_BYTES) {
            const text = await transcribeCloudflare(speechAudio);
            if (text) return text;
          } else if (!speechAudio) {
            logger.warn('Speech audio could not be converted to WAV', { mimeType });
          } else {
            logger.warn('Speech clip exceeds the one-minute transcription ceiling', {
              bytes: speechAudio.byteLength,
            });
          }
        } else {
          logger.warn('Cloudflare speech daily budget is spent; using the gateway fallback');
        }
      }

      return fallback ? fallback.transcribe(audio, mimeType) : null;
    },
  };
}
