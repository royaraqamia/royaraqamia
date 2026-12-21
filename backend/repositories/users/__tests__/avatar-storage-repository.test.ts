import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/backend/models/database.types';
import {
  AVATARS_BUCKET,
  createAvatarStorageRepository,
} from '@/backend/repositories/users/avatar-storage-repository';

function makeClient() {
  const upload = vi.fn().mockResolvedValue({ error: null });
  const remove = vi.fn().mockResolvedValue({ error: null });
  const getPublicUrl = vi.fn((name: string) => ({
    data: {
      publicUrl: `https://proj.supabase.co/storage/v1/object/public/${AVATARS_BUCKET}/${name}`,
    },
  }));
  const from = vi.fn().mockReturnValue({ upload, remove, getPublicUrl });
  const client = { storage: { from } } as unknown as SupabaseClient<Database>;
  return { client, from, upload, remove, getPublicUrl };
}

describe('createAvatarStorageRepository', () => {
  it('uploads under the caller folder and returns the public URL', async () => {
    const { client, from, upload } = makeClient();
    const repository = createAvatarStorageRepository(client);

    const url = await repository.upload('user-1', new File(['x'], 'me.PNG', { type: 'image/png' }));

    expect(from).toHaveBeenCalledWith(AVATARS_BUCKET);
    const [path, , options] = upload.mock.calls[0] as [string, unknown, { contentType: string }];
    expect(path).toMatch(/^user-1\/[0-9a-f-]+\.png$/);
    expect(options.contentType).toBe('image/png');
    expect(url).toBe(`https://proj.supabase.co/storage/v1/object/public/${AVATARS_BUCKET}/${path}`);
  });

  it('deletes the object named by a public avatar URL in the caller folder', async () => {
    const { client, remove } = makeClient();
    const repository = createAvatarStorageRepository(client);

    await repository.remove(
      'user-1',
      `https://proj.supabase.co/storage/v1/object/public/${AVATARS_BUCKET}/user-1/old.png`
    );

    expect(remove).toHaveBeenCalledWith(['user-1/old.png']);
  });

  it('ignores a URL that does not point at the avatars bucket', async () => {
    const { client, remove } = makeClient();
    const repository = createAvatarStorageRepository(client);

    await repository.remove('user-1', 'https://example.com/some/other/image.png');

    expect(remove).not.toHaveBeenCalled();
  });

  it("never deletes another member's object named by the stored URL", async () => {
    const { client, remove } = makeClient();
    const repository = createAvatarStorageRepository(client);

    await repository.remove(
      'user-1',
      `https://proj.supabase.co/storage/v1/object/public/${AVATARS_BUCKET}/user-2/avatar.png`
    );
    await repository.remove(
      'user-1',
      `https://proj.supabase.co/storage/v1/object/public/${AVATARS_BUCKET}/user-10/avatar.png`
    );

    expect(remove).not.toHaveBeenCalled();
  });

  it('refuses encoded traversal and malformed paths before touching storage', async () => {
    const { client, remove } = makeClient();
    const repository = createAvatarStorageRepository(client);
    const base = `https://proj.supabase.co/storage/v1/object/public/${AVATARS_BUCKET}/`;

    for (const path of [
      'user-1/%2e%2e/user-2/avatar.png',
      'user-1/%2e%2e%2fuser-2%2favatar.png',
      'user-1/%2E%2E/user-2/avatar.png',
      'user-1/%252e%252e/user-2/avatar.png',
      'user-1/..%2fuser-2/avatar.png',
      'user-1//avatar.png',
      'user-1/avatar.png%',
      'user-1/',
      'user-1',
    ]) {
      await repository.remove('user-1', `${base}${path}`);
    }

    expect(remove).not.toHaveBeenCalled();
  });
});
