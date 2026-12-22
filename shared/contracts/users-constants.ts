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

/**
 * The profile contracts' bounds, shared with the database check constraints in
 * `20270339000000_profile_columns_server_bounded.sql`. The Data API is a client
 * door of its own, so the SQL bounds and these values are asserted together by
 * `scripts/__tests__/profile-column-bounds-migration.test.ts`.
 */
export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 30;
export const USERNAME_PATTERN =
  /^[a-z0-9\u0621-\u064A][a-z0-9\u0621-\u064A-]*[a-z0-9\u0621-\u064A]$/;
export const PROFILE_NAME_MIN_LENGTH = 1;
export const PROFILE_NAME_MAX_LENGTH = 80;
export const PROFILE_BIO_MAX_LENGTH = 500;
