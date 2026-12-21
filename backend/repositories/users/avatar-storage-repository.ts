import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/backend/models/database.types';

export const AVATARS_BUCKET = 'avatars';

export interface AvatarStorageRepository {
  /** Store the image under the caller's folder and return its public URL. */
  upload(userId: string, file: File): Promise<string>;
  /**
   * Delete a previously stored avatar by its public URL. Only an object under
   * `userId`'s own folder is ever removed; unknown, malformed or foreign paths
   * are ignored (#2683).
   */
  remove(userId: string, url: string): Promise<void>;
}

export function createAvatarStorageRepository(
  supabase: SupabaseClient<Database>
): AvatarStorageRepository {
  return {
    async upload(userId, file) {
      const extension = file.name.split('.').pop()?.toLowerCase() || 'png';
      const fileName = `${userId}/${crypto.randomUUID()}.${extension}`;

      const { error } = await supabase.storage.from(AVATARS_BUCKET).upload(fileName, file, {
        cacheControl: '3600',
        upsert: false,
        contentType: file.type,
      });
      if (error) throw error;

      const { data } = supabase.storage.from(AVATARS_BUCKET).getPublicUrl(fileName);
      return data.publicUrl;
    },

    async remove(userId, url) {
      const path = extractAvatarPath(url, userId);
      if (!path) return;
      await supabase.storage.from(AVATARS_BUCKET).remove([path]);
    },
  };
}

/**
 * Pull the object path out of a public bucket URL when it belongs to the
 * caller's own folder, or null if it is not ours or could escape that folder.
 */
function extractAvatarPath(url: string, userId: string): string | null {
  const marker = `/storage/v1/object/public/${AVATARS_BUCKET}/`;
  try {
    const { pathname } = new URL(url);
    const index = pathname.indexOf(marker);
    if (index === -1) return null;
    const raw = pathname.slice(index + marker.length);
    if (!raw) return null;
    // Decode repeatedly: the Storage client takes a literal path, and a second
    // encoding (`%252e%252e`) must not smuggle a traversal past this check.
    let path = raw;
    for (let pass = 0; pass < 5; pass += 1) {
      const decoded = decodeURIComponent(path);
      if (decoded === path) return isOwnedAvatarPath(path, userId) ? path : null;
      path = decoded;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Strictly under `<userId>/`: one leading segment equals the caller and no
 * segment is empty or a dot segment after decoding. `new URL` normalizes raw
 * `..` segments; decoding the suffix here catches the percent-encoded form
 * (`%2e%2e`, `%2f`) that Storage would otherwise treat as traversal.
 */
function isOwnedAvatarPath(path: string, userId: string): boolean {
  if (!userId || userId.includes('/') || path.includes('\0') || path.includes('\\')) return false;
  const segments = path.split('/');
  if (segments.length < 2 || segments[0] !== userId) return false;
  return segments.every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}
