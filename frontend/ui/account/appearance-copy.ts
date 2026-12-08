/**
 * The account's appearance labels (ADR-0239). The Android shell stays dark, so
 * this control has no native pair and no `shared/copy` source: a generated
 * Kotlin object would put strings in an app that never draws them.
 */
export const APPEARANCE_COPY = {
  label: 'المظهر',
  light: 'فاتح',
  dark: 'داكن',
  system: 'حسب النِّظام',
} as const;

export type AppearanceCopyStrings = typeof APPEARANCE_COPY;
