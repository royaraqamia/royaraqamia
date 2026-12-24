# Long voice notes and general audio messages are read within a bounded ceiling

**Status:** accepted 2026-12-24. Amends
[ADR-0126](0126-a-voice-note-is-transcribed-not-heard.md),
[ADR-0127](0127-a-voice-note-is-the-same-in-every-thread.md),
[ADR-0302](0302-speech-uses-cloudflare-whisper-with-go-fallback.md) and
[ADR-0303](0303-gemini-transcribe-is-the-primary.md). Closes #2794.

## Context

The voice-note ceiling had been one minute because every provider took one
clip, so a longer recording was refused with the transcription sentence before
any model saw it. General `audio/*` attachments were also pushed through the
speech transcriber, which turned music or ambient sound into a refusal or a
low-value transcript. Members can now attach audio from the device and ask
about it, and can record notes longer than a minute.

## Decision

1. **The recorder and the API share a ten-minute safety ceiling.** A 10-minute
   16 kHz mono WAV is about 19.2 MB, inside the 25 MB per-file maximum. The
   real limit remains the member's per-file allowance (`chat_attachment_file_bytes`)
   through `chatVoiceNoteMaxMs`, and the server byte guard refuses anything
   over `CHAT_VOICE_NOTE_MAX_UPLOAD_BYTES` before a download or provider call.
   The stored-object trigger in `20270347000000_chat_voice_note_ten_minute_ceiling.sql`
   raises the database guard to the same number; the owner applies the pending
   migration when merging.
2. **Long speech is split into one-minute WAV chunks.** `AiSpeechClient`
   converts to 16 kHz mono WAV once, splits it into bounded clips and sends each
   clip through the existing chain: Gemini Transcribe 1 → Cloudflare Whisper →
   OpenCode gateway. It is capped at eleven chunks and a 45-second whole-turn
   deadline, and a failed chunk refuses the whole reading rather than passing a
   partial or guessed transcript to the model. Each chunk keeps its own free
   budget reservation.
3. **General audio messages use Gemini Helium on the existing free-tier key.**
   `gemini-helium` accepts audio and understands non-speech sound. It runs with
   its own fail-closed budget (5 requests/minute, 20 requests/day) and the same
   10-minute/25 MB ceiling. Without a Gemini key the speech transcriber remains
   the fallback, as before. The reading is labelled `[ملف صوتي]` and carries a
   system note saying it is a description, not the member's words.
4. **The transcript/reading stays in the backend and is never drawn in the
   thread.** The audio bubble already hides the stored body (`chat-message-list`
   keeps a recording's transcript out of its bubble and out of the thread
   preview). The body still gives later turns and search the words; the UI shows
   the player only.
5. **The refusal sentence is unchanged.** An over-cap file returns
   «لم أستطع تحويل الصوت إلى نص. أعد إرساله أو اكتبه.» without a provider call;
   an empty/failed provider answer does too, never an empty prompt or invented
   text. The voice-note path keeps writing the transcript into the message body
   and the `[تسجيل صوتي]` part exactly as ADR-0126 decided.
6. **Telegram voice notes share the ceiling.** The door checks
   `CHAT_VOICE_NOTE_MAX_MS` instead of a hard-coded 60 seconds, so a forwarded
   voice note under the ten-minute bound reaches the same transcription path.

## Consequences

- Two active members fit comfortably inside the free daily caps: a 10-minute
  note costs at most 10 Gemini Transcribe requests (or Cloudflare clips), and a
  music attachment one Gemini Helium call.
- Long notes cost more provider calls and take longer; the recorder's preview
  and the turn's deadline keep the member informed and bounded.
- The free tiers are not an SLA; when a cap is spent the member gets the honest
  refusal sentence instead of a partial answer.
- General audio understanding is only as good as the model's description; the
  prompt asks it to transcribe speech literally and describe non-speech without
  inventing speech.
- The per-file allowance still defaults to 10 MiB, so a member on the default
  setting records roughly five minutes until the owner raises that setting; the
  contract ceiling is ten minutes.
