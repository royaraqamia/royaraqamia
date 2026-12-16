import { z } from 'zod';

import { CHAT_ATTACHMENTS_SERVER_COPY } from '@/backend/services/chat/chat-attachments-copy';
import {
  CHAT_AGENT_DOCUMENTS_PER_TURN_MAX,
  CHAT_AGENT_IMAGES_PER_TURN_MAX,
  CHAT_ATTACHMENTS_PER_MESSAGE_MAX,
  CHAT_BODY_MAX,
  ChatAttachmentInputSchema,
  ChatLocationInputSchema,
  chatTurnDocuments,
  chatTurnImages,
} from '@/shared/contracts/chat';
import { ScreenContextInputSchema } from '@/shared/contracts/screen-context-schema';

/**
 * The server's turn request, including a shared point.
 *
 * It lives beside the controller rather than in `shared/contracts/chat.ts`
 * because the browser never parses it, and adding the location schema there
 * would ride the shared client chunk every route pays for. The bounds mirror
 * `ChatAgentTurnSchema`, which stays the browser-facing contract.
 */
export const ChatAgentTurnRequestSchema = z
  .object({
    body: z.string().trim().max(CHAT_BODY_MAX, 'السؤال طويل جداً').optional(),
    clientId: z.string().uuid('معرِّف الرسالة غير صالح').optional(),
    attachments: z
      .array(ChatAttachmentInputSchema)
      .max(CHAT_ATTACHMENTS_PER_MESSAGE_MAX, CHAT_ATTACHMENTS_SERVER_COPY.tooMany)
      .optional(),
    location: ChatLocationInputSchema.optional(),
    screen: ScreenContextInputSchema.optional(),
  })
  .refine(
    (value) =>
      Boolean(value.body) || (value.attachments?.length ?? 0) > 0 || Boolean(value.location),
    { message: 'اكتب سؤالك أو أرسل ملفاً' }
  )
  .refine((value) => chatTurnImages(value.attachments) <= CHAT_AGENT_IMAGES_PER_TURN_MAX, {
    message: 'ثلاث صور في السؤال الواحد',
  })
  .refine((value) => chatTurnDocuments(value.attachments) <= CHAT_AGENT_DOCUMENTS_PER_TURN_MAX, {
    message: 'مستند واحد في السؤال الواحد',
  });

export type ChatAgentTurnRequestInput = z.infer<typeof ChatAgentTurnRequestSchema>;
