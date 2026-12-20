/**
 * The three viewer words a bubble or a forward door needs on a page's first
 * frame. The rest of the viewer's copy stays in its lazy chunk, so a route
 * that never opens a file does not pay for it (see ADR-0246).
 */
export const FILE_VIEWER_INLINE_COPY = {
  open: 'فتح',
  forward: 'إرسال إلى محادثة',
  chooseChat: 'اختر محادثة',
  forwarded: 'أُرسل الملف إلى المحادثة',
  forwardFailed: 'تعذّر إرسال الملف، حاول مرة أخرى',
  /** Shown as the sender of the member's own attachments in viewer metadata. */
  selfSender: 'أنت',
} as const;
