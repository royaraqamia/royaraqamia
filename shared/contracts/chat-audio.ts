/**
 * The voice note's audio shape, kept apart from the chat contract.
 *
 * The shell's chat player estimates a WAV's length on every route, and
 * `shared/contracts/chat.ts` carries the message schemas, Zod and the agent
 * contracts. Importing a number from there would put all of that into the shell
 * bundle; this module has no imports at all. The chat contract re-exports these
 * so existing callers keep one source (ADR-0254).
 */

/**
 * The clip's sample rate. 16 kHz mono is what speech needs; at 24 kHz the same
 * clip is half again as large for no gain in transcription. At 16 kHz a full
 * sixty-second note is about 1.9 MB, well inside the per-file allowance.
 */
export const CHAT_VOICE_NOTE_SAMPLE_RATE = 16_000;

/** What a recorded second costs in the WAV: mono, 16-bit PCM. */
export const CHAT_VOICE_NOTE_BYTES_PER_SECOND = CHAT_VOICE_NOTE_SAMPLE_RATE * 2;

/**
 * The shape a clip carries with it. Peaks are computed once, when the
 * file is sent, so every bubble draws the waveform before its bytes are read —
 * the same way a voice note's shape is known before it is played.
 *
 * 40 bars is what both the bubble and the floating bar draw. The ceiling is
 * wider than that so a future player can ask for a finer shape without a
 * migration; the schema still refuses a payload that is not a normalised bar.
 */
export const CHAT_AUDIO_PEAKS_BARS = 40;
export const CHAT_AUDIO_PEAKS_MAX = 64;

/**
 * The longest clip whose peaks are computed at send time. Decoding is
 * uncompressed PCM — about 20 MB per minute of 44.1 kHz stereo — so a long
 * upload starts without a shape rather than risking the phone's memory. Beyond
 * this the player decodes lazily on the first play, as it always has.
 */
export const CHAT_AUDIO_PEAKS_MAX_MS = 2 * 60 * 1_000;
