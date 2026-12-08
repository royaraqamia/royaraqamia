/**
 * "Take me back to the clip's line."
 *
 * The floating player can navigate to the conversation and name the message in
 * the address, which is what a fresh page load needs. When the thread is
 * already on screen the address may not change at all, so the same intent also
 * travels as an event the mounted list can hear. The query is the durable half;
 * this is the immediate one.
 */

export const CHAT_AUDIO_FOCUS_EVENT = 'roy:chat-audio-focus';

interface FocusDetail {
  messageId: string;
}

/** Ask whichever message list is mounted to show this line. */
export function focusChatMessage(messageId: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<FocusDetail>(CHAT_AUDIO_FOCUS_EVENT, { detail: { messageId } })
  );
}

/** Listen for that request; returns the remove function. */
export function onChatAudioFocus(listener: (messageId: string) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<FocusDetail>).detail;
    if (detail?.messageId) listener(detail.messageId);
  };
  window.addEventListener(CHAT_AUDIO_FOCUS_EVENT, handler);
  return () => window.removeEventListener(CHAT_AUDIO_FOCUS_EVENT, handler);
}
