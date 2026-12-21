/**
 * «محادثة جديدة», the picker's words.
 *
 * The page is a document surface while the Chats surface is a to-do port
 * (`docs/mobile/parity-plan.json`), so these strings have no generated Kotlin
 * twin. The words it shares with the roster — the scope badges, the
 * connect-app door, the division names — are imported from
 * `ASSISTANT_HOME_COPY`, not repeated here.
 *
 * Both tabs name a kind of conversation, never the code: «الأشخاص» is who a
 * member writes to, «الوكلاء» is the roster a member hires from.
 */
export const NEW_CHAT_PICKER_COPY = {
  title: 'محادثة جديدة',
  description: 'ابدأ محادثة مع عضو أو وكيل في رؤيَة رَقَميَّة.',

  /** The screen's own chrome. */
  back: 'العودة إلى المحادثات',
  tabsLabel: 'أنواع المحادثات',
  tabMembers: 'الأشخاص',
  tabTeam: 'الوكلاء',

  /** One field, whose words follow the tab it filters. */
  searchMembersLabel: 'ابحث في الأشخاص',
  searchMembersPlaceholder: 'ابحث بالاسم أو المعرِّف',
  searchTeamLabel: 'ابحث في الوكلاء',
  searchTeamPlaceholder: 'ابحث بالاسم أو التخصص...',
  searchClear: 'مسح البحث',

  /** The answers, in both lists. */
  searching: 'جاري البحث...',
  shortQuery: 'اكتب حرفين على الأقل للبحث.',
  noMemberResults: 'لا يوجد شخص يطابق «{query}».',
  noTeamResults: 'لا يوجد وكيل يطابق «{query}».',
  membersAria: 'قائمة الأشخاص',
  teamAria: 'قائمة الوكلاء',
  teamShowMore: 'عرض المزيد من الوكلاء',
  membersEmpty: 'لا أعضاء ظاهرين بعد.',
  teamEmpty: 'لا وكلاء في الفريق بعد.',
  teamLoading: 'جاري تحميل الوكلاء...',
  teamFailed: 'تعذّر تحميل الوكلاء.',
  retry: 'إعادة المحاولة',
} as const;

export type NewChatPickerCopy = typeof NEW_CHAT_PICKER_COPY;
