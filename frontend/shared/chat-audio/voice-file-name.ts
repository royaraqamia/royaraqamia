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

/** Whether a stored name is the recorder's old shared placeholder. */
export function isGenericVoiceNoteName(fileName: string): boolean {
  const leaf = fileName.trim().toLowerCase();
  return leaf === 'voice-note.wav' || /^voice-note(-\d{4}-\d{2}-\d{2}-\d{6})?\.wav$/.test(leaf);
}
