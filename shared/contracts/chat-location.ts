import { z } from 'zod';

/**
 * The query a location card asks its map with (ADR-0267).
 *
 * It lives apart from `chat.ts` on purpose: that module is read by the browser
 * on every chat screen, and a wire schema only the server parses has no business
 * in the client's first paint. `messageId` reads the point from the row; the
 * preview names the point it is about to send.
 */
export const ChatLocationMapQuerySchema = z
  .object({
    conversationId: z.string().uuid('معرِّف المحادثة غير صالح'),
    messageId: z.string().uuid('معرِّف الرسالة غير صالح').optional(),
    latitude: z.coerce.number().min(-90).max(90).optional(),
    longitude: z.coerce.number().min(-180).max(180).optional(),
    zoom: z.coerce.number().int().min(1).max(19).optional(),
  })
  .refine(
    (value) =>
      Boolean(value.messageId) || (value.latitude !== undefined && value.longitude !== undefined),
    {
      message: 'النقطة غير محددة',
      path: ['latitude'],
    }
  );

export type ChatLocationMapQuery = z.infer<typeof ChatLocationMapQuerySchema>;
