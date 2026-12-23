/** The chat-agent-actions contract's values, apart from its schemas. */

import {
  formatMemberClock,
  formatReminderDay,
  formatReminderDelay,
} from '@/shared/contracts/reminder-copy';
import type {
  ChatAgentActionStatus,
  ChatAgentToolInfo,
  ChatAgentToolName,
} from './chat-agent-actions';

export const CHAT_AGENT_ACTION_STATUSES = [
  'proposed',
  'confirmed',
  'rejected',
  'applied',
  'failed',
  // An audit row whose effect an undo reversed (#1446). It is never a card, but
  // it still travels in the thread's action rows, so both clients must decode it.
  'undone',
] as const;

/** The tools the model may name. The server's registry owns the schemas. */
export const CHAT_AGENT_TOOL_NAMES = [
  'list_certificates',
  'get_certificate',
  'verify_certificate',
  'get_usage_state',
  'get_profile',
  'update_profile',
  'list_consultation_bookings',
  'list_consultation_options',
  // The member's own state in the other two intake products (issue #1434): the
  // application and its status, the cohorts a student may ask for, and the
  // project request and its status.
  'list_training_applications',
  'list_training_cohorts',
  'list_project_requests',
  'list_my_posts',
  'get_post_by_slug',
  'get_habits_summary',
  'get_expenses_summary',
  // The rest of HabitFlow's and SpendTrack's hands (issue #1432). The two
  // SpendTrack writes the turn already had keep their names: `record_expense`
  // and `edit_expense` are the `create_expense` and `update_expense` capabilities
  // at the registry, whose MCP names are frozen on the other door.
  'list_habits',
  'get_logs',
  'update_habit',
  'toggle_log',
  'delete_habit',
  'list_categories',
  'list_transactions',
  'get_summary',
  'list_budgets',
  'create_category',
  'set_budget',
  'delete_expense',
  // The two content reads (issue #1429): the day's digest and one story of it.
  // Public content, so nothing here depends on the member beyond the plan's
  // card allowance the board already applies.
  'get_latest_news',
  'get_news_item',
  // The rates board and the series it exposes, read through the same converter
  // the `/rates` page runs, so a number the assistant quotes is the page's.
  'get_rate',
  'get_rate_history',
  // The three content apps' reads (issue #1430): the Quran's text and its own
  // search index, the Athkar's two sets, and the summary a scan left behind.
  'list_surahs',
  'get_surah',
  'get_verse',
  'search_quran',
  'list_athkar_sets',
  'get_athkar',
  'get_scan_history',
  // The products' hands (issue #1431). LinkSnap's five operations reuse the MCP
  // handlers' structuredContent; Notes has no MCP door, so its five call the
  // product service. Deletes are tier 3 and name their target on the card.
  'list_links',
  'get_analytics',
  'create_link',
  'update_link',
  'delete_link',
  'list_notes',
  'get_note',
  'create_note',
  'update_note',
  'delete_note',
  'create_post_draft',
  'edit_post_draft',
  'publish_post_draft',
  // The rest of Community's hands (#1433): unpublishing, delete, the public
  // keyset thread, the member's own like row, and their own comments.
  'unpublish_post_draft',
  'delete_post',
  'list_post_comments',
  'set_post_like',
  'create_post_comment',
  'edit_post_comment',
  'delete_post_comment',
  'record_expense',
  'edit_expense',
  'create_habit',
  'set_habit_reminder',
  'book_consultation',
  'cancel_consultation',
  'apply_training',
  'submit_project_request',
  'change_display_name',
  // What the member asks to be remembered (ADR-0182 decision 2): a card until
  // they grant it, and the card is the consent decision 5 wants.
  'remember',
  // A scheduled reminder (ADR-0184 decision 8, #1445): the member's own
  // sentence at the time they chose, in the thread and on the phone.
  'create_reminder',
  'list_specialists',
  'load_specialist',
  // The web the assistant may read (ADR-0206). Declared only when the
  // deployment has a search key, so a turn with no search carries no
  // invitation to look for one.
  'search_web',
  // A page the member pointed at (ADR-0214). Declared only with a vendor key.
  'read_url',
  // A model-written SVG the page turns into a PNG (ADR-0215).
  'render_visual',
  // The recovery path for an app tool the router missed (ADR-0155, decision 7).
  // Declared only when the member has an enabled app, so a turn with no
  // connections carries no invitation to look for one.
  'find_app_tools',
  // The refresh for the eyes the turn already carries (ADR-0181, decision 7).
  // Declared only when the request brought a snapshot, so a client without eyes
  // carries no invitation to read a screen it does not have.
  'get_screen_context',
  // The MCP store's hands (issue #1436, ADR-0180). The reads name connected
  // apps and their tools; the writes start a consent the member finishes in
  // their own browser, stop an app, or revoke one. None of them holds a
  // credential, a token or an authorization code.
  'list_apps',
  'list_app_tools',
  'connect_app',
  'disconnect_app',
  'revoke_app',
  // The inbound MCP clients' hands (issue #1437): the third tab of the apps
  // sheet, read through the same service and revoked through the same
  // disconnect. Neither hand creates a grant nor changes a scope.
  'list_inbound_clients',
  'revoke_inbound_client',
  // The Admin Console's hands (ADR-0180, decision 10, #1435). They are declared
  // only inside a verified admin's own turn, and the executor re-reads `isAdmin`
  // from the session before one runs. Member lookup carries the hidden
  // (blocked-from-listing) state; the two report tools are the review queue the
  // page already draws, and the decision is a tier-2 card.
  'admin_list_members',
  'admin_list_reports',
  'admin_decide_report',
  // The coding agent's control plane (ADR-0219, ADR-0180). None of these runs
  // code: the first starts a task, the next two read its state and diffs, and
  // the last two are tier-2 approvals. No shell, file or git hand lives here.
  'start_coding_task',
  'coding_task_status',
  'coding_task_diff',
  'approve_coding_step',
  'reject_coding_step',
] as const;

