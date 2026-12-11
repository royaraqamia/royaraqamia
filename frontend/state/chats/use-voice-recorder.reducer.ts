/** Bars kept for the live waveform. */
export const VOICE_LEVEL_BARS = 32;

/**
 * How many 100 ms readings the bar keeps. The bar draws `VOICE_LEVEL_BARS` of
 * them at a time, rescaled, so the shape it shows is the whole capture rather
 * than the last three seconds — a minute is 600 readings, and the ceiling is
 * 60 s (`shared/contracts/chat`), so this is the cap with room to spare.
 */
export const VOICE_LEVEL_HISTORY_MAX = 1_200;

/**
 * One capture, from the permission prompt to the WAV: the microphone running,
 * the timer and meter the bar draws while it does, the pause a locked
 * recording can take, the re-render that follows, and the one sentence a
 * refusal, an interrupt or a tap leaves behind.
 *
 * The fields move together inside `start`/`finish` — a capture sets three of
 * them in one burst, and a failed one wrote another pair — so they are one
 * state here, and the clock is passed in rather than read.
 */
export interface VoiceRecorderData {
  isRecording: boolean;
  /** The capture is open but no audio is being written. */
  isPaused: boolean;
  isPreparing: boolean;
  elapsedMs: number;
  levels: number[];
  error: string | null;
}

export type VoiceRecorderAction =
  /** A new attempt: the last failure sentence is not this one's. */
  | { type: 'attempted' }
  | { type: 'captureStarted' }
  /** One meter tick; `level` is null on a device with no analyser. */
  | { type: 'ticked'; elapsedMs: number; level: number | null }
  | { type: 'paused' }
  | { type: 'resumed' }
  | { type: 'prepareStarted' }
  | { type: 'captureStopped' }
  | { type: 'prepareFinished' }
  | { type: 'failed'; message: string };

export function voiceRecorderInitialState(): VoiceRecorderData {
  return {
    isRecording: false,
    isPaused: false,
    isPreparing: false,
    elapsedMs: 0,
    levels: [],
    error: null,
  };
}

export function voiceRecorderReducer(
  state: VoiceRecorderData,
  action: VoiceRecorderAction
): VoiceRecorderData {
  switch (action.type) {
    case 'attempted':
      return { ...state, error: null };

    case 'captureStarted':
      return { ...state, isRecording: true, isPaused: false, elapsedMs: 0, levels: [] };

    case 'ticked':
      return {
        ...state,
        elapsedMs: action.elapsedMs,
        levels:
          action.level === null
            ? state.levels
            : [...state.levels, action.level].slice(-VOICE_LEVEL_HISTORY_MAX),
      };

    case 'paused':
      return { ...state, isPaused: true };

    case 'resumed':
      return { ...state, isPaused: false };

    case 'prepareStarted':
      return { ...state, isPreparing: true };

    case 'captureStopped':
      return { ...state, isRecording: false, isPaused: false, elapsedMs: 0 };

    case 'prepareFinished':
      return { ...state, isPreparing: false };

    case 'failed':
      // A failure ends the capture it was describing; leaving `isRecording`
      // true drew a bar nothing could stop.
      return { ...state, isRecording: false, isPaused: false, error: action.message };
  }
}
