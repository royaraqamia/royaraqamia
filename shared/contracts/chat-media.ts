import { z } from 'zod';

import { CHAT_MEDIA_KINDS } from './chat-media-constants';
export * from './chat-media-constants';
/**
 * A picture or clip a member generated through a connected app (ADR-0216).
 *
 * The vendor's bytes are fetched by the server with the member's own encrypted
 * connector token and stored in `chat-attachments`. What crosses to the browser
 * is only this descriptor: a same-origin route that mints a fresh signed URL on
 * every read, the kind, and the MIME type. No vendor token and no vendor link is
 * ever given to a client, so a thread reopened tomorrow draws from our bucket.
 *
 * This is the paid lane. A drawing the assistant writes itself stays the free
 * SVG lane in ADR-0215 and never becomes one of these rows.
 */

export const ChatMediaSchema = z.strictObject({
  kind: z.enum(CHAT_MEDIA_KINDS),
  /** Same-origin, never a vendor URL: see `CHAT_MEDIA_ROUTE`. */
  url: z.string().min(1).max(2048),
  mimeType: z.string().min(1).max(120),
});

export type ChatMedia = z.infer<typeof ChatMediaSchema>;
