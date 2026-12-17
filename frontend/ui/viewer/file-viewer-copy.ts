import { FILE_VIEWER_INLINE_COPY } from './file-viewer-inline-copy';

/**
 * The viewer is a web surface: it is drawn by the document inside the shell,
 * not by a Kotlin screen, so its words are not in the generated-copy set
 * (`docs/conventions.md`, ADR-0098). One module keeps them together for the
 * site and for the tests that assert an accessible name. The three words a
 * bubble or a forward door needs on first paint live in the smaller module,
 * so this one stays in the viewer's lazy chunk.
 */
export const FILE_VIEWER_COPY = {
  ...FILE_VIEWER_INLINE_COPY,
  close: 'إغلاق',
  remove: 'إزالة',
  copy: 'نسخ',
  copied: 'تم النسخ',
  download: 'تنزيل',
  play: 'تشغيل',
  pause: 'إيقاف مؤقت',
  previous: 'السابق',
  next: 'التالي',
  page: 'صفحة',
  of: 'من',
  zoomIn: 'تكبير',
  zoomOut: 'تصغير',
  resetZoom: 'إعادة التعيين',
  speed: 'السرعة',
  backTen: 'رجوع 10 ثوانٍ',
  forwardTen: 'تقدّم 10 ثوانٍ',
  loading: 'جاري التحميل',
  retry: 'إعادة المحاولة',
  unreadable: 'تعذّر عرض هذا الملف',
  tooLarge: 'الملف كبير جداً للمعاينة، نزّله لفتحه',
  noText: 'لا يحتوي هذا الملف على نص يمكن عرضه',
  searchPlaceholder: 'ابحث عن اسم العضو',
  noMembers: 'لم نجد عضواً بهذا الاسم',
  attachment: 'مرفق',
} as const;
