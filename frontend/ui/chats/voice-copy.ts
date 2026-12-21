/**
 * The voice note's words, in one place because the member's composer and the
 * assistant's draw the same control and must not drift (ADR-0127).
 *
 * These are inline rather than a `shared/copy` source for the reason
 * `assistant-copy.ts` gives: a copy source is a *pair*, `npm run check:parity`
 * refuses one no native row claims, and the chats surface has no port yet
 * (#937). When it does, this file is what moves to `shared/copy/`.
 */
export const VOICE_COPY = {
  /**
   * The paperclip and a staged file's removal label moved to
   * `shared/copy/chat-compose-attachments.json` when the app gained a composer
   * that can stage a file (#933); the rest of this object is still the voice
   * note's, which the assistant's composer owns on the site and the app opens
   * as the document.
   */
  /** The microphone and the bar it opens. */
  record: 'تسجيل رسالة صوتيَّة',
  recording: 'جاري التسجيل',
  notificationTitle: 'جاري تسجيل رسالة صوتيَّة',
  releaseToCancel: 'اترك للإلغاء',
  /** The bar's own cancel: one word, as Telegram words it. */
  cancel: 'إلغاء',
  /** A locked capture has already been released; this is its state, not an instruction. */
  locked: 'التسجيل مثبّت',
  paused: 'التسجيل متوقف مؤقتاً',
  pauseRecording: 'إيقاف التسجيل مؤقتاً',
  resumeRecording: 'متابعة التسجيل',
  cancelRecording: 'إلغاء التسجيل',
  /** The locked bar's stop: it opens the preview, so it does not promise to send. */
  stopRecording: 'إيقاف التسجيل',
  lockRecording: 'تثبيت التسجيل',
  stopAndSend: 'إيقاف وإرسال',
  /** The clip stopped but is not sent: the bar plays it back first. */
  preview: 'معاينة التسجيل',
  limitReached: 'بلغت المدة القصوى ({duration}).',
  preparing: 'جاري تجهيز التسجيل...',
  /** The stream died but the bytes survived; the clip is staged, never sent blind. */
  interruptedKept: 'انقطع التسجيل. أرسل ما تم تسجيله أو أعد المحاولة.',
  voiceNote: 'رسالة صوتيَّة',
  download: 'تنزيل الرسالة الصوتية',
  removeRecording: 'إزالة التسجيل',
  /** The player. */
  play: 'تشغيل الرسالة الصوتية',
  pause: 'إيقاف تشغيل الرسالة الصوتية',
  speed: 'سرعة التشغيل',
  loadFailed: 'تعذّر تشغيل التسجيل',
  retry: 'إعادة المحاولة',
  /** The floating player. */
  player: 'مشغّل الصوت',
  openPlayer: 'فتح في المشغّل',
  closePlayer: 'إغلاق المشغّل',
  returnToMessage: 'العودة إلى الرسالة',
} as const;

/**
 * A clip's length, as a player draws it. ASCII digits by the repo's rule, and
 * `m:ss` rather than a word so the timer and the player read the same way.
 */
export function formatVoiceDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1_000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/**
 * The running clock, with tenths: `0:04,7`, as Telegram's recorder draws it.
 *
 * Tenths are the only thing that makes a five-second capture look alive; the
 * comma is the separator the Arabic client uses, and it is punctuation, not a
 * numeral, so the ASCII-digits rule still holds. The clock floors rather than
 * rounds: a bar showing `0:01,0` must never be a clip the encoder measured at
 * 0.96 s.
 */
export function formatRecordingDuration(ms: number): string {
  const tenths = Math.max(0, Math.floor(ms / 100));
  const minutes = Math.floor(tenths / 600);
  const seconds = Math.floor((tenths % 600) / 10);
  return `${minutes}:${String(seconds).padStart(2, '0')},${tenths % 10}`;
}
