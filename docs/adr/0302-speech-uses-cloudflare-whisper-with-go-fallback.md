# Speech uses Cloudflare Whisper with the OpenCode Go fallback

**Status:** accepted 2026-12-24. Amends the transcription model choice of
[ADR-0126](0126-a-voice-note-is-transcribed-not-heard.md) and follows the
second-provider rule of [ADR-0190](0190-the-embedding-provider-is-its-own-credential.md).
Amended by [ADR-0303](0303-gemini-transcribe-is-the-speech-primary.md): Gemini
Transcribe 1 runs ahead of Whisper when its free-tier key is configured.

## Context

Voice notes were transcribed by the OpenCode gateway's `mimo-v2.6-flash` through
a chat-completions prompt. In production a Syrian voice note came back with
wrong names and currency amounts (`كأس` for `كمان`, `خمسة ريال` where the
speaker said `خمسين ليرة`), and the assistant then had to answer contradictory
text. The gateway on the current plan has no second Arabic audio model: ADR-0126
removed `gemini-4-argon` for cost. Prompting the chat model harder does not turn
it into an Arabic dialect ASR.

The owner's constraint is **no new direct cost**: no additional subscription and
no pay-per-use that can grow unexpectedly. The deployment already has a
Cloudflare account for R2 and the embeddings of ADR-0190.

## Decision

1. **Cloudflare Workers AI Whisper large-v3-turbo is the primary speech
   provider.** `@cf/openai/whisper-large-v3-turbo` runs on the existing Cloudflare
   account, has zero data retention on its model page, and costs 46.63 Neurons
   per audio minute against a recurring free allocation of 10,000 Neurons/day.
   The model is multilingual: MSA and the main Arabic dialects share it, with
   quality varying by dialect, accent and audio quality. It is not Syrian-only.
2. **The OpenCode Go `mimo-v2.6-flash` stays as the fallback.** A missing
   `AI_SPEECH_ACCOUNT_ID`/`AI_SPEECH_API_KEY`, a spent daily cap, a refusal or an
   empty transcript falls back to the gateway client. Voice notes never fail
   because the primary is unavailable, and the fallback has no marginal bill.
3. **A hard daily clip cap bounds the free allocation.** Every clip is converted
   to 16 kHz mono WAV and refused if it exceeds the one-minute ceiling
   (`CHAT_VOICE_NOTE_MAX_BYTES`), so one clip costs at most 46.63 Neurons.
   `CLOUDFLARE_SPEECH_DAILY_CLIPS` is 193, keeping the day below 9,000 Neurons
   and leaving 1,000 for the embedding traffic on the same account. The budget is
   reserved before the call through the existing sliding-window limiter with
   `failClosed: true`; no reservation means no Cloudflare call.
4. **The runtime image already has ffmpeg.** The motion renderer installed it
   (ADR-0215), so Telegram OGG/Opus and browser containers are converted to WAV
   before the primary call with no new binary or service. If conversion fails
   for a WAV, the WAV is sent as-is when it fits the ceiling.
5. **The decoder is biased for Arabic as spoken.** `language: "ar"`,
   `vad_filter: true`, `condition_on_previous_text: false` and an
   `initial_prompt` naming Levantine/Syrian, Egyptian, Gulf and Maghrebi speech
   and the common currency words. The prompt asks for literal transcription and
   forbids repairing names, numbers and currencies.
6. **The speech seam is separate from the chat client.**
   `AiSpeechClient` in `backend/clients/ai-speech.ts` is wired in
   `backend/config/chat.ts`; `ChatAgentService` uses it when present and keeps
   its existing `client.transcribe` path when absent. The provider is therefore
   an environment decision, not a rewrite of the turn.

## Consequences

- No new vendor or subscription: the Cloudflare account and the free daily
  allocation already exist, and the daily cap makes a paid-plan overrun
  impossible from this path.
- The key needs Workers AI Run permission, which is a scope change on the
  existing account; empty credentials keep the previous behaviour.
- The image sends at most a one-minute WAV per primary call; Telegram voice notes
  already enforce the same ceiling at the door.
- Whisper large-v3-turbo is a multilingual model, not a Syrian fine-tune. Its
  gain must be measured on a consented Syrian-dialect eval set before claiming a
  quality figure; the env switch makes that comparison reversible.
- A failed primary call still costs one reserved clip from the daily budget,
  which is deliberately conservative: the cap can only under-spend, never
  over-spend.

## Considered options

- **Keep `mimo-v2.6-flash` as primary.** Rejected: it is the source of the
  reported dialect errors, and no other audio model is included on the current
  gateway plan.
- **Google AI Studio free tier.** Rejected for the same reason as ADR-0190:
  free-tier content is used to improve the vendor's products, and member voice
  notes are not that price.
- **Azure/Deepgram/other trial credits.** Rejected: expiring credits and a new
  billing relationship are not a long-term zero-cost architecture. Cloudflare
  already hosts the embeddings and R2.
- **Self-host Whisper on the shared 8 GB VPS.** Rejected: no GPU, production
  shares the CPU and memory, and a one-minute clip would compete with turns.
