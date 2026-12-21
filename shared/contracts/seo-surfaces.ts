/**
 * The one list of surfaces a crawler is allowed to treat as public documents.
 *
 * `robots.ts`, `sitemap.ts` and `app/llms.ts` all derive from this list, so a
 * route cannot be crawlable in one signal and hidden in another. `render` is
 * deliberately honest: a `shell` surface has no meaningful body content in the
 * server response (ADR-0176's shared-document rule), so it is discoverable by
 * name and description but cannot be ranked by content. It is not a landing
 * page — Home is still the only door a visitor is shown.
 */
export type SeoRenderClass = 'document' | 'shell';

export interface SeoSurface {
  /** Canonical path: no origin, no query string, no trailing slash. */
  path: string;
  title: string;
  description: string;
  render: SeoRenderClass;
  changeFrequency: 'daily' | 'weekly' | 'monthly' | 'yearly';
  priority: number;
}

export const PUBLIC_SEO_SURFACES: readonly SeoSurface[] = [
  {
    path: '/',
    title: 'رؤيَة رقَميَّة',
    description:
      'منصة عربية تجمع تطبيقات ومجتمعاً وأدوات يعمل بها الزائر دون حساب: القرآن الكريم، والأذكار، وماسح QR وBarcode، وأسعار الصرف، وأخبار اليوم، والتحقق من الشهادات، ومساعد نور الذكي.',
    render: 'shell',
    changeFrequency: 'weekly',
    priority: 1,
  },
  {
    path: '/community',
    title: 'المجتمع',
    description: 'كل ما نُشر في مجتمع رؤيَة رقَميَّة: أفكار، دروس، وقصص في العالم الرَّقمي.',
    render: 'document',
    changeFrequency: 'daily',
    priority: 0.9,
  },
  {
    path: '/news',
    title: 'أخبار اليوم',
    description: 'مُلخَّص يومي لأخبار العالم من مصادر موثوقة، مع رابط المصدر الأصلي لكل خبر.',
    render: 'shell',
    changeFrequency: 'daily',
    priority: 0.9,
  },
  {
    path: '/training/apply',
    title: 'التقديم على التدريب',
    description: 'تقديم طلب الانضمام إلى دورة رؤيَة رقَميَّة التدريبية.',
    render: 'document',
    changeFrequency: 'weekly',
    priority: 0.8,
  },
  {
    path: '/consultation/book',
    title: 'حجز استشارة',
    description: 'طلب استشارة تقنية من رؤيَة رقَميَّة دون إنشاء حساب.',
    render: 'document',
    changeFrequency: 'weekly',
    priority: 0.8,
  },
  {
    path: '/hire',
    title: 'التعاقد الشهري',
    description: 'تعاقد شهري لصيانة وتطوير مشاريعك البرمجية مع رؤيَة رقَميَّة.',
    render: 'document',
    changeFrequency: 'monthly',
    priority: 0.8,
  },
  {
    path: '/request-project',
    title: 'طلب بناء مشروع',
    description: 'طلب بناء مشروع برمجي من رؤيَة رقَميَّة.',
    render: 'document',
    changeFrequency: 'monthly',
    priority: 0.8,
  },
  {
    path: '/pricing',
    title: 'الخطط والأسعار',
    description: 'خطط رؤيَة رقَميَّة وحدود كل خطة، مقارنة علنية قبل إنشاء حساب.',
    render: 'document',
    changeFrequency: 'monthly',
    priority: 0.8,
  },
  {
    path: '/rates',
    title: 'أسعار الصرف',
    description: 'أسعار العملات والمعادن من مصادرها، مع السعر الرسمي والسعر الموازي عند توفرهما.',
    render: 'shell',
    changeFrequency: 'daily',
    priority: 0.8,
  },
  {
    path: '/scan',
    title: 'ماسح QR و Barcode',
    description: 'قراءة رموز QR و Barcode من الكاميرا أو من صورة، دون حساب ودون حفظ للمحتوى.',
    render: 'shell',
    changeFrequency: 'monthly',
    priority: 0.8,
  },
  {
    path: '/quran',
    title: 'القرآن الكريم',
    description: 'قراءة القرآن الكريم كاملاً برواية حفصٍ عن عاصم، سورةً سورة، مع التفسير الميسر.',
    render: 'document',
    changeFrequency: 'monthly',
    priority: 0.8,
  },
  {
    path: '/athkar',
    title: 'الأذكار',
    description: 'أذكار الصباح والمساء، تُقرأ دون اتصال بالإنترنت بعد الزيارة الأولى.',
    render: 'shell',
    changeFrequency: 'monthly',
    priority: 0.8,
  },
  {
    path: '/athkar/evening',
    title: 'أذكار المساء',
    description: 'أذكار المساء كاملة في صفحة واحدة يمكن مشاركتها.',
    render: 'document',
    changeFrequency: 'monthly',
    priority: 0.6,
  },
  {
    path: '/calculator',
    title: 'الحاسبة',
    description: 'حاسبة سريعة تعمل بلا اتصال: حساب عادي وعلمي بدقَّة كاملة، مع سجلٍّ وذاكرة على جهازك.',
    render: 'shell',
    changeFrequency: 'monthly',
    priority: 0.6,
  },
  {
    path: '/notes',
    title: 'الملاحظات',
    description: 'دفتر ملاحظات سريع يعمل بلا اتصال، ويُزامَن مع حسابك عند تسجيل الدخول.',
    render: 'shell',
    changeFrequency: 'monthly',
    priority: 0.6,
  },
  {
    path: '/habitflow',
    title: 'HabitFlow',
    description: 'تتبّع العادات اليومية وتسجيلها على جهازك، مع مزامنة اختيارية مع حسابك.',
    render: 'shell',
    changeFrequency: 'monthly',
    priority: 0.6,
  },
  {
    path: '/spendtrack',
    title: 'SpendTrack',
    description: 'تسجيل المصروفات ومتابعة الميزانية على جهازك، مع مزامنة اختيارية مع حسابك.',
    render: 'shell',
    changeFrequency: 'monthly',
    priority: 0.6,
  },
  {
    path: '/verify',
    title: 'التحقق من الشهادة',
    description: 'التحقق من شهادات رؤيَة رقَميَّة برمز الشهادة.',
    render: 'document',
    changeFrequency: 'monthly',
    priority: 0.6,
  },
  {
    path: '/mcp/guide',
    title: 'دليل الـ MCP',
    description: 'دليل ربط تطبيقاتك برؤيَة رقَميَّة عبر الـ MCP.',
    render: 'document',
    changeFrequency: 'monthly',
    priority: 0.5,
  },
  {
    path: '/account/faq',
    title: 'الأسئلة الشائعة',
    description: 'إجابات عن الأسئلة الشائعة حول رؤيَة رقَميَّة وحسابك وخطتك.',
    render: 'document',
    changeFrequency: 'monthly',
    priority: 0.5,
  },
  {
    path: '/app-info',
    title: 'معلومات التطبيق',
    description: 'معلومات عن رؤيَة رقَميَّة وخدماتها ووسائل التواصل معها.',
    render: 'document',
    changeFrequency: 'yearly',
    priority: 0.3,
  },
  {
    path: '/privacy',
    title: 'سياسة الخصوصية',
    description: 'سياسة خصوصية رؤيَة رقَميَّة.',
    render: 'document',
    changeFrequency: 'yearly',
    priority: 0.3,
  },
  {
    path: '/terms',
    title: 'الشروط والأحكام',
    description: 'شروط استخدام رؤيَة رقَميَّة.',
    render: 'document',
    changeFrequency: 'yearly',
    priority: 0.3,
  },
  {
    path: '/security',
    title: 'الأمان',
    description: 'كيف تحمي رؤيَة رقَميَّة حسابك وبياناتك.',
    render: 'document',
    changeFrequency: 'yearly',
    priority: 0.3,
  },
];

/** Dynamic families, described in `llms.txt` but enumerated by the sitemap loaders. */
export const SEO_DYNAMIC_FAMILIES = [
  { pattern: '/community/<slug>', description: 'منشور مجتمع منشور للعامة.' },
  { pattern: '/u/<handle>', description: 'صفحة عضو عامة في مجتمع رؤيَة رقَميَّة.' },
  { pattern: '/quran/<surah>', description: 'سورة من القرآن الكريم برواية حفصٍ عن عاصم.' },
] as const;

/** Prefixes a crawler must not walk: private, authenticated or non-document space. */
export const SEO_PRIVATE_PREFIXES = [
  '/api/',
  '/admin',
  '/account',
  '/auth/',
  '/mcp',
  '/linksnap',
  '/chats',
  '/coding',
  '/assistant',
  '/notifications',
  '/community/following',
  '/u/*/followers',
  '/u/*/following',
] as const;

/** Crawlable paths inside a disallowed prefix, plus the agent discovery file. */
export const SEO_ALLOWED_EXCEPTIONS = ['/mcp/guide', '/account/faq', '/llms.txt'] as const;
