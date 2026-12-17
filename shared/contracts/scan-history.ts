import { z } from 'zod';

import { SCAN_HISTORY_KINDS, SCAN_HISTORY_LABEL_MAX } from './scan-history-constants';
export * from './scan-history-constants';
/**
 * What a scan leaves behind, when the member is signed in (ADR-0205).
 *
 * The row is a **summary, and only a summary**: the kind, the format, and one
 * identifying label. The payload never leaves the device — not because the
 * server filters it, but because the write this module builds has nowhere to put
 * it. The schema below is strict for the same reason: a client that tried to send
 * `value` alongside these three fields is refused, so "we do not store the code"
 * is a property of the route rather than a promise in a comment.
 *
 * The label is chosen per kind from the part of the payload that identifies the
 * code without being the secret:
 *
 *   link     the host. Not the path, not the query: a signed URL and a tracking
 *            parameter both live there.
 *   email    the domain. The local part is the person.
 *   phone    the last three digits, masked. Enough to know which number.
 *   sms      the same number the message would go to.
 *   wifi     the SSID. The password is the payload's point and stays on device.
 *   contact  the display name. An address book is not a scan log.
 *   location the coordinates are a movement record, so the row has none.
 *   otp      the issuer. The secret is the credential.
 *   text     nothing. A plain-text QR can be a password on a card.
 *
 * ADR-0205 records the alternative (a server-side credential vault) and why it
 * was refused: the row would then exist only to be filtered out of every turn,
 * and a turn goes to a model provider.
 */

export type ScanHistoryKind = (typeof SCAN_HISTORY_KINDS)[number];

export const ScanHistoryKindSchema = z.enum(SCAN_HISTORY_KINDS);

/**
 * The one write the Scanner sends.
 *
 * Three fields, all bounded, no `value`. The detector's own names are lowercased
 * and folded to `[a-z0-9_]` before they travel, so a browser that reports
 * `QR_CODE` and one that reports `qr_code` are one row rather than two.
 */
export const ScanHistoryRecordSchema = z.strictObject({
  kind: ScanHistoryKindSchema,
  format: z
    .string()
    .min(1)
    .max(32)
    .regex(/^[a-z0-9_]+$/, 'صيغة غير معروفة'),
  label: z
    .string()
    .max(SCAN_HISTORY_LABEL_MAX, 'التسمية أطول من المسموح')
    .refine((value) => !/\p{Cc}/u.test(value), 'تسمية غير صالحة')
    .nullable()
    .optional(),
});

export type ScanHistoryRecord = z.infer<typeof ScanHistoryRecordSchema>;

/** One row as both clients draw it. */
export const ScanHistoryEntrySchema = z.object({
  id: z.string(),
  kind: ScanHistoryKindSchema,
  format: z.string(),
  label: z.string().nullable(),
  /** `YYYY/MM/DD` in Damascus, so both clients render the same day without a clock. */
  lastSeenDate: z.string(),
  lastSeenAt: z.string(),
  seenCount: z.number().int().positive(),
});

export type ScanHistoryEntry = z.infer<typeof ScanHistoryEntrySchema>;

/** The list, newest first, at most [SCAN_HISTORY_LIMIT] rows. */
export const ScanHistoryResultSchema = z.object({
  success: z.boolean(),
  entries: z.array(ScanHistoryEntrySchema).optional(),
  error: z.string().optional(),
});

export type ScanHistoryResult = z.infer<typeof ScanHistoryResultSchema>;

/** The write's answer: the row as it now stands, or a sentence saying why not. */
export const ScanHistoryRecordResultSchema = z.object({
  success: z.boolean(),
  entry: ScanHistoryEntrySchema.optional(),
  error: z.string().optional(),
});

export type ScanHistoryRecordResult = z.infer<typeof ScanHistoryRecordResultSchema>;

/** The clear's answer: how many rows went, so "nothing was there" is visible. */
export const ScanHistoryClearResultSchema = z.object({
  success: z.boolean(),
  cleared: z.number().int().nonnegative().optional(),
  error: z.string().optional(),
});

export type ScanHistoryClearResult = z.infer<typeof ScanHistoryClearResultSchema>;