/**
 * The tools that require the `admin` scope (ADR-0180, decision 10). They are the
 * one family the registry marks, so the turn's declaration filter, the executor
 * and the card's visible admin mark read the same list rather than three prefix
 * checks.
 */
export const ADMIN_AGENT_TOOL_NAMES = [
  'admin_list_members',
  'admin_list_reports',
  'admin_decide_report',
] as const satisfies readonly ChatAgentToolName[];

/** Whether a tool is an admin capability, by the list above. */
export function chatAgentToolIsAdmin(tool: string): boolean {
  return (ADMIN_AGENT_TOOL_NAMES as readonly string[]).includes(tool);
}

export const CHAT_AGENT_TOOLS: Record<ChatAgentToolName, ChatAgentToolInfo> = {
  list_certificates: {
    kind: 'read',
    label: 'قراءة شهاداتك',
    activity: { feminine: 'تقرأ شهاداتك', masculine: 'يقرأ شهاداتك' },
  },
  get_certificate: {
    kind: 'read',
    label: 'قراءة شهادة',
    activity: { feminine: 'تقرأ شهادة', masculine: 'يقرأ شهادة' },
  },
  verify_certificate: {
    kind: 'read',
    label: 'التحقق من شهادة',
    activity: { feminine: 'تتحقق من شهادة', masculine: 'يتحقق من شهادة' },
  },
  get_usage_state: {
    kind: 'read',
    label: 'قراءة خطتك واستخدامك',
    activity: { feminine: 'تقرأ خطتك واستخدامك', masculine: 'يقرأ خطتك واستخدامك' },
  },
  get_profile: {
    kind: 'read',
    label: 'قراءة ملفك الشخصي',
    activity: { feminine: 'تقرأ ملفك الشخصي', masculine: 'يقرأ ملفك الشخصي' },
  },
  update_profile: {
    kind: 'write',
    label: 'تعديل ملفك الشخصي',
    activity: { feminine: 'تعدّل ملفك الشخصي', masculine: 'يعدّل ملفك الشخصي' },
  },
  list_consultation_bookings: {
    kind: 'read',
    label: 'قراءة حجوزات الاستشارة',
    activity: { feminine: 'تقرأ حجوزات الاستشارة', masculine: 'يقرأ حجوزات الاستشارة' },
  },
  list_consultation_options: {
    kind: 'read',
    label: 'قراءة باقات الاستشارة ومواعيدها',
    activity: {
      feminine: 'تقرأ باقات الاستشارة ومواعيدها',
      masculine: 'يقرأ باقات الاستشارة ومواعيدها',
    },
  },
  list_training_applications: {
    kind: 'read',
    label: 'قراءة طلبات التدريب',
    activity: { feminine: 'تقرأ طلبات التدريب', masculine: 'يقرأ طلبات التدريب' },
  },
  list_training_cohorts: {
    kind: 'read',
    label: 'قراءة الدُّفعات المفتوحة',
    activity: { feminine: 'تقرأ الدُّفعات المفتوحة', masculine: 'يقرأ الدُّفعات المفتوحة' },
  },
  list_project_requests: {
    kind: 'read',
    label: 'قراءة طلبات المشروع',
    activity: { feminine: 'تقرأ طلبات المشروع', masculine: 'يقرأ طلبات المشروع' },
  },
  list_my_posts: {
    kind: 'read',
    label: 'قراءة منشوراتك ومسوداتك',
    activity: { feminine: 'تقرأ منشوراتك ومسوداتك', masculine: 'يقرأ منشوراتك ومسوداتك' },
  },
  get_post_by_slug: {
    kind: 'read',
    label: 'قراءة منشور',
    activity: { feminine: 'تقرأ منشوراً', masculine: 'يقرأ منشوراً' },
  },
  get_habits_summary: {
    kind: 'read',
    label: 'قراءة ملخّص عاداتك',
    activity: { feminine: 'تقرأ ملخّص عاداتك', masculine: 'يقرأ ملخّص عاداتك' },
  },
  get_expenses_summary: {
    kind: 'read',
    label: 'قراءة مصروفات هذا الشهر',
    activity: { feminine: 'تقرأ مصروفات هذا الشهر', masculine: 'يقرأ مصروفات هذا الشهر' },
  },
  list_habits: {
    kind: 'read',
    label: 'قراءة قائمة عاداتك',
    activity: { feminine: 'تقرأ قائمة عاداتك', masculine: 'يقرأ قائمة عاداتك' },
  },
  get_logs: {
    kind: 'read',
    label: 'قراءة سجل العادات',
    activity: { feminine: 'تقرأ سجل العادات', masculine: 'يقرأ سجل العادات' },
  },
  list_categories: {
    kind: 'read',
    label: 'قراءة تصنيفات المصروفات',
    activity: { feminine: 'تقرأ تصنيفات المصروفات', masculine: 'يقرأ تصنيفات المصروفات' },
  },
  list_transactions: {
    kind: 'read',
    label: 'قراءة العمليات في نطاق زمني',
    activity: { feminine: 'تقرأ العمليات في نطاق زمني', masculine: 'يقرأ العمليات في نطاق زمني' },
  },
  get_summary: {
    kind: 'read',
    label: 'قراءة ملخّص مصروفات شهر',
    activity: { feminine: 'تقرأ ملخّص مصروفات شهر', masculine: 'يقرأ ملخّص مصروفات شهر' },
  },
  list_budgets: {
    kind: 'read',
    label: 'قراءة ميزانياتك',
    activity: { feminine: 'تقرأ ميزانياتك', masculine: 'يقرأ ميزانياتك' },
  },
  get_latest_news: {
    kind: 'read',
    label: 'قراءة آخر الأخبار',
    activity: { feminine: 'تقرأ آخر الأخبار', masculine: 'يقرأ آخر الأخبار' },
  },
  get_news_item: {
    kind: 'read',
    label: 'قراءة خبر',
    activity: { feminine: 'تقرأ خبراً', masculine: 'يقرأ خبراً' },
  },
  get_rate: {
    kind: 'read',
    label: 'قراءة سعر الصرف',
    activity: { feminine: 'تقرأ سعر الصرف', masculine: 'يقرأ سعر الصرف' },
  },
  get_rate_history: {
    kind: 'read',
    label: 'قراءة تاريخ سعر الصرف',
    activity: { feminine: 'تقرأ تاريخ سعر الصرف', masculine: 'يقرأ تاريخ سعر الصرف' },
  },
  create_post_draft: {
    kind: 'write',
    label: 'إنشاء مسودة منشور',
    activity: { feminine: 'تنشئ مسودة منشور', masculine: 'ينشئ مسودة منشور' },
  },
  edit_post_draft: {
    kind: 'write',
    label: 'تعديل مسودة',
    activity: { feminine: 'تعدّل مسودة', masculine: 'يعدّل مسودة' },
  },
  publish_post_draft: {
    kind: 'write',
    label: 'نشر مسودة',
    activity: { feminine: 'تنشر مسودة', masculine: 'ينشر مسودة' },
  },
  unpublish_post_draft: {
    kind: 'write',
    label: 'إعادة منشور إلى المسودات',
    activity: { feminine: 'تعيد منشوراً إلى المسودات', masculine: 'يعيد منشوراً إلى المسودات' },
  },
  delete_post: {
    kind: 'write',
    label: 'حذف منشور',
    activity: { feminine: 'تحذف منشوراً', masculine: 'يحذف منشوراً' },
  },
  list_post_comments: {
    kind: 'read',
    label: 'قراءة تعليقات منشور',
    activity: { feminine: 'تقرأ تعليقات منشور', masculine: 'يقرأ تعليقات منشور' },
  },
  set_post_like: {
    kind: 'write',
    label: 'الإعجاب بمنشور أو إلغاؤه',
    activity: { feminine: 'تضبط الإعجاب بمنشور', masculine: 'يضبط الإعجاب بمنشور' },
  },
  create_post_comment: {
    kind: 'write',
    label: 'كتابة تعليق',
    activity: { feminine: 'تكتب تعليقاً', masculine: 'يكتب تعليقاً' },
  },
  edit_post_comment: {
    kind: 'write',
    label: 'تعديل تعليقك',
    activity: { feminine: 'تعدّل تعليقك', masculine: 'يعدّل تعليقك' },
  },
  delete_post_comment: {
    kind: 'write',
    label: 'حذف تعليقك',
    activity: { feminine: 'تحذف تعليقك', masculine: 'يحذف تعليقك' },
  },
  record_expense: {
    kind: 'write',
    label: 'تسجيل مصروف',
    activity: { feminine: 'تسجّل مصروفاً', masculine: 'يسجّل مصروفاً' },
  },
  edit_expense: {
    kind: 'write',
    label: 'تعديل مصروف',
    activity: { feminine: 'تعدّل مصروفاً', masculine: 'يعدّل مصروفاً' },
  },
  create_habit: {
    kind: 'write',
    label: 'إنشاء عادة',
    activity: { feminine: 'تنشئ عادة', masculine: 'ينشئ عادة' },
  },
  set_habit_reminder: {
    kind: 'write',
    label: 'ضبط تذكير عادة',
    activity: { feminine: 'تضبط تذكير عادة', masculine: 'يضبط تذكير عادة' },
  },
  update_habit: {
    kind: 'write',
    label: 'تعديل عادة',
    activity: { feminine: 'تعدّل عادة', masculine: 'يعدّل عادة' },
  },
  toggle_log: {
    kind: 'write',
    label: 'تسجيل إنجاز عادة',
    activity: { feminine: 'تسجّل إنجاز عادة', masculine: 'يسجّل إنجاز عادة' },
  },
  delete_habit: {
    kind: 'write',
    label: 'حذف عادة',
    activity: { feminine: 'تحذف عادة', masculine: 'يحذف عادة' },
  },
  create_category: {
    kind: 'write',
    label: 'إنشاء تصنيف مصروفات',
    activity: { feminine: 'تنشئ تصنيف مصروفات', masculine: 'ينشئ تصنيف مصروفات' },
  },
  set_budget: {
    kind: 'write',
    label: 'تحديد ميزانية',
    activity: { feminine: 'تحدّد ميزانية', masculine: 'يحدّد ميزانية' },
  },
  delete_expense: {
    kind: 'write',
    label: 'حذف مصروف',
    activity: { feminine: 'تحذف مصروفاً', masculine: 'يحذف مصروفاً' },
  },
  book_consultation: {
    kind: 'write',
    label: 'حجز استشارة',
    activity: { feminine: 'تحجز استشارة', masculine: 'يحجز استشارة' },
  },
  cancel_consultation: {
    kind: 'write',
    label: 'إلغاء حجز استشارة',
    activity: { feminine: 'تلغي حجز استشارة', masculine: 'يلغي حجز استشارة' },
  },
  apply_training: {
    kind: 'write',
    label: 'تقديم طلب تدريب',
    activity: { feminine: 'تقدّم طلب تدريب', masculine: 'يقدّم طلب تدريب' },
  },
  submit_project_request: {
    kind: 'write',
    label: 'إرسال طلب مشروع',
    activity: { feminine: 'ترسل طلب مشروع', masculine: 'يرسل طلب مشروع' },
  },
  change_display_name: {
    kind: 'write',
    label: 'تغيير اسم العرض',
    activity: { feminine: 'تغيّر اسم العرض', masculine: 'يغيّر اسم العرض' },
  },
  remember: {
    kind: 'write',
    label: 'حفظ ما أوصيت به',
    activity: { feminine: 'تحفظ ما أوصيت به', masculine: 'يحفظ ما أوصيت به' },
  },
  create_reminder: {
    kind: 'write',
    label: 'جدولة تذكير',
    activity: { feminine: 'تجدول تذكيراً', masculine: 'يجدول تذكيراً' },
  },
  list_specialists: {
    kind: 'read',
    label: 'قراءة دليل المتخصصين',
    activity: { feminine: 'تقرأ دليل المتخصصين', masculine: 'يقرأ دليل المتخصصين' },
  },
  load_specialist: {
    kind: 'read',
    label: 'تحميل متخصص',
    activity: { feminine: 'تحمّل متخصصاً', masculine: 'يحمّل متخصصاً' },
  },
  search_web: {
    kind: 'read',
    label: 'البحث في الويب',
    activity: { feminine: 'تبحث في الويب', masculine: 'يبحث في الويب' },
  },
  read_url: {
    kind: 'read',
    label: 'قراءة رابط',
    activity: { feminine: 'تقرأ الرابط', masculine: 'يقرأ الرابط' },
  },
  render_visual: {
    kind: 'read',
    label: 'رسم صورة',
    activity: { feminine: 'ترسم صورة', masculine: 'يرسم صورة' },
  },
  find_app_tools: {
    kind: 'read',
    label: 'البحث في أدوات التطبيقات',
    activity: { feminine: 'تبحث في أدوات التطبيقات', masculine: 'يبحث في أدوات التطبيقات' },
  },
  get_screen_context: {
    kind: 'read',
    label: 'قراءة الشاشة الحالية',
    activity: { feminine: 'تقرأ الشاشة الحالية', masculine: 'يقرأ الشاشة الحالية' },
  },
  list_apps: {
    kind: 'read',
    label: 'قراءة التطبيقات المرتبطة',
    activity: { feminine: 'تقرأ التطبيقات المرتبطة', masculine: 'يقرأ التطبيقات المرتبطة' },
  },
  list_app_tools: {
    kind: 'read',
    label: 'قراءة أدوات تطبيق مرتبط',
    activity: { feminine: 'تقرأ أدوات تطبيق مرتبط', masculine: 'يقرأ أدوات تطبيق مرتبط' },
  },
  connect_app: {
    kind: 'write',
    label: 'ربط تطبيق',
    activity: { feminine: 'تربط تطبيقاً', masculine: 'يربط تطبيقاً' },
  },
  disconnect_app: {
    kind: 'write',
    label: 'فصل تطبيق',
    activity: { feminine: 'تفصل تطبيقاً', masculine: 'يفصل تطبيقاً' },
  },
  revoke_app: {
    kind: 'write',
    label: 'إلغاء ربط تطبيق',
    activity: { feminine: 'تلغي ربط تطبيق', masculine: 'يلغي ربط تطبيق' },
  },
  list_inbound_clients: {
    kind: 'read',
    label: 'قراءة العملاء المتصلين',
    activity: { feminine: 'تقرأ العملاء المتصلين', masculine: 'يقرأ العملاء المتصلين' },
  },
  revoke_inbound_client: {
    kind: 'write',
    label: 'سحب صلاحية عميل',
    activity: { feminine: 'تسحب صلاحية عميل', masculine: 'يسحب صلاحية عميل' },
  },
  admin_list_members: {
    kind: 'read',
    label: 'البحث عن الأعضاء',
    activity: { feminine: 'تبحث عن الأعضاء', masculine: 'يبحث عن الأعضاء' },
  },
  admin_list_reports: {
    kind: 'read',
    label: 'قراءة بلاغات المحادثات',
    activity: { feminine: 'تقرأ بلاغات المحادثات', masculine: 'يقرأ بلاغات المحادثات' },
  },
  admin_decide_report: {
    kind: 'write',
    label: 'البتّ في بلاغ',
    activity: { feminine: 'تبتّ في بلاغ', masculine: 'يبتّ في بلاغ' },
  },
  list_surahs: {
    kind: 'read',
    label: 'قائمة السور',
    activity: { feminine: 'تقرأ قائمة السور', masculine: 'يقرأ قائمة السور' },
  },
  get_surah: {
    kind: 'read',
    label: 'سورة',
    activity: { feminine: 'تقرأ السورة', masculine: 'يقرأ السورة' },
  },
  get_verse: {
    kind: 'read',
    label: 'آية',
    activity: { feminine: 'تقرأ الآية', masculine: 'يقرأ الآية' },
  },
  search_quran: {
    kind: 'read',
    label: 'بحث في القرآن',
    activity: { feminine: 'تبحث في القرآن', masculine: 'يبحث في القرآن' },
  },
  list_athkar_sets: {
    kind: 'read',
    label: 'مجموعات الأذكار',
    activity: { feminine: 'تقرأ مجموعات الأذكار', masculine: 'يقرأ مجموعات الأذكار' },
  },
  get_athkar: {
    kind: 'read',
    label: 'أذكار',
    activity: { feminine: 'تقرأ الأذكار', masculine: 'يقرأ الأذكار' },
  },
  get_scan_history: {
    kind: 'read',
    label: 'سجل المسح',
    activity: { feminine: 'تقرأ سجل المسح', masculine: 'يقرأ سجل المسح' },
  },
  list_links: {
    kind: 'read',
    label: 'قراءة روابطك المختصرة',
    activity: { feminine: 'تقرأ روابطك المختصرة', masculine: 'يقرأ روابطك المختصرة' },
  },
  get_analytics: {
    kind: 'read',
    label: 'قراءة إحصاءات رابط',
    activity: { feminine: 'تقرأ إحصاءات رابط', masculine: 'يقرأ إحصاءات رابط' },
  },
  create_link: {
    kind: 'write',
    label: 'اختصار رابط',
    activity: { feminine: 'تختصر رابطاً', masculine: 'يختصر رابطاً' },
  },
  update_link: {
    kind: 'write',
    label: 'تعديل رابط مختصر',
    activity: { feminine: 'تعدّل رابطاً مختصراً', masculine: 'يعدّل رابطاً مختصراً' },
  },
  delete_link: {
    kind: 'write',
    label: 'حذف رابط مختصر',
    activity: { feminine: 'تحذف رابطاً مختصراً', masculine: 'يحذف رابطاً مختصراً' },
  },
  list_notes: {
    kind: 'read',
    label: 'قراءة ملاحظاتك',
    activity: { feminine: 'تقرأ ملاحظاتك', masculine: 'يقرأ ملاحظاتك' },
  },
  get_note: {
    kind: 'read',
    label: 'قراءة ملاحظة',
    activity: { feminine: 'تقرأ ملاحظة', masculine: 'يقرأ ملاحظة' },
  },
  create_note: {
    kind: 'write',
    label: 'إنشاء ملاحظة',
    activity: { feminine: 'تنشئ ملاحظة', masculine: 'ينشئ ملاحظة' },
  },
  update_note: {
    kind: 'write',
    label: 'تعديل ملاحظة',
    activity: { feminine: 'تعدّل ملاحظة', masculine: 'يعدّل ملاحظة' },
  },
  delete_note: {
    kind: 'write',
    label: 'حذف ملاحظة',
    activity: { feminine: 'تحذف ملاحظة', masculine: 'يحذف ملاحظة' },
  },
  // The coding agent (ADR-0219). Its reads and writes are all control-plane
  // hands: a task, its status, its diffs and the two decisions on a step.
  start_coding_task: {
    kind: 'write',
    label: 'بدء مهمة برمجية',
    activity: { feminine: 'تبدأ مهمة برمجية', masculine: 'يبدأ مهمة برمجية' },
  },
  coding_task_status: {
    kind: 'read',
    label: 'قراءة حالة مهمة برمجية',
    activity: { feminine: 'تقرأ حالة مهمة برمجية', masculine: 'يقرأ حالة مهمة برمجية' },
  },
  coding_task_diff: {
    kind: 'read',
    label: 'قراءة فروق مهمة برمجية',
    activity: { feminine: 'تقرأ فروق مهمة برمجية', masculine: 'يقرأ فروق مهمة برمجية' },
  },
  approve_coding_step: {
    kind: 'write',
    label: 'الموافقة على خطوة برمجية',
    activity: { feminine: 'توافق على خطوة برمجية', masculine: 'يوافق على خطوة برمجية' },
  },
  reject_coding_step: {
    kind: 'write',
    label: 'رفض خطوة برمجية',
    activity: { feminine: 'ترفض خطوة برمجية', masculine: 'يرفض خطوة برمجية' },
  },
};

