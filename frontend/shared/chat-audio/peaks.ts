'use client';

import { CHAT_AUDIO_PEAKS_BARS, CHAT_AUDIO_PEAKS_MAX_MS } from '@/shared/contracts/chat-audio';

/**
 * The shape of a clip, decoded once and kept for the page.
 *
 * A voice note draws its waveform from the audio itself. Decoding is a network
 * read and an `AudioContext`; the thread must not pay for it again every time a
 * row scrolls back into view, and the floating player must draw the same shape
 * as the bubble it came from. One cache serves both views.
 */

/** The bars every chat player draws, so the bubble and the float agree. */
export const CHAT_AUDIO_BARS = 40;

const cache = new Map<string, number[]>();

export function cachedPeaks(id: string): number[] | undefined {
  return cache.get(id);
}

export function rememberPeaks(id: string, peaks: readonly number[]): void {
  if (peaks.length > 0) cache.set(id, [...peaks]);
}

/**
 * The stored shape's unit. `smallint[]`, 0-100, is the contract's wire and
 * database shape (ADR-0254's stored peaks); the player, the decoder and the
 * scrubber all speak the normalised 0-1 shape. The two conversions below are
 * the only place that boundary is crossed, so a fraction never reaches the
 * server and a 0-100 value never reaches a bar's height.
 */
export const WIRE_PEAKS_MAX = 100;

/** Normalised bars (0-1) as the integer shape the row and the schema store. */
export function toWirePeaks(peaks: readonly number[]): number[] {
  return peaks.map((peak) =>
    Math.max(0, Math.min(WIRE_PEAKS_MAX, Math.round(peak * WIRE_PEAKS_MAX)))
  );
}

/** A row's stored bars as the normalised shape every renderer reads. */
export function fromWirePeaks(peaks: readonly number[] | null | undefined): number[] {
  if (!peaks || peaks.length === 0) return [];
  return peaks.map((peak) => Math.max(0, Math.min(1, peak / WIRE_PEAKS_MAX)));
}

/**
 * A loud click or plosive is one bar, not the whole clip's scale. Normalise
 * against the loudest tenth's energy instead of the single highest bar, while
 * never falling below a quarter of the peak so a truly noisy clip still reads
 * as noisy rather than a wall of full-height bars.
 */
const PEAK_REFERENCE_PERCENTILE = 0.9;
const PEAK_REFERENCE_FLOOR = 0.25;

/** Below this share of the clip's peak is silence, not a syllable. */
const PEAK_SILENCE_RATIO = 0.005;

/** A perceptual curve: quiet syllables stay visible without a flat line. */
const PEAK_CURVE = 0.55;

/**
 * Turn raw energy readings into the rounded shape a voice bubble draws.
 *
 * Absolute peaks made one click or plosive the tallest bar and flattened every
 * syllable around it. RMS removes that single-sample spike; percentile
 * normalisation keeps the rest of the speech from collapsing into dots, the
 * curve keeps quiet syllables readable, and one light smoothing pass removes
 * the comb without erasing pauses.
 */
function shapePeaks(raw: readonly number[]): number[] {
  let loudest = 0;
  for (const value of raw) if (value > loudest) loudest = value;
  if (loudest <= 0) return raw.map(() => 0);

  const sorted = [...raw].sort((left, right) => left - right);
  const at = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(sorted.length * PEAK_REFERENCE_PERCENTILE) - 1)
  );
  const reference = Math.max(sorted[at] ?? 0, loudest * PEAK_REFERENCE_FLOOR);
  const silence = loudest * PEAK_SILENCE_RATIO;

  const shaped = raw.map((value) => {
    if (value <= silence) return 0;
    return Math.pow(Math.min(1, value / reference), PEAK_CURVE);
  });
  const smoothed = shaped.map((value, index) => {
    const previous = shaped[index - 1] ?? value;
    const next = shaped[index + 1] ?? value;
    return (previous + 2 * value + next) / 4;
  });
  let smoothedLoudest = 0;
  for (const value of smoothed) if (value > smoothedLoudest) smoothedLoudest = value;
  return smoothedLoudest > 0 ? smoothed.map((value) => value / smoothedLoudest) : smoothed;
}

