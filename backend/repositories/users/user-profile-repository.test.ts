import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/backend/models/database.types';
import { createUserProfileRepository } from '@/backend/repositories/users/user-profile-repository';

function makeClient() {
  const maybeSingle = vi.fn().mockResolvedValue({ data: null });
  const upsert = vi.fn().mockReturnValue({ maybeSingle });
  const insert = vi.fn().mockResolvedValue({ error: null });
  const eq = vi.fn().mockResolvedValue({ error: null });
  const update = vi.fn().mockReturnValue({ eq });
  const rpc = vi.fn().mockResolvedValue({ error: null });
  const from = vi.fn().mockReturnValue({ upsert, insert, update });
  return {
    client: { from, rpc } as unknown as SupabaseClient<Database>,
    from,
    upsert,
    insert,
    update,
    eq,
    rpc,
    maybeSingle,
  };
}

describe('createUserProfileRepository', () => {
  it('upserts the public users table with the profile payload', async () => {
    const { client, from, upsert, maybeSingle } = makeClient();
    const repository = createUserProfileRepository(client);

    await repository.upsert({
      id: 'u-1',
      email: 'user@example.com',
      name: 'مستخدم',
      avatar_url: 'https://avatar.com/1',
    });

    expect(from).toHaveBeenCalledWith('users');
    const [payload] = upsert.mock.calls[0] as [Record<string, unknown>];
    expect(payload).toMatchObject({
      id: 'u-1',
      email: 'user@example.com',
      name: 'مستخدم',
      avatar_url: 'https://avatar.com/1',
    });
    expect(payload.created_at).toBeDefined();
    expect(maybeSingle).toHaveBeenCalled();
  });

  it('defaults a missing avatar to null', async () => {
    const { client, upsert } = makeClient();
    const repository = createUserProfileRepository(client);

    await repository.upsert({ id: 'u-1', email: 'user@example.com', name: 'مستخدم' });

    const [payload] = upsert.mock.calls[0] as [Record<string, unknown>];
    expect(payload.avatar_url).toBeNull();
  });
});

describe('createUserProfileRepository.createIfAbsent', () => {
  it('inserts the profile when no row exists', async () => {
    const { client, insert } = makeClient();
    const repository = createUserProfileRepository(client);

    await repository.createIfAbsent({
      id: 'u-1',
      email: 'oauth@example.com',
      name: 'OAuth User',
      avatar_url: 'https://avatar.com/1',
    });

    const [payload] = insert.mock.calls[0] as [Record<string, unknown>];
    expect(payload).toMatchObject({
      id: 'u-1',
      email: 'oauth@example.com',
      name: 'OAuth User',
      avatar_url: 'https://avatar.com/1',
    });
  });

  it('swallows a unique-violation so an existing row is never overwritten', async () => {
    const { client, insert } = makeClient();
    insert.mockResolvedValue({ error: { code: '23505' } });
    const repository = createUserProfileRepository(client);

    await expect(
      repository.createIfAbsent({ id: 'u-1', email: 'oauth@example.com', name: 'OAuth User' })
    ).resolves.toBeUndefined();
  });

  it('rethrows any other insert error', async () => {
    const { client, insert } = makeClient();
    insert.mockResolvedValue({ error: { code: '23503' } });
    const repository = createUserProfileRepository(client);

    await expect(
      repository.createIfAbsent({ id: 'u-1', email: 'oauth@example.com', name: 'OAuth User' })
    ).rejects.toMatchObject({ code: '23503' });
  });
});

describe('createUserProfileRepository.updateProfile', () => {
  it('writes the member-editable fields on the caller client', async () => {
    const session = makeClient();
    const admin = makeClient();
    const repository = createUserProfileRepository(session.client, admin.client);

    await repository.updateProfile('u-1', { name: 'ريم', bio: 'مطوّرة' });

    expect(session.update).toHaveBeenCalledWith({ name: 'ريم', bio: 'مطوّرة' });
    expect(session.eq).toHaveBeenCalledWith('id', 'u-1');
    expect(admin.update).not.toHaveBeenCalled();
  });

  it('writes avatar_url through the service-role client (#2683)', async () => {
    const session = makeClient();
    const admin = makeClient();
    const repository = createUserProfileRepository(session.client, admin.client);

    await repository.updateProfile('u-1', {
      avatar_url: 'https://proj.supabase.co/storage/v1/object/public/avatars/u-1/new.png',
    });

    expect(admin.update).toHaveBeenCalledWith({
      avatar_url: 'https://proj.supabase.co/storage/v1/object/public/avatars/u-1/new.png',
    });
    expect(admin.eq).toHaveBeenCalledWith('id', 'u-1');
    expect(session.update).not.toHaveBeenCalled();
  });

  it('clears avatar_url through the service-role client too', async () => {
    const session = makeClient();
    const admin = makeClient();
    const repository = createUserProfileRepository(session.client, admin.client);

    await repository.updateProfile('u-1', { avatar_url: null });

    expect(admin.update).toHaveBeenCalledWith({ avatar_url: null });
    expect(session.update).not.toHaveBeenCalled();
  });

  it('writes username through the service-role client (#2733)', async () => {
    const session = makeClient();
    const admin = makeClient();
    const repository = createUserProfileRepository(session.client, admin.client);

    await repository.updateProfile('u-1', { username: 'ahmad' });

    expect(admin.update).toHaveBeenCalledWith({ username: 'ahmad' });
    expect(admin.eq).toHaveBeenCalledWith('id', 'u-1');
    expect(session.update).not.toHaveBeenCalled();
  });
});

describe('createUserProfileRepository.touchLastSeen', () => {
  it('calls the heartbeat RPC on the caller client', async () => {
    const session = makeClient();
    const admin = makeClient();
    const repository = createUserProfileRepository(session.client, admin.client);

    await repository.touchLastSeen();

    expect(session.rpc).toHaveBeenCalledWith('touch_last_seen');
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  it('rethrows a failed heartbeat', async () => {
    const session = makeClient();
    session.rpc.mockResolvedValue({ error: { code: '42501' } });
    const repository = createUserProfileRepository(session.client);

    await expect(repository.touchLastSeen()).rejects.toMatchObject({ code: '42501' });
  });
});
