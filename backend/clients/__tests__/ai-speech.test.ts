import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  CLOUDFLARE_SPEECH_MODEL,
  SPEECH_INITIAL_PROMPT,
  SPEECH_WAV_MAX_BYTES,
  cloudflareSpeechText,
  createAiSpeechClient,
} from '@/backend/clients/ai-speech';

describe('cloudflareSpeechText', () => {
  it('reads the wrapped Workers AI result and a bare body', () => {
    expect(cloudflareSpeechText({ success: true, result: { text: ' مرحبا ' } })).toBe('مرحبا');
    expect(cloudflareSpeechText({ text: 'أهلاً' })).toBe('أهلاً');
    expect(cloudflareSpeechText({ success: false, result: { text: 'لا' } })).toBeNull();
    expect(cloudflareSpeechText({ success: true, result: { text: '   ' } })).toBeNull();
    expect(cloudflareSpeechText(null)).toBeNull();
  });
});

describe('the speech client', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('is off with no primary and no fallback, and falls back when Cloudflare is unconfigured', async () => {
    vi.stubEnv('AI_SPEECH_ACCOUNT_ID', '');
    vi.stubEnv('AI_SPEECH_API_KEY', '');
    expect(createAiSpeechClient()).toBeNull();

    const fallback = { transcribe: vi.fn(async () => 'من البوابة') };
    const client = createAiSpeechClient({ fallback });
    expect(await client!.transcribe(new Uint8Array([1]), 'audio/wav')).toBe('من البوابة');
    expect(fallback.transcribe).toHaveBeenCalledTimes(1);
  });

  it('prefers Cloudflare Whisper on normalized WAV and keeps the dialect prompt', async () => {
    const calls: { url: string; body: Record<string, unknown>; headers: Record<string, string> }[] =
      [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({
          url,
          body: JSON.parse(String(init.body)) as Record<string, unknown>,
          headers: init.headers as Record<string, string>,
        });
        return new Response(JSON.stringify({ success: true, result: { text: 'مرحبا' } }), {
          status: 200,
        });
      })
    );

    const fallback = { transcribe: vi.fn(async () => 'لا يُستعمل') };
    const client = createAiSpeechClient({
      accountId: 'account-1',
      apiKey: 'secret',
      fallback,
      transcode: async () => new Uint8Array([1, 2, 3]),
      reserve: async () => true,
    });

    expect(await client!.transcribe(new Uint8Array([9, 9]), 'audio/ogg')).toBe('مرحبا');
    expect(fallback.transcribe).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toContain('/accounts/account-1/ai/run/');
    expect(calls[0]?.url).toContain(CLOUDFLARE_SPEECH_MODEL);
    expect(calls[0]?.headers.Authorization).toBe('Bearer secret');
    expect(calls[0]?.body).toMatchObject({
      audio: Buffer.from([1, 2, 3]).toString('base64'),
      task: 'transcribe',
      language: 'ar',
      vad_filter: true,
      initial_prompt: SPEECH_INITIAL_PROMPT,
      condition_on_previous_text: false,
    });
  });

  it('falls back when the daily budget refuses, without calling Cloudflare', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const fallback = { transcribe: vi.fn(async () => 'من البوابة') };
    const client = createAiSpeechClient({
      accountId: 'account-1',
      apiKey: 'secret',
      fallback,
      transcode: async () => new Uint8Array([1]),
      reserve: async () => false,
    });

    expect(await client!.transcribe(new Uint8Array([9]), 'audio/ogg')).toBe('من البوابة');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('falls back on a Cloudflare refusal or an empty answer', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fallback = { transcribe: vi.fn(async () => 'من البوابة') };
    const client = createAiSpeechClient({
      accountId: 'account-1',
      apiKey: 'secret',
      fallback,
      transcode: async () => new Uint8Array([1]),
      reserve: async () => true,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('quota', { status: 429 }))
    );
    expect(await client!.transcribe(new Uint8Array([9]), 'audio/ogg')).toBe('من البوابة');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ success: true, result: { text: '' } })))
    );
    expect(await client!.transcribe(new Uint8Array([9]), 'audio/ogg')).toBe('من البوابة');
  });

  it('refuses a clip over the one-minute WAV ceiling before calling the paid path', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const fallback = { transcribe: vi.fn(async () => 'من البوابة') };
    const client = createAiSpeechClient({
      accountId: 'account-1',
      apiKey: 'secret',
      fallback,
      transcode: async () => new Uint8Array(SPEECH_WAV_MAX_BYTES + 1),
      reserve: async () => true,
    });

    expect(await client!.transcribe(new Uint8Array([9]), 'audio/ogg')).toBe('من البوابة');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('uses a WAV as-is when conversion is unavailable, as long as it fits the ceiling', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ success: true, result: { text: 'وصل' } }), { status: 200 })
    );
    vi.stubGlobal('fetch', fetchMock);
    const client = createAiSpeechClient({
      accountId: 'account-1',
      apiKey: 'secret',
      transcode: async () => null,
      reserve: async () => true,
    });

    expect(await client!.transcribe(new Uint8Array([10, 20, 30]), 'audio/wav; codecs=1')).toBe(
      'وصل'
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
