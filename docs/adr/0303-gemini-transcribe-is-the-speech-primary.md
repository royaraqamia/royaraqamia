# Gemini Transcribe 1 is the speech primary, with Whisper as fallback

**Status:** accepted 2026-12-24. Amends
[ADR-0302](0302-speech-uses-cloudflare-whisper-with-go-fallback.md) and follows
the free-tier decision accepted by the owner for member voice notes.

## Context

ADR-0302 put Cloudflare Workers AI's Whisper large-v3-turbo ahead of the
OpenCode gateway's `mimo-v2.6-flash`. Before changing production again, the
owner asked for a head-to-head evaluation on public Arabic dialect clips. The
harness is `scripts/speech-eval/run.mjs`; clips and results stay outside git.

On 28 public clips (Syrian, Egyptian, Gulf/Saudi, Maghrebi/Moroccan and MSA;
no Iraqi group yet), the same 16 kHz WAV bytes gave:

| Dialect           | Gemini WER | Whisper WER |
| ----------------- | ---------: | ----------: |
| Syrian            |      16.0% |       18.0% |
| Egyptian          |      16.2% |       35.5% |
| Gulf/Saudi        |      60.5% |       81.1% |
| Maghrebi/Moroccan |      39.6% |       82.8% |
| MSA               |      28.8% |       18.3% |
| **Overall**       |  **31.3%** |   **46.9%** |

Gemini was also faster (about 0.69 s mean vs 2.22 s). The sample is small and
some references are weak, so this is a directional result, not a dialect
guarantee; it is enough to prefer Gemini for dialect Arabic and keep Whisper as
the fallback.

## Decision

1. **Gemini Transcribe 1 is the primary when configured.**
   `gemini-transcribe-1` runs through the Gemini API's `generateContent` with
   inline WAV, `mode: "VERBATIM"` and a small custom vocabulary for currency
   terms. The model auto-detects language and code-switching; no `ar-EG` hint is
   forced because the docs list only Arabic (Egypt) as a locale and a forced
   hint could bias Syrian speech.
2. **The free tier is bounded in code.** Google AI Studio's free tier needs no
   credit card; `gemini-transcribe-1` allows 30 RPM, 100k TPM and 300 RPD, and
   free-tier content may be used to improve Google's products — accepted by the
   owner for member voice notes. The client caps at 25 clips/minute and 280
   clips/day through the fail-closed sliding-window limiter. Use a project with
   no billing enabled; a spent cap or a 429 steps down.
3. **The chain is Gemini → Cloudflare Whisper → OpenCode Mimo.** A missing
   Gemini key skips to Cloudflare; a missing Cloudflare credential skips to the
   gateway. Each rung keeps its own budget gate and its own warning. The
   existing `AiSpeechClient` seam and the 16 kHz mono WAV / one-minute ceiling
   are unchanged.
4. **The evaluation harness stays in the repository.** `scripts/speech-eval/run.mjs`
   reads a local manifest, calls both providers on the same bytes, and writes
   WER/CER plus side-by-side transcripts. Public clips are not committed; their
   sources and licenses are recorded in the harness README and the local
   manifest.

## Consequences

- Dialect voice notes get the stronger model at no direct cost while the free
  tier is respected; MSA can still fall back to Whisper when Gemini is capped or
  refuses.
- The Gemini key is a new secret (`AI_SPEECH_GEMINI_API_KEY`) on a no-billing
  project; without it, behaviour is exactly ADR-0302.
- The free tier is rate-limited and not an SLA; the fallback chain is what keeps
  a turn answerable when the quota is spent.
- The first evaluation has no Iraqi group and only 28 clips. Add consented
  production-like clips and Iraqi samples before treating the WER table as a
  final dialect ranking.
