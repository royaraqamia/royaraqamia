/** The bars every recording and every player draws, so no two clips disagree. */
export const WAVE_BARS = 40;

/**
 * The shortest a bar may draw, as a share of the track height.
 *
 * A quiet or silent bar still needs to read as a vertical pill, not a 3px dot:
 * at 28px tall this is about 6px, taller than a 3-4px column is wide.
 */
export const WAVEFORM_BAR_MIN_PERCENT = 22;

/** Keep bars narrow enough to look like bars even on the smallest player. */
export const WAVEFORM_BAR_GAP = 'clamp(1px, 1.4%, 3px)';

/**
 * A capture's readings, as the fixed number of bars the bar has room for.
 *
 * The recorder ticks every 100 ms and keeps the whole history, so the raw list
 * grows to 600 entries while the row never grows at all. Each bar is the
 * loudest reading in its share of the clip, scaled so the loudest bar fills the
 * height — the same relative shape `peaksOf` gives a finished clip. Without the
 * scale, speech at 0.2 would draw as four flat dots; with it, a quiet note still
 * shows its own peaks and dips.
 *
 * An empty history draws nothing: the caller's idle pattern is what fills the
 * row before the first reading arrives.
 */
export function waveformBars(levels: readonly number[], bars: number = WAVE_BARS): number[] {
  if (bars <= 0 || levels.length === 0) return [];

  const buckets: number[] = [];
  for (let bar = 0; bar < bars; bar += 1) {
    const start = Math.floor((bar * levels.length) / bars);
    const end = Math.max(start + 1, Math.floor(((bar + 1) * levels.length) / bars));
    let peak = 0;
    for (let index = start; index < Math.min(end, levels.length); index += 1) {
      const value = levels[index] ?? 0;
      if (value > peak) peak = value;
    }
    buckets.push(peak);
  }

  const loudest = Math.max(...buckets);
  return loudest > 0 ? buckets.map((peak) => peak / loudest) : buckets;
}
