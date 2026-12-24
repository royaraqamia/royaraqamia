import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  AUDIO_UNDERSTAND_PROMPT,
  CLOUDFLARE_SPEECH_MODEL,
  GEMINI_AUDIO_MODEL,
  GEMINI_SPEECH_CUSTOM_VOCABULARY,
  GEMINI_SPEECH_MODEL,
  SPEECH_CLIP_MAX_MS,
  SPEECH_CLIP_WAV_MAX_BYTES,
  SPEECH_INITIAL_PROMPT,
  SPEECH_WAV_MAX_BYTES,
  cloudflareSpeechText,
  createAiSpeechClient,
  geminiAudioMimeType,
  geminiSpeechText,
  splitSpeechWav,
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

describe('geminiSpeechText', () => {
  it('joins audio transcription parts and falls back to part text', () => {
    expect(
      geminiSpeechText({
        candidates: [
          {
            content: {
              parts: [
                { audioTranscription: { text: 'مرحبا' } },
                { text: 'بك' },
                { audioTranscription: { text: '  ' } },
              ],
            },
          },
        ],
      })
    ).toBe('مرحبا بك');
    expect(geminiSpeechText({ candidates: [] })).toBeNull();
    expect(geminiSpeechText(null)).toBeNull();
  });
});

describe('the speech client', () => {
  beforeEach(() => {
    vi.stubEnv('AI_SPEECH_GEMINI_API_KEY', '');
    vi.stubEnv('AI_SPEECH_ACCOUNT_ID', '');
    vi.stubEnv('AI_SPEECH_API_KEY', '');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('is off with no primary and no fallback, and falls back when Cloudflare is unconfigured', async () => {
    expect(createAiSpeechClient()).toBeNull();

    const fallback = { transcribe: vi.fn(async () => 'من البوابة') };
    const client = createAiSpeechClient({ fallback });
    expect(await client!.transcribe(new Uint8Array([1]), 'audio/wav')).toBe('من البوابة');
    expect(fallback.transcribe).toHaveBeenCalledTimes(1);
  });

  it('prefers Gemini Transcribe 1 when its key is present and sends verbatim config', async () => {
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
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ audioTranscription: { text: 'من جيميناي' } }] } }],
          }),
          { status: 200 }
        );
      })
    );

    const fallback = { transcribe: vi.fn(async () => 'لا يُستعمل') };
    const client = createAiSpeechClient({
      geminiApiKey: 'gemini-secret',
      accountId: 'account-1',
      apiKey: 'cloudflare-secret',
      fallback,
      transcode: async () => new Uint8Array([1, 2, 3]),
      reserveGemini: async () => true,
      reserve: async () => true,
    });

    expect(await client!.transcribe(new Uint8Array([9, 9]), 'audio/ogg')).toBe('من جيميناي');
    expect(fallback.transcribe).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toContain(`/models/${GEMINI_SPEECH_MODEL}:generateContent`);
    expect(calls[0]?.headers['x-goog-api-key']).toBe('gemini-secret');
    expect(calls[0]?.body).toMatchObject({
      contents: [
        {
          parts: [
            {
              inlineData: {
                mimeType: 'audio/wav',
                data: Buffer.from([1, 2, 3]).toString('base64'),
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
    });
  });

  it('steps from Gemini to Cloudflare when Gemini refuses, then to the gateway', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        urls.push(url);
        if (url.includes('generativelanguage')) return new Response('quota', { status: 429 });
        return new Response(JSON.stringify({ success: true, result: { text: 'من كلاودفلير' } }), {
          status: 200,
        });
      })
    );
    const fallback = { transcribe: vi.fn(async () => 'من البوابة') };
    const client = createAiSpeechClient({
      geminiApiKey: 'gemini-secret',
      accountId: 'account-1',
      apiKey: 'cloudflare-secret',
      fallback,
      transcode: async () => new Uint8Array([1]),
      reserveGemini: async () => true,
      reserve: async () => true,
    });

    expect(await client!.transcribe(new Uint8Array([9]), 'audio/ogg')).toBe('من كلاودفلير');
    expect(urls).toHaveLength(2);
    expect(urls[0]).toContain('generativelanguage');
    expect(urls[1]).toContain('/accounts/account-1/ai/run/');
    expect(fallback.transcribe).not.toHaveBeenCalled();
  });

  it('skips Gemini when its budget is spent and still tries Cloudflare', async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        urls.push(url);
        return new Response(JSON.stringify({ success: true, result: { text: 'من كلاودفلير' } }), {
          status: 200,
        });
      })
    );
    const client = createAiSpeechClient({
      geminiApiKey: 'gemini-secret',
      accountId: 'account-1',
      apiKey: 'cloudflare-secret',
      transcode: async () => new Uint8Array([1]),
      reserveGemini: async () => false,
      reserve: async () => true,
    });

    expect(await client!.transcribe(new Uint8Array([9]), 'audio/ogg')).toBe('من كلاودفلير');
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain('/accounts/account-1/ai/run/');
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

