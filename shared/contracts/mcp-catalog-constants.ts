/** The mcp-catalog contract's values, apart from its schemas. */

/** One page of the catalogue. Small enough to draw, large enough to browse. */
export const MCP_CATALOG_PAGE_SIZE = 20;

/** Longest accepted search term; the same ceiling the community search uses. */
export const MCP_CATALOG_SEARCH_MAX_LENGTH = 80;

/** Longest accepted opaque cursor; a real one is a short base64url string. */
export const MCP_CATALOG_CURSOR_MAX_LENGTH = 200;

/**
 * How a catalogue row authenticates (#1269, ADR-0155 amendment).
 *
 * The mode is an admin's decision, not a probe's: which header a key belongs in
 * is a documented fact the probe cannot read, and a server that publishes nothing
 * must not be inferred into a mode. The probe measures beside it
 * (`probeAuthMode`) and the verdict says whether the decision opens the server.
 */
export const MCP_AUTH_MODES = ['oauth', 'none', 'api_key'] as const;

/**
 * The Admin Console's words.
 *
 * They live here rather than in `shared/copy/` on purpose: that directory is the
 * seam between the site and the app (`scripts/generate-copy.mjs`), and
 * `scripts/check-parity.mjs` refuses a copy source no ported component claims.
 * There is no admin console in the app, so a copy source for it would be a file
 * with no other side — the words belong to the one client that draws them.
 */
