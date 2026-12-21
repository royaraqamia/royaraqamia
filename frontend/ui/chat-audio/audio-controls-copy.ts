/**
 * Copy shared by the inline audio rows, the floating player and the full-screen
 * viewer. Inline like the rest of the chat audio copy (no native row owns it).
 */
export const AUDIO_CONTROLS_COPY = {
  speed: 'السرعة',
  backTen: 'رجوع 10 ثوانٍ',
  forwardTen: 'تقدّم 10 ثوانٍ',
  sleepTimer: 'مؤقت النوم',
  sleepOff: 'إيقاف المؤقت',
  sleep5: '5 دقائق',
  sleep10: '10 دقائق',
  sleep15: '15 دقيقة',
  sleep30: '30 دقيقة',
  queue: 'قائمة التشغيل',
  previousTrack: 'المقطع السابق',
  nextTrack: 'المقطع التالي',
  transcriptShow: 'عرض النص',
  transcriptHide: 'إخفاء النص',
  transcriptTitle: 'نص المقطع',
  markPlayed: 'تعليم كمستمع',
  markUnplayed: 'تعليم كغير مستمع',
} as const;

export const SLEEP_TIMER_MINUTES = [5, 10, 15, 30] as const;

export function sleepTimerLabel(minutes: number): string {
  if (minutes === 5) return AUDIO_CONTROLS_COPY.sleep5;
  if (minutes === 10) return AUDIO_CONTROLS_COPY.sleep10;
  if (minutes === 15) return AUDIO_CONTROLS_COPY.sleep15;
  return AUDIO_CONTROLS_COPY.sleep30;
}
