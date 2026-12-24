import { env } from '@/backend/config/env';
import { logger } from '@/backend/shared/logger';
import { AiChatProviderError } from '@/backend/shared/domain/ai-chat';

/**
 * The assistant's provider, spoken to over the OpenAI-compatible chat
 * completions API (ADR-0113, #817).
 *
 * The vendor is three environment variables and no code: `AI_CHAT_BASE_URL`,
 * `AI_CHAT_MODEL` and `AI_CHAT_API_KEY`. OpenCode's gateway and
 * `deepseek-v4.1-flash` are the defaults — the same endpoint and the same key
 * the agent pipeline answers with — and any other OpenAI-compatible base URL is
 * the escape hatch. Nothing here knows which vendor answered, which is the point.
 *
 * `x-opencode-session` is that gateway's own requirement: it answers
 * `400 MissingSessionID` without the header, which is why every call sends one.
 * Measured, not assumed: `scripts/agent-probe.mjs` streams a reply and a tool
 * call through this exact endpoint.
 *
 * The reply is streamed (`stream: true`) and yielded as text deltas, so the
 * route can answer SSE and the member reads the answer as it is written. A turn
 * is capped below the platform's function ceiling by the caller's `AbortSignal`.
 */

export const AI_CHAT_DEFAULT_BASE_URL = 'https://opencode.ai/inference/go/openai/v1';
export const AI_CHAT_DEFAULT_MODEL = 'deepseek-v4.1-flash';

/**
 * The second model, used only to judge a finished draft (ADR-0213). It never
 * writes member-facing text and never calls a tool: the calibrated judge in
 * `scripts/nour-evals` measured best here, and it sits in the cheapest tier.
 */
export const AI_CHAT_JUDGE_DEFAULT_MODEL = 'claude-haiku-5-5';

/**
 * The models that take audio. `deepseek-v4.1-flash` answers text and images but
 * not speech, so a voice note is transcribed first.
 *
 * One model, deliberately: `gemini-4-argon` was the second candidate and was
 * removed for cost. A single candidate makes the failure path honest - the
 * assistant says the note could not be transcribed instead of quietly paying a
 * second, dearer model for the same seconds of audio. Since ADR-0302 this is
 * the fallback behind Cloudflare Workers AI's Whisper, wired as a separate
 * `AiSpeechClient`; it still runs when that provider is unconfigured or capped.
 */
export const AI_CHAT_TRANSCRIBE_MODELS = ['mimo-v2.6-flash'];

/** What the gateway calls a container, from the type the browser reported. */
export function audioFormatFor(mimeType: string): string {
  const mime = mimeType.toLowerCase();
  if (mime.includes('wav')) return 'wav';
  if (mime.includes('ogg') || mime.includes('opus')) return 'ogg';
  if (mime.includes('webm')) return 'webm';
  if (mime.includes('mp4') || mime.includes('m4a') || mime.includes('aac')) return 'm4a';
  if (mime.includes('mpeg') || mime.includes('mp3')) return 'mp3';
  return 'wav';
}

export interface AiChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** One function call the model asked for, with its arguments as JSON text. */
export interface AiChatToolCall {
  id: string;
  name: string;
  /** The provider streams this as fragments; it is whole by the time it is yielded. */
  arguments: string;
}