export const MCP_CATALOG_ADMIN_COPY = {
  title: 'متجر التطبيقات',
  description:
    'افحص التطبيقات التي تظهر للعضو: لا يظهر في المتجر إلا تطبيق اجتاز الفحص، وثبت أن ربطه ممكن، وغير موقوف. الفحص آلي ويُسجَّل باسم من أجراه، والإيقاف يحتاج سبباً ويُرفض به عند بدء الربط.',
  searchPlaceholder: 'ابحث بالاسم أو الوصف...',
  searchLabel: 'بحث في المتجر',
  searchAction: 'بحث',
  empty: 'لا يوجد تطبيق',
  emptyDescription: 'لم يطابق البحث أي صفّ في السجل.',
  loading: 'جاري تحميل المتجر',
  loadFailed: 'تعذّر تحميل المتجر.',
  more: 'تحميل المزيد',
  connectableYes: 'قابل للربط',
  connectableNo: 'لا يمكن ربطه',
  connectableUnknown: 'لم نتحقق بعد',
  /** The mode a row needs, said before the tap (#1269). */
  authBadgeOauth: 'حساب',
  authBadgeNone: 'بلا تسجيل',
  authBadgeApiKey: 'يتطلب مفتاحاً',
  /** The probe's own measurement, beside the admin's decision. */
  probeAuthLabel: 'قياس الفحص:',
  probeAuthUnknown: 'لم يتّضح',
  authAction: 'طريقة الربط',
  authTitle: 'طريقة ربط التطبيق',
  authDescription:
    'الفحص يقرأ ما ينشره التطبيق، ولا يستطيع أن يعرف في أي ترويسة يوضع المفتاح: هذا قرار يُقرأ من توثيق التطبيق. تغيير الطريقة يلغي نتيجة الفحص حتى تفحصه من جديد.',
  authModeLabels: {
    oauth: 'حساب لدى التطبيق (OAuth)',
    none: 'بلا مصادقة',
    api_key: 'مفتاح API',
  },
  authModeHints: {
    oauth: 'التطبيق يفتح شاشة موافقة، ولا يُطلب من العضو شيء غيرها.',
    none: 'الخادم يستجيب دون أي بيانات اعتماد.',
    api_key: 'العضو يلصق مفتاحه، ويُخزَّن مشفّراً ويُرسل في الترويسة أدناه.',
  },
  authHeaderLabel: 'ترويسة المفتاح',
  authHeaderHint:
    'كما يسمّيها توثيق التطبيق، مثل Authorization أو X-API-Key. الافتراضي Authorization.',
  authPrefixLabel: 'بادئة المفتاح (اختياري)',
  authPrefixHint: 'ما يوضع قبل المفتاح، مثل Bearer. اتركها فارغة إن كان المفتاح وحده في الترويسة.',
  authInvalid: 'اسم الترويسة غير صالح: حروف لاتينية وأرقام وشرطات فقط.',
  verifiedBadge: 'في المتجر',
  unverifiedBadge: 'غير مفحوص',
  staticClientBadge: 'عميل مسجّل مسبقاً',
  verifyAction: 'فحص',
  manageVerifiedAction: 'إدارة الفحص',
  unverifyAction: 'سحب من المتجر',
  verifyTitle: 'فحص تطبيق ونشره في المتجر',
  verifyDescription:
    'لن يظهر التطبيق للعضو قبل اجتياز الفحص. الفحص يشترط أن يكون الربط ممكّناً وأن يكون للتطبيق شعار، ويُسجَّل في السجل باسم من أجراه.',
  manageVerifiedDescription:
    'غيّر ترتيب الظهور، أو اسحب التطبيق من المتجر. لا يتأثر ربط قائم به. السحب يوقف ظهوره فقط، ولا يحذف التطبيق.',
  verifyNeedsConnectable: 'لا يمكن نشر تطبيق لم يثبت أن ربطه ممكن. افحصه الآن ثم أعد المحاولة.',
  probeAction: 'فحص الآن',
  probeDone: 'تم الفحص.',
  probeFailed: 'تعذّر إكمال الفحص.',
  featuredRankLabel: 'ترتيب الظهور (اختياري)',
  featuredRankHint: 'الأصغر يظهر أولاً. اتركه فارغاً ليأتي بعد التطبيقات المميّزة.',
  featuredRankBadge: 'ترتيب',
  blockedBadge: 'موقوف',
  deprecatedBadge: 'مهجور',
  blockAction: 'إيقاف',
  unblockAction: 'إلغاء الإيقاف',
  arabicAction: 'الاسم والوصف',
  markAction: 'الشعار',
  markTitle: 'شعار التطبيق',
  markDescription:
    'الشعار هو ما يميّز البطاقة في المتجر. اختر مساراً من شعاراتنا أو رابطاً من المزوّد نفسه؛ يُجلب عبر سياستنا، ولا يصل متصفح العضو إلى المزوّد.',
  markUrlLabel: 'مسار الشعار أو رابطه',
  markUrlHint: 'مسار يبدأ بـ /brand/، أو رابط https. تركه فارغاً يعود إلى شعار السجل أو شعار الفحص.',
  markPreviewHint: 'هكذا تظهر العلامة في المتجر.',
  markClear: 'اترك شعار المزوّد',
  noMarkBadge: 'بلا شعار',
  verifyNeedsMark: 'لا يمكن نشر تطبيق بلا شعار: بطاقته سترسم حرفاً. أضف الشعار ثم أعد المحاولة.',
  lastVerificationLabel: 'آخر فحص',
  lastVerificationByLabel: 'أجراه',
  lastVerificationWithdrawn: 'سحب من المتجر',
  lastVerificationMissing: 'لا سجل لهذا الإجراء بعد',
  coverageEligible: 'مؤهل',
  coveragePublished: 'منشور',
  coverageWaiting: 'بانتظار إنسان',
  waitingTitle: 'بانتظار إنسان',
  waitingDescription:
    'صفوف فحصها الوكيل ولم يستطع نشرها. السبب فئة تُعدّ، لا جملة تُقرأ: عالجه ثم سيُعاد فحصه في التشغيل التالي دون أن يمسح أحد شيئاً.',
  waitingEmpty: 'لا شيء بانتظار إنسان.',
  waitingSinceLabel: 'منذ',
  waitingReasonLabels: {
    no_mark: 'لا شعار مؤكد',
    no_registration: 'لا تسجيل عملاء ولا عميل مسجّل',
    check_failed: 'فشل فحص',
    repo_pr_pending: 'شعاره في طلب تغيير',
  },
  blockTitle: 'إيقاف تطبيق',
  blockDescription: 'لن يظهر التطبيق في المتجر، ولن يبدأ ربطه. اكتب السبب: هو ما يقرأه من يحاول.',
  blockReasonLabel: 'سبب الإيقاف',
  unblockTitle: 'إلغاء إيقاف تطبيق',
  unblockDescription: 'سيعود التطبيق إلى المتجر فوراً. لا يتأثر ربط قائم به.',
  arabicTitle: 'اسم التطبيق ووصفه',
  arabicDescription:
    'الاسم اللاتيني هو ما يقرأه العضو؛ اكتب العلامة كما تكتبها الشركة. الوصف العربي يظهر بدل الإنجليزي حين تكتبه.',
  nameEnLabel: 'الاسم باللاتينية',
  nameArLabel: 'الاسم بالعربية (اختياري)',
  descriptionArLabel: 'الوصف بالعربية',
  remoteAction: 'العنوان',
  remoteTitle: 'عنوان الخادم',
  remoteDescription:
    'السجل ينشر أكثر من عنوان للخادم الواحد، والمتجر يختار أوله المقبول. اختر عنواناً آخر حين ينشر العنوان الأول وثيقة بلا مصادقة.',
  remoteOptionsLabel: 'عناوين السجل',
  remoteUrlLabel: 'العنوان المستخدم',
  remoteUrlHint: 'يجب أن يبدأ بـ https. تغيير العنوان يلغي نتيجة الفحص حتى تفحصه من جديد.',
  remoteRegistryHint: 'ما دام العنوان هو عنوان السجل، يبقى المتجر تابعاً له إذا تغيّر.',
  save: 'حفظ',
  cancel: 'إلغاء',
  saved: 'تم الحفظ.',
  saveFailed: 'تعذّر الحفظ.',
  reasonLabels: {
    no_metadata: 'لا ينشر إعدادات مصادقة',
    no_registration: 'لا يسمح بتسجيل عملاء جدد',
    blocked: 'أوقفته سياسة الخروج عند الفحص',
    unreachable: 'لم يستجب للفحص في الوقت المحدد',
    needs_credentials: 'يرفض الاستجابة دون بيانات اعتماد، والصفّ لا يطلبها',
  },
} as const;
