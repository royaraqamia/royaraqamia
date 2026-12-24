# Speech evaluation harness

Compares speech-to-text providers on the same local clips before any production
change. Clips and results stay outside git; only this harness is committed.

## Run

```bash
node scripts/speech-eval/run.mjs \
  --manifest /tmp/opencode/speech-eval/manifest.json \
  --out /tmp/opencode/speech-eval/results.json \
  --providers gemini,whisper
```

Environment:

- Gemini: `GEMINI_API_KEY` or `AI_SPEECH_GEMINI_API_KEY`
- Cloudflare: `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN`, or
  `AI_SPEECH_ACCOUNT_ID` + `AI_SPEECH_API_KEY`

Optional flags: `--dialect syrian`, `--limit 5`. The harness writes the JSON
result to `--out` and `transcripts.md` beside it.

## Public clip set

The first pass uses short, transcribed clips from Hugging Face datasets, stored
under `/tmp/opencode/speech-eval/clips` with provenance in `manifest.json`:

| Dialect           | Dataset                                 | License / use                           |
| ----------------- | --------------------------------------- | --------------------------------------- |
| Syrian            | `Overtech/syrian-arabic-speech-dataset` | SYRA research/evaluation/non-commercial |
| Egyptian          | `ArabicSpeech/MGB-3`                    | MGB-3 research challenge corpus         |
| Gulf/Saudi        | `badrex/arabic-speech-SADA22-Khaliji`   | CC-BY-NC-SA-4.0                         |
| Maghrebi/Moroccan | `ArabicSpeech/MGB-5`                    | MGB-5 research challenge corpus         |
| MSA               | `badrex/arabic-speech-SADA22-MSA`       | CC-BY-NC-SA-4.0                         |

These clips are for internal evaluation only and are not redistributed. Replace
them with consented production-like clips before making a final dialect claim.
