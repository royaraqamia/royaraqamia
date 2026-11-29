import { toLatinDigits } from '@/shared/contracts/text';

/** The table's `char_length(title) between 1 and 80` rule (ADR-0113). */
export const ASSISTANT_THREAD_TITLE_MAX = 80;

/**
 * A thread whose key has no entry (a rolled-back deploy) still gets a name.
 * The catalogue holds every key it has ever written, so this is the last resort
 * for a row whose key predates the catalogue; the list reads the stored title.
 */
export const SPECIALIST_THREAD_FALLBACK_NAME = 'مختص';

/**
 * A specialist thread's title is written once, from the catalogue's Arabic
 * name and the number of threads already opened under that key. The first is
 * just the name; the next is «طبيب أسنان — 2» (spec/team.md).
 *
 * The counter is ASCII by construction and normalised through `toLatinDigits`
 * so a name that carries a pasted Arabic-Indic numeral cannot leak one into a
 * stored title. A long name is trimmed to leave room for the suffix, because
 * the database refuses a title over 80 characters.
 */
export function assistantThreadTitle(name: string, ordinal: number): string {
  const suffix = ordinal > 1 ? ` — ${toLatinDigits(String(ordinal))}` : '';
  const room = Math.max(1, ASSISTANT_THREAD_TITLE_MAX - Array.from(suffix).length);
  const base = Array.from(toLatinDigits(name.trim())).slice(0, room).join('');
  return Array.from(`${base}${suffix}`).slice(0, ASSISTANT_THREAD_TITLE_MAX).join('');
}