/** A function declaration, as the OpenAI-compatible API names it. */
export interface AiChatTool {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

/** One piece of a user turn: words, or an image the model can see. */
export type AiChatContentPart =
  { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

/**
 * What a turn with tools is made of: the history, then the assistant's call and
 * the tool's answer, appended in the order the provider expects. A user turn is
 * words or parts, because a file the member attached is not a string (ADR-0127).
 */
export type AiChatWireMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | AiChatContentPart[] }
  | {
      role: 'assistant';
      content: string | null;
      tool_calls?: Array<{
        id: string;
        type: 'function';
        function: { name: string; arguments: string };
      }>;
    }
  | { role: 'tool'; tool_call_id: string; content: string };

/** A turn's frames: text as it is written, and the calls it asked for. */
export type AiChatStreamEvent =
  { type: 'text'; text: string } | { type: 'tool'; call: AiChatToolCall };

/**
 * The provider's own refusal carries the status that made it readable: an
 * exhausted free tier (429) or a billing wall (402). It is a state the thread
 * shows, not an outage. The class is declared in `backend/shared/domain/ai-chat`
 * because the service matches on it, and a service may not import a value from
 * `backend/clients`.
 */

export interface AiChatClient {
  readonly model: string;
  streamReply(messages: AiChatMessage[], signal: AbortSignal): AsyncGenerator<string, void, void>;
  /**
   * One answer, awaited rather than streamed. The turn never uses it; a
   * background step that reads a finished exchange does, because it has nobody
   * watching the words arrive and would only parse the frames back together.
   */
  reply(
    messages: AiChatMessage[],
    signal: AbortSignal,
    options?: { responseFormat?: { type: 'json_object' } }
  ): Promise<string>;
  /**
   * The same stream, with the tools the model may call. Text arrives as it is
   * written; a call arrives once its arguments are whole, which is why it is
   * emitted at the end of the frame rather than per fragment.
   */
  streamWithTools(
    messages: AiChatWireMessage[],
    tools: AiChatTool[],
    signal: AbortSignal
  ): AsyncGenerator<AiChatStreamEvent, void, void>;
  /**
   * A voice note, as the words said in it. `null` when no model on the list
   * would transcribe it, which the caller answers with a sentence rather than a
   * guessed transcript.
   */
  transcribe(audio: Uint8Array, mimeType: string): Promise<string | null>;
}

/** Whether a provider key is configured at all. No key means the assistant is off. */
export function aiChatConfigured(): boolean {
  return Boolean(env.aiChatApiKey);
}

/**
 * One line of an SSE body, or `null` for the keep-alives and the comments a
 * provider is free to send. Exported because the framing is the part worth
 * pinning in a test: a provider that answers `data: [DONE]` or splits a JSON
 * object across two chunks must not be read as an empty answer.
 */
export function sseData(line: string): string | null {
  if (!line.startsWith('data:')) return null;
  const data = line.slice('data:'.length).trim();
  return data === '' ? null : data;
}

/** The text a `chat.completion.chunk` carries, or `null` when it carries none. */
export function chunkText(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return null;

  const delta = (choices[0] as { delta?: unknown }).delta;
  if (typeof delta !== 'object' || delta === null) return null;

  const content = (delta as { content?: unknown }).content;
  return typeof content === 'string' && content.length > 0 ? content : null;
}

/**
 * The call fragments a chunk carries. A provider streams the arguments as a
 * string in pieces, keyed by index, and only the id/name on the first piece.
 */
export function chunkToolCalls(payload: unknown): Array<{
  index: number;
  id?: string;
  name?: string;
  arguments?: string;
}> {
  if (typeof payload !== 'object' || payload === null) return [];
  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return [];

  const delta = (choices[0] as { delta?: unknown }).delta;
  if (typeof delta !== 'object' || delta === null) return [];

  const calls = (delta as { tool_calls?: unknown }).tool_calls;
  if (!Array.isArray(calls)) return [];

  const fragments: Array<{ index: number; id?: string; name?: string; arguments?: string }> = [];
  for (const [position, call] of calls.entries()) {
    if (typeof call !== 'object' || call === null) continue;
    const raw = call as { index?: unknown; id?: unknown; function?: unknown };
    const fn = (typeof raw.function === 'object' && raw.function !== null ? raw.function : {}) as {
      name?: unknown;
      arguments?: unknown;
    };

    fragments.push({
      index: typeof raw.index === 'number' ? raw.index : position,
      ...(typeof raw.id === 'string' ? { id: raw.id } : {}),
      ...(typeof fn.name === 'string' ? { name: fn.name } : {}),
      ...(typeof fn.arguments === 'string' ? { arguments: fn.arguments } : {}),
    });
  }
  return fragments;
}

/**
 * One SSE body as the frames the turn reads: text as it arrives, then each
 * finished call once its arguments are whole. The accumulator is the reason a
 * call is not emitted per fragment — a half-written argument object is not an
 * argument object.
 */
async function* readEvents(
  body: ReadableStream<Uint8Array>
): AsyncGenerator<AiChatStreamEvent, void, void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const calls = new Map<number, AiChatToolCall>();
  let buffer = '';

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      // A chunk boundary can split a line, so only complete lines are read and
      // the remainder waits for the next chunk.
      for (;;) {
        const newline = buffer.indexOf('\n');
        if (newline === -1) break;
        const line = buffer.slice(0, newline).replace(/\r$/, '');
        buffer = buffer.slice(newline + 1);

        const data = sseData(line);
        if (data === null || data === '[DONE]') continue;

        let payload: unknown;
        try {
          payload = JSON.parse(data);
        } catch {
          logger.warn('Unreadable assistant stream frame');
          continue;
        }

        const text = chunkText(payload);
        if (text) yield { type: 'text', text };

        for (const fragment of chunkToolCalls(payload)) {
          const current = calls.get(fragment.index) ?? { id: '', name: '', arguments: '' };
          calls.set(fragment.index, {
            id: fragment.id ?? current.id,
            name: fragment.name ?? current.name,
            arguments: current.arguments + (fragment.arguments ?? ''),
          });
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }

  for (const call of calls.values()) {
    if (!call.name) continue;
    yield { type: 'tool', call: { ...call, id: call.id || `call_${call.name}` } };
  }
}

/**
 * One client on the configured endpoint and key. The only difference between
 * the writer and the judge is the model name, so a deployment can swap either
 * with an environment variable and no code.
 */
function buildClient(model: string): AiChatClient {
  const apiKey = env.aiChatApiKey as string;
  const baseUrl = (env.aiChatBaseUrl?.trim() || AI_CHAT_DEFAULT_BASE_URL).replace(/\/+$/, '');

  async function open(body: unknown, signal: AbortSignal): Promise<Response> {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        // The gateway refuses a call without a session name; the pipeline's own
        // helper sends one for the same reason.
        'x-opencode-session': 'assistant',
      },
      body: JSON.stringify(body),
      signal,
      cache: 'no-store',
    });

    if (!response.ok) {
      // The body names the provider's reason; it is logged, never sent to the
      // member, because it talks about quotas and keys rather than the app.
      const detail = await response.text().catch(() => '');
      const context = { status: response.status, detail: detail.slice(0, 500) };
      // A refused credential is the deployment's problem, not a busy provider:
      // it is loud, because every turn will fail the same way until it is fixed.
      if (response.status === 401 || response.status === 403) {
        logger.error('Assistant provider refused the credential', context);
      } else {
        logger.warn('Assistant provider refused a turn', context);
      }
      throw new AiChatProviderError(response.status);
    }

    if (!response.body) throw new AiChatProviderError(502);
    return response;
  }

  return {
    model,
    async *streamReply(messages, signal) {
      const response = await open({ model, messages, stream: true }, signal);
      for await (const event of readEvents(response.body as ReadableStream<Uint8Array>)) {
        if (event.type === 'text') yield event.text;
      }
    },

    async *streamWithTools(messages, tools, signal) {
      const response = await open({ model, messages, tools, stream: true }, signal);
      yield* readEvents(response.body as ReadableStream<Uint8Array>);
    },

    async reply(messages, signal, options) {
      const body: Record<string, unknown> = { model, messages, stream: false };
      if (options?.responseFormat) body.response_format = options.responseFormat;
      const response = await open(body, signal);
      const payload = (await response.json().catch(() => null)) as {
        choices?: Array<{ message?: { content?: unknown } }>;
      } | null;
      const text = String(payload?.choices?.[0]?.message?.content ?? '').trim();
      // An answer with no words is a failed call, not an empty one: the caller
      // cannot tell the difference between "nothing to say" and "nothing came
      // back", so it is refused here like a bodyless stream.
      if (!text) throw new AiChatProviderError(502);
      return text;
    },

    async transcribe(audio, mimeType) {
      const data = Buffer.from(audio).toString('base64');
      const format = audioFormatFor(mimeType);

      // Cheapest first, and a refusal steps over instead of ending the attempt —
      // the same rule the bridge's transcription list follows.
      for (const candidate of AI_CHAT_TRANSCRIBE_MODELS) {
        try {
          const response = await open(
            {
              model: candidate,
              messages: [
                {
                  role: 'user',
                  content: [
                    {
                      type: 'text',
                      text: [
                        'حوّل هذا الصوت إلى نص عربي حرفياً كما قيل.',
                        'لا تلخّص، لا تصحّح، لا تضف كلمات لم تُسمع.',
                        'إن كانت كلمة غير واضحة فاكتب [غير واضح] بدل تخمينها.',
                        'إن لم تسمع صوتاً فاكتب: صمت.',
                      ].join(' '),
                    },
                    { type: 'input_audio', input_audio: { data, format } },
                  ],
                },
              ],
            },
            AbortSignal.timeout(60_000)
          );

          const payload = (await response.json().catch(() => null)) as {
            choices?: Array<{ message?: { content?: unknown } }>;
          } | null;
          const text = String(payload?.choices?.[0]?.message?.content ?? '').trim();
          if (text) return text;

          logger.warn('Assistant transcription answered nothing', { model: candidate, format });
        } catch (error) {
          logger.warn('Assistant transcription model failed', {
            model: candidate,
            format,
            error: String(error),
          });
        }
      }

      return null;
    },
  };
}

/**
 * The configured writer, or `null` when no key is set. `null` is a supported
 * state: the thread reads, and the composer says the assistant is unavailable
 * rather than sending a request that is certain to fail.
 */
export function createAiChatClient(): AiChatClient | null {
  if (!env.aiChatApiKey) return null;
  return buildClient(env.aiChatModel?.trim() || AI_CHAT_DEFAULT_MODEL);
}

/**
 * The judge, on the same endpoint and key as the writer (ADR-0213). `null` when
 * no key is set, or when `AI_CHAT_JUDGE_MODEL` is explicitly set to `off` — a
 * deployment can then run the turn exactly as it did before the gate existed.
 */
export function createJudgeAiChatClient(): AiChatClient | null {
  if (!env.aiChatApiKey) return null;
  const configured = env.aiChatJudgeModel?.trim();
  if (configured?.toLowerCase() === 'off') return null;
  return buildClient(configured || AI_CHAT_JUDGE_DEFAULT_MODEL);
}
