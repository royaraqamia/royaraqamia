/**
 * Web-only copy for the owner's private rows on their public profile.
 *
 * These strings are deliberately not in `shared/copy/profile.json`: the native
 * profile is an enabled port (ADR-0098) and this block is an owner-only web
 * affordance with no app counterpart. Keeping it out of the shared source lets
 * the port keep drawing exactly the states it already measures. The reason is
 * recorded in `docs/mobile/parity.json`.
 */
export const OWN_POSTS_COPY = {
  listAriaLabel: 'مسوداتك ومنشوراتك المجدولة',
  draftBadge: 'مسودة',
  scheduledBadge: 'مجدولة بتاريخ {date}',
  editedAt: 'آخر تعديل بتاريخ {date}',
  edit: 'تعديل',
  publishNow: 'نشر الآن',
  schedule: 'جدولة',
  reschedule: 'إعادة الجدولة',
  delete: 'حذف',
  deleteTitle: 'حذف المسودة؟',
  deleteMessage: 'ستُحذف المسودة نهائياً من حسابك ولا يمكن التراجع عنها.',
  deleteConfirm: 'حذف',
  deleteCancel: 'إلغاء',
  deleteFailed: 'فشل حذف المسودة',
  publishFailed: 'فشل نشر المنشور',
  draftSaved: 'تمَّ حفظ المسودَّة',
  scheduled: 'تمَّت جدولة المنشور',
  published: 'تمَّ نشر منشورك',
} as const;
