/**
 * A voice note's stored name, unique enough that a queue or Downloads folder
 * never fills with identical `voice-note.wav` rows. The format is ASCII and
 * sortable; older rows keep their original name and the UI labels them by
 * sender and time instead.
 */
export function voiceNoteFileName(date: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  const stamp =
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `voice-note-${stamp}.wav`;
}

/** Whether a stored name is the old shared placeholder all clipped notes used. */
export function isPlaceholderVoiceNoteName(fileName: string): boolean {
  return fileName.trim().toLowerCase() === 'voice-note.wav';
}

/** Whether a stored name is the recorder's old shared placeholder. */
export function isGenericVoiceNoteName(fileName: string): boolean {
  const leaf = fileName.trim().toLowerCase();
  return (
    isPlaceholderVoiceNoteName(leaf) || /^voice-note(-\d{4}-\d{2}-\d{2}-\d{6})?\.wav$/.test(leaf)
  );
}

/**
 * The name Downloads receives for a voice note. Older rows share the
 * `voice-note.wav` placeholder, so saving two of them made the system append
 * ` (1)` after the extension; the result no longer read as a WAV. A fresh
 * timestamped name keeps each save identifiable and valid.
 */
export function voiceNoteSaveFileName(fileName: string, date: Date = new Date()): string {
  return isPlaceholderVoiceNoteName(fileName) ? voiceNoteFileName(date) : fileName;
}
