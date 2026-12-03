import type { TeamDivision } from '@/shared/contracts/team';

/**
 * «الفريق», the team hub's words (ADR-0224, ADR-0229, ADR-0234, #2012).
 *
 * The hub is a document surface — the app opens it rather than drawing a second
 * roster — so these strings have no generated Kotlin twin and live here, beside
 * the view that renders them. The words it shares with the two ported surfaces
 * (the phase lines, the unread cap, the reply prefix) are imported from the
 * generated `chats-list` module, not repeated.
 *
 * The page's title is static «الفريق»: the member's chosen name titles their
 * general assistant's card and its thread, never the page (ADR-0229's
 * amendment). Sentences about the assistant are written without a gendered
 * verb, so they read correctly for either voice.
 */
export const ASSISTANT_HOME_COPY = {
  /** The tab title and the page's `h1` (ADR-0229's amendment). */
  metaTitle: 'الفريق',
  pageTitle: 'الفريق',
  openPage: 'افتح صفحة الفريق',
  openSpecialist: 'افتح صفحة {name}',
  guestTitle: 'بياناتك بعد تسجيل الدُّخول',
  guestBody: 'سجِّل الدُّخول لتغيّر الاسم والصُّورة، وتراجع ما يجري دون سؤالك.',
  signIn: 'تسجيل الدُّخول',
  loading: 'جاري تحميل البيانات...',
  loadFailed: 'تعذّر تحميل البيانات.',
  retry: 'إعادة المحاولة',

  /** The search, which filters the roster in place and never asks the server. */
  searchLabel: 'ابحث في الفريق',
  searchPlaceholder: 'ابحث باسم أو تخصص...',
  searchNoResults: 'لا يوجد مختص يطابق «{query}».',
  searchClear: 'مسح البحث',

  /** The roster and its cards. */
  rosterTitle: 'المختصون',
  rosterAria: 'قائمة المختصين',
  rosterEmpty: 'لا مختصين في الفريق بعد.',
  actsBadge: 'تنفيذ',
  advisesBadge: 'مشورة',
  newThread: 'محادثة جديدة',
  newThreadFailed: 'تعذّر بدء المحادثة.',
  /** The first message mints the thread; files join it once it exists. */
  draftAttachmentsNote: 'أرسل رسالتك أولاً، ثم أضف المرفقات داخل المحادثة.',
  /** `requireApp` lives in `shared/contracts/team.ts`: the refusal uses it too (#2016). */
  connectApp: 'ربط التطبيق',

  /** The general assistant is a card, first in the roster. */
  generalRole: 'المساعد العام',
  generalEdit: 'تعديل',
  faceLabel: 'صورة {name} — تعديل',

  /** The member's live and archived threads. */
  liveTitle: 'محادثاتك',
  liveEmpty: 'لا محادثات بعد.',
  archivedTitle: 'المؤرشفة',
  archivedEmpty: 'لا محادثات مؤرشفة.',
  archivedCount: '{count} محادثة',
  restoreThread: 'استعادة',
  restoreFailed: 'تعذّرت الاستعادة.',
  restored: 'أُعيدت المحادثة.',
  archiveOldest: 'أرشفة الأقدم',
  archiveFailed: 'تعذّرت الأرشفة.',
  archivedToast: 'أُرشفت المحادثة.',

  /** The first screen, when the member has no threads at all. */
  firstRunTitle: 'هذا فريقك',
  firstRunBody: 'اختر مختصاً لتبدأ، أو اسأل المساعد العام عن أي شيء.',

  /** The cap is a state with an exit, never a disabled button without one. */
  capReached: 'بلغت حدّ المحادثات المباشرة ({count}). أرشِف محادثة لتحرير مكان.',

  /** The two rows the page already carried. */
  sectionsAria: 'روابط إضافية',
  memoryTitle: 'ما يتذكّره',
  memoryBody: 'الحقائق التي تُحفظ عنك، وتصديرها أو حذفها.',
  codingTitle: 'مهام البرمجة',
  codingBody: 'المستودعات والمهام وحالة كل منها.',

  /** The catalogue's division ids, in the member's words. */
  divisionLabels: {
    academic: 'أكاديمي',
    design: 'تصميم',
    engineering: 'هندسة',
    finance: 'مالية',
    'game-development': 'تطوير ألعاب',
    gis: 'نظم مكانية',
    healthcare: 'صحة',
    marketing: 'تسويق',
    'paid-media': 'إعلانات مدفوعة',
    product: 'منتج',
    'project-management': 'إدارة مشاريع',
    research: 'بحث',
    sales: 'مبيعات',
    security: 'أمن',
    'spatial-computing': 'حوسبة مكانية',
    specialized: 'متخصص',
    support: 'دعم',
    testing: 'اختبارات',
  } satisfies Record<TeamDivision, string>,
} as const;

export type AssistantHomeCopy = typeof ASSISTANT_HOME_COPY;
