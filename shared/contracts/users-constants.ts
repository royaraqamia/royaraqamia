/** The users contract's values, apart from its schemas. */

/** Validation the avatar upload endpoint and the editor both enforce. */
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;

export const AVATAR_ALLOWED_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
] as const;
