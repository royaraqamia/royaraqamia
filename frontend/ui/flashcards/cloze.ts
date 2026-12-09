/**
 * Cloze text for the review screen (ADR-0259).
 *
 * A card stores `{{c1::answer}}` markers; the prompt hides every answer behind a
 * gap and the revealed side prints them. The same helpers feed the deck list's
 * preview, so a member never sees raw markers outside the editor.
 */
const CLOZE = /\{\{c(\d+)::([\s\S]*?)\}\}/g;

export function clozePrompt(text: string): string {
  return text.replace(CLOZE, '…');
}

export function clozeAnswer(text: string): string {
  return text.replace(CLOZE, '$2');
}