/**
 * A clip's loudness per bar, 0-1, from its decoded samples.
 *
 * Each bar is the RMS energy of its slice of the clip, not one sample's height.
 * The loudest bar is the scale, so a quietly recorded note still shows its
 * shape instead of a flat line. Silence stays silence.
 */
export function peaksOf(samples: Float32Array, bars: number): number[] {
  if (bars <= 0) return [];
  if (samples.length === 0) return Array.from({ length: bars }, () => 0);

  const raw: number[] = [];
  for (let bar = 0; bar < bars; bar += 1) {
    const start = Math.floor((bar * samples.length) / bars);
    const end = Math.max(start + 1, Math.floor(((bar + 1) * samples.length) / bars));
    let sumSquares = 0;
    let count = 0;
    for (let index = start; index < Math.min(end, samples.length); index += 1) {
      const value = samples[index] ?? 0;
      sumSquares += value * value;
      count += 1;
    }
    raw.push(count > 0 ? Math.sqrt(sumSquares / count) : 0);
  }

  return shapePeaks(raw);
}

/**
 * Fetch and decode a clip. Null means "no shape today": an unreadable file, a
 * browser without Web Audio, or a fetch that failed. The player then draws flat
 * bars and still plays, because a shape is decoration, never a precondition.
 */
export async function decodeChatAudio(
  source: string,
  bars: number = CHAT_AUDIO_BARS
): Promise<{ peaks: number[]; durationMs: number } | null> {
  if (typeof AudioContext === 'undefined') return null;
  try {
    const response = await fetch(source);
    if (!response.ok) return null;
    const bytes = await response.arrayBuffer();
    const context = new AudioContext();
    try {
      const decoded = await context.decodeAudioData(bytes);
      return {
        peaks: peaksOf(decoded.getChannelData(0), bars),
        durationMs: decoded.duration * 1_000,
      };
    } finally {
      await context.close();
    }
  } catch {
    return null;
  }
}

/** Tests only: drop every remembered shape. */
export function resetPeaks(): void {
  cache.clear();
}

/**
 * The shape a sender stores with a file.
 *
 * The clip is still local when it is uploaded, so the bars are computed once
 * and travel with the row; a reader never decodes to draw them. A long file is
 * skipped rather than decoded: Web Audio decodes to uncompressed PCM, so two
 * minutes is already a few dozen megabytes. Null means "no eager shape" and
 * leaves the player on its lazy path.
 */
export async function peaksForBlob(blob: Blob, mimeType: string): Promise<number[] | null> {
  if (!mimeType.trim().toLowerCase().startsWith('audio/')) return null;
  if (typeof AudioContext === 'undefined' || typeof document === 'undefined') return null;

  const durationMs = await probeAudioDurationMs(blob);
  if (durationMs === null || durationMs > CHAT_AUDIO_PEAKS_MAX_MS) return null;

  try {
    const context = new AudioContext();
    try {
      const decoded = await context.decodeAudioData(await blob.arrayBuffer());
      return toWirePeaks(peaksOf(decoded.getChannelData(0), CHAT_AUDIO_PEAKS_BARS));
    } finally {
      await context.close();
    }
  } catch {
    return null;
  }
}

/**
 * A clip's length from its header, without decoding it. An element pointed at a
 * blob URL reads metadata only; a browser that will not answer in four seconds
 * simply gets no eager shape.
 */
function probeAudioDurationMs(blob: Blob): Promise<number | null> {
  if (typeof URL.createObjectURL !== 'function') return Promise.resolve(null);

  const url = URL.createObjectURL(blob);
  const audio = document.createElement('audio');
  audio.preload = 'metadata';

  return new Promise((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const done = (value: number | null) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      audio.onloadedmetadata = null;
      audio.onerror = null;
      audio.removeAttribute('src');
      URL.revokeObjectURL(url);
      resolve(value);
    };

    timer = setTimeout(() => done(null), 4_000);
    audio.onloadedmetadata = () => {
      const seconds = audio.duration;
      done(Number.isFinite(seconds) && seconds > 0 ? seconds * 1_000 : null);
    };
    audio.onerror = () => done(null);
    audio.src = url;
  });
}
