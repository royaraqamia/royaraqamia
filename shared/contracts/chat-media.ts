import { z } from 'zod';

import { CHAT_MEDIA_KINDS } from './chat-media-constants';
export * from './chat-media-constants';

/**
 * A file a member generated through a connected MCP tool (ADR-0216, extended
 * for audio and generic files). The vendor's bytes are fetched by the server
 * with the member's own encrypted connector token and stored in
 * `chat-attachments`. What crosses to the browser is only this descriptor: a
 * same-origin route that mints a fresh signed URL on every read, the kind, the
 * MIME type and whatever presentation metadata the tool supplied.
 *
 * SVG stays a `file`, never an `image`: a script is not something the viewer
 * draws. A drawing the assistant writes itself stays the free SVG lane.
 */
export const ChatMediaSchema = z.strictObject({
  kind: z.enum(CHAT_MEDIA_KINDS),
  /** Same-origin, never a vendor URL: see `CHAT_MEDIA_ROUTE`. */
  url: z.string().min(1).max(2048),
  mimeType: z.string().min(1).max(120),
  /** The provider's display name, when it gave one. */
  fileName: z.string().min(1).max(255).optional(),
  /** The stored byte count, when known. */
  byteSize: z.number().int().nonnegative().optional(),
  /** The connector whose tool produced this file, for attribution. */
  appName: z.string().min(1).max(120).optional(),
  /** Spoken words for a generated speech clip, when the tool supplies them. */
  transcript: z.string().min(1).max(20_000).optional(),
});

export type ChatMedia = z.infer<typeof ChatMediaSchema>;
