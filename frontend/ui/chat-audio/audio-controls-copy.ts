/**
 * Copy shared by the inline audio rows, the floating player and the full-screen
 * viewer. Inline like the rest of the chat audio copy (no native row owns it).
 */
export const AUDIO_CONTROLS_COPY = {
  speed: 'السرعة',
  backTen: 'رجوع 10 ثوانٍ',
  forwardTen: 'تقدّم 10 ثوانٍ',
  queue: 'قائمة التشغيل',
  previousTrack: 'المقطع السابق',
  nextTrack: 'المقطع التالي',
} as const;