/** A tiny valid 16 kHz mono 16-bit WAV of the requested length. */
function wavOfSeconds(seconds: number): Uint8Array {
  const dataBytes = seconds * 32_000;
  const bytes = new Uint8Array(44 + dataBytes);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1)
      bytes[offset + index] = value.charCodeAt(index);
  };
  text(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16_000, true);
  view.setUint32(28, 32_000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, dataBytes, true);
  return bytes;
}

describe('splitSpeechWav and Gemini audio MIME', () => {
  it('splits a long note into one-minute provider clips', () => {
    const clips = splitSpeechWav(wavOfSeconds(125));
    expect(clips).not.toBeNull();
    expect(clips).toHaveLength(Math.ceil(125 / (SPEECH_CLIP_MAX_MS / 1_000)));
    for (const clip of clips ?? [])
      expect(clip.byteLength).toBeLessThanOrEqual(SPEECH_CLIP_WAV_MAX_BYTES);
    expect(clips?.[0]?.byteLength).toBe(SPEECH_CLIP_WAV_MAX_BYTES);
    expect(splitSpeechWav(new Uint8Array([1, 2, 3]))).toEqual([new Uint8Array([1, 2, 3])]);
    expect(splitSpeechWav(new Uint8Array(SPEECH_WAV_MAX_BYTES + 1))).toBeNull();
  });

  it('maps the browser MIME spellings for Gemini audio input', () => {
    expect(geminiAudioMimeType('audio/x-wav')).toBe('audio/wav');
    expect(geminiAudioMimeType('audio/mpeg')).toBe('audio/mp3');
    expect(geminiAudioMimeType('audio/x-m4a')).toBe('audio/m4a');
    expect(geminiAudioMimeType('audio/opus')).toBe('audio/ogg');
    expect(geminiAudioMimeType('audio/ogg; codecs=opus')).toBe('audio/ogg');
  });
});

describe('long audio transcription and understanding', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('sends a long note as bounded one-minute clips and joins the readings in order', async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ audioTranscription: { text: `جزء ${bodies.length}` } }],
                },
              },
            ],
          }),
          { status: 200 }
        );
      })
    );
    const reserveGemini = vi.fn(async () => true);
    const client = createAiSpeechClient({
      geminiApiKey: 'gemini-secret',
      reserveGemini,
      reserveGeminiAudio: async () => true,
      transcode: async () => wavOfSeconds(120),
    });

    expect(await client!.transcribe(new Uint8Array([9]), 'audio/ogg')).toBe('جزء 1 جزء 2');
    expect(reserveGemini).toHaveBeenCalledTimes(2);
    expect(bodies).toHaveLength(2);
    for (const body of bodies) {
      const content = (body.contents as [{ parts: [{ inlineData: { data: string } }] }])[0];
      const audio = Buffer.from(content.parts[0].inlineData.data, 'base64');
      expect(audio.byteLength).toBeLessThanOrEqual(SPEECH_CLIP_WAV_MAX_BYTES);
    }
  });

  it('uses Gemini Helium on the existing key for a general audio file', async () => {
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
        return new Response(
          JSON.stringify({ candidates: [{ content: { parts: [{ text: 'موسيقى هادئة' }] } }] }),
          { status: 200 }
        );
      })
    );
    const client = createAiSpeechClient({
      geminiApiKey: 'gemini-secret',
      reserve: async () => true,
      reserveGeminiAudio: async () => true,
    });

    expect(await client!.understand!(new Uint8Array([1, 2, 3]), 'audio/mpeg')).toBe('موسيقى هادئة');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toContain(`/models/${GEMINI_AUDIO_MODEL}:generateContent`);
    expect(calls[0]?.headers['x-goog-api-key']).toBe('gemini-secret');
    expect(calls[0]?.body).toMatchObject({
      contents: [
        {
          parts: [
            {
              inlineData: {
                mimeType: 'audio/mp3',
                data: Buffer.from([1, 2, 3]).toString('base64'),
              },
            },
            { text: AUDIO_UNDERSTAND_PROMPT },
          ],
        },
      ],
    });
  });

  it('refuses an audio-understanding call when its free cap is spent or the file is over cap', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const capped = createAiSpeechClient({
      geminiApiKey: 'gemini-secret',
      reserveGeminiAudio: async () => false,
    });
    expect(await capped!.understand!(new Uint8Array([1]), 'audio/mpeg')).toBeNull();

    const over = createAiSpeechClient({
      geminiApiKey: 'gemini-secret',
      reserveGeminiAudio: async () => true,
    });
    expect(
      await over!.understand!(new Uint8Array(SPEECH_WAV_MAX_BYTES + 1), 'audio/mpeg')
    ).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