export function isChatAgentToolName(value: string): value is ChatAgentToolName {
  return (CHAT_AGENT_TOOL_NAMES as readonly string[]).includes(value);
}

/** Only this status may be confirmed or declined. */
export function chatAgentActionIsOpen(status: ChatAgentActionStatus): boolean {
  return status === 'proposed';
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function amount(value: unknown): string {
  if (value === undefined || value === null || value === '') return '';
  const number = typeof value === 'number' ? value : Number(text(value));
  return Number.isFinite(number) ? String(number) : '';
}

/**
 * The two halves of a remote tool's audit name, or `null` for a first-party one.
 *
 * The stored form is `app:<connectionId>:<tool>`: stable across a rename and
 * across a second member connecting the same app, which is the whole reason the
 * model's `app_<slug>_<tool>` name is never persisted (ADR-0155, decision 11).
 */
export function appToolParts(tool: string): { connectionId: string; toolName: string } | null {
  if (!tool.startsWith('app:')) return null;
  const rest = tool.slice('app:'.length);
  const separator = rest.indexOf(':');
  if (separator <= 0 || separator === rest.length - 1) return null;
  return { connectionId: rest.slice(0, separator), toolName: rest.slice(separator + 1) };
}

/** The arguments a card shows for a tool we did not write, bounded and readable. */
function appArguments(values: Record<string, unknown>): string {
  return Object.entries(values)
    .slice(0, 3)
    .map(([key, value]) => {
      const shown =
        typeof value === 'string'
          ? value
          : typeof value === 'number' || typeof value === 'boolean'
            ? String(value)
            : (JSON.stringify(value) ?? '');
      return `${key}: ${shown.length > 40 ? `${shown.slice(0, 40)}…` : shown}`;
    })
    .filter((pair) => !pair.endsWith(': '))
    .join('، ');
}

/**
 * The proposal in plain words: the tool's name in Arabic, then the arguments a
 * member would recognise. It never throws — a proposal whose arguments do not
 * parse is exactly the case the confirm step refuses, and the card still has to
 * draw something readable.
 *
 * A remote tool has no Arabic label we wrote, so the card names the app the
 * member chose and the server's own tool name beside the arguments. `appName`
 * is resolved when the card is read; without it (a connection since deleted) the
 * card still says what was proposed.
 */
export function chatAgentActionSentence(
  tool: string,
  args: unknown,
  appName?: string | null
): string {
  const values = (typeof args === 'object' && args !== null ? args : {}) as Record<string, unknown>;

  const remote = appToolParts(tool);
  if (remote) {
    const app = text(appName ?? '') || 'تطبيق';
    const name = remote.toolName.replace(/[_-]+/g, ' ').trim() || 'إجراء';
    const shown = appArguments(values);
    return [`${app} — ${name}`, shown].filter(Boolean).join(' · ');
  }

  const info = isChatAgentToolName(tool) ? CHAT_AGENT_TOOLS[tool] : null;
  const label = info?.label ?? 'إجراء';

  const parts = [
    text(values.name),
    text(values.meta_title),
    text(values.slug) && `«${text(values.slug)}»`,
    text(values.content) && `«${text(values.content).slice(0, 60)}»`,
    text(values.description) && `«${text(values.description).slice(0, 60)}»`,
    text(values.full_name),
    text(values.course_slug),
  ].filter(Boolean);

  switch (tool) {
    // An undo is drawn from the original effect's label; the server writes it
    // into the card's arguments so neither client has to re-derive it (#1446).
    case 'undo_effect': {
      const undone = text(values.label);
      return undone ? `تراجع عن ${undone}` : 'تراجع عن هذا التأثير';
    }
    case 'record_expense':
    case 'edit_expense': {
      const sum = amount(values.amount);
      const currency = text(values.currency);
      const money = sum ? `${sum}${currency ? ` ${currency}` : ''}` : '';
      return [label, money].filter(Boolean).join(' — ');
    }
    // An empty time removes the reminder here, in the form and in both producers (ADR-0211).
    case 'set_habit_reminder': {
      const at = text(values.reminder_time);
      return at ? `${label} — ${at}` : `${label} — إزالة التذكير`;
    }
    case 'toggle_log': {
      const date = text(values.date);
      const done =
        values.completed === true ? 'تمام' : values.completed === false ? 'غير مكتمل' : '';
      return date ? `${label} — ${date}${done ? ` — ${done}` : ''}` : label;
    }
    case 'set_budget': {
      const month = text(values.month);
      const sum = amount(values.amount);
      return month && sum ? `${label} — ${month} — ${sum}` : label;
    }
    case 'delete_habit': {
      const name = text(values.name);
      return name ? `${label} — «${name.slice(0, 60)}»` : label;
    }
    case 'delete_expense': {
      const name = text(values.name);
      const sum = amount(values.amount);
      return name ? `${label} — «${name.slice(0, 60)}»${sum ? ` — ${sum}` : ''}` : label;
    }
    case 'get_post_by_slug':
      return text(values.slug) ? `${label} «${text(values.slug)}»` : label;
    case 'remember': {
      // The fact is the card: the member reads what will be kept before saying
      // yes, which is the whole point of a write that is a proposal.
      const fact = text(values.text);
      return fact ? `${label} — «${fact.slice(0, 60)}»` : label;
    }
    case 'create_reminder': {
      // The sentence and the time the member named, not a UTC instant: the card
      // is what they confirm. The resolved wall-clock line arrives after the
      // confirm, when the tool's own answer names it (ADR-0184, #1445).
      const body = text(values.text);
      const at = text(values.at);
      const delay = Number(values.after_minutes);
      const day = Number(values.day_offset ?? 0);
      const when = at
        ? `${formatReminderDay(Number.isFinite(day) ? day : 0)}الساعة ${formatMemberClock(at)}`
        : values.after_minutes !== undefined && Number.isFinite(delay)
          ? `بعد ${formatReminderDelay(delay)}`
          : '';
      return [label, body && `«${body.slice(0, 60)}»`, when].filter(Boolean).join(' — ');
    }
    case 'create_link': {
      const url = text(values.url);
      return url ? `${label} — «${url.slice(0, 60)}»` : label;
    }
    case 'delete_link': {
      const code = text(values.code);
      return code ? `${label} «${code}»` : label;
    }
    case 'create_note':
    case 'update_note':
    case 'create_post_comment':
    case 'edit_post_comment': {
      const body = text(values.body);
      return body ? `${label} — «${body.slice(0, 60)}»` : label;
    }
    case 'delete_post_comment': {
      // The body is the card's name for the row, not an argument the service uses.
      const body = text(values.body);
      return body ? `${label} — «${body.slice(0, 60)}»` : label;
    }
    case 'set_post_like': {
      const slug = text(values.slug);
      const state = values.liked === true ? 'إعجاب' : values.liked === false ? 'إلغاء إعجاب' : '';
      return slug ? `${label} — «${slug}»${state ? ` — ${state}` : ''}` : label;
    }
    case 'update_profile': {
      const name = text(values.name);
      const bio = text(values.bio);
      return name || bio ? `${label} — «${(name || bio).slice(0, 60)}»` : label;
    }
    case 'delete_note': {
      // A tier-3 card names the row: the member confirms the note, not an id
      // (ADR-0180). The handler checks the name against the row before deleting.
      const name = text(values.name) || text(values.body).split('\n')[0]?.trim() || '';
      return name ? `${label} — «${name.slice(0, 60)}»` : label;
    }
    // The store cards (issue #1436). The app's own name is the whole card: a
    // consent URL, a key, a token or a provider's code never rides in `args`,
    // so nothing secret can be read off a proposal or its history.
    case 'connect_app':
    case 'disconnect_app':
    case 'revoke_app':
    case 'revoke_inbound_client': {
      const app = text(values.name);
      return app ? `${label} — «${app.slice(0, 60)}»` : label;
    }
    // The admin cards (ADR-0180, decision 10). A report decision names the
    // outcome; the member lookup names the term it searched, so an empty search
    // still reads as "the whole directory".
    case 'admin_decide_report': {
      const decision = text(values.status);
      return decision === 'reviewed'
        ? `${label} — مراجعة`
        : decision === 'dismissed'
          ? `${label} — استبعاد`
          : label;
    }
    case 'admin_list_members':
    case 'admin_list_reports': {
      const term = text(values.search) || text(values.status);
      return term ? `${label} — «${term.slice(0, 60)}»` : label;
    }
    // The coding agent's cards (ADR-0219). Starting a task names the work, the
    // repository, the branch and the runner's cap, all resolved by the server
    // when the proposal was written (#2016); a step decision names the step
    // itself, the way a delete names its row, so the member confirms that step
    // and not an opaque task id.
    case 'start_coding_task': {
      const title = text(values.title);
      const repo = text(values.repo);
      const branch = text(values.branch);
      const minutes = amount(values.runnerMinutes);
      const used = amount(values.tasksUsed);
      const cap = amount(values.tasksCap);
      return [
        label,
        title && `«${title.slice(0, 60)}»`,
        repo && `مستودع ${repo}`,
        branch && `فرع ${branch}`,
        minutes && `حتى ${minutes} دقيقة`,
        used && cap && `${used} من ${cap} هذا الشهر`,
      ]
        .filter(Boolean)
        .join(' — ');
    }
    case 'coding_task_status': {
      const id = text(values.taskId);
      return id ? `${label} — ${id}` : label;
    }
    case 'coding_task_diff': {
      const id = text(values.taskId);
      const step = text(values.stepId);
      return id ? `${label} — ${id}${step ? ` — ${step}` : ''}` : label;
    }
    case 'approve_coding_step':
    case 'reject_coding_step': {
      const step = text(values.stepId);
      return step ? `${label} — «${step}»` : label;
    }
    default:
      return parts.length > 0 ? `${label} — ${parts[0]}` : label;
  }
}
