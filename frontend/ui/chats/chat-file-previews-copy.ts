/**
 * The two words a non-voice audio card needs on a page's first frame.
 *
 * Inline like `VOICE_COPY`: the chats surface has no native port yet (#937), so
 * a generated copy source would be a pair with no other side. The viewer's own
 * words stay in its lazy chunk (ADR-0246); these two do not name the viewer.
 */
export const CHAT_FILE_PREVIEWS_COPY = {
  playAudio: 'تشغيل الملف الصوتي',
  pauseAudio: 'إيقاف تشغيل الملف الصوتي',
} as const;
