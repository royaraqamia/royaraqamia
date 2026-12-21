import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import { createSupabaseAssistantIdentityRepository } from '@/backend/repositories/agent/assistant-identity-repository';

interface Result {
  data?: unknown;
  error?: unknown;
}

/** A PostgREST-shaped fake: the filters are the contract being tested. */
class Builder {
  constructor(
    private readonly calls: string[],
    private readonly result: () => Result
  ) {}

  private log(operation: string): this {
    this.calls.push(operation);
    return this;
  }

  select() {
    return this.log('select');
  }
  single() {
    return this.log('single');
  }
  maybeSingle() {
    return this.log('maybeSingle');
  }
  eq(column: string, value: unknown) {
    return this.log(`eq ${column}=${String(value)}`);
  }
  upsert(row: unknown, options: unknown) {
    return this.log(`upsert ${JSON.stringify(row)} ${JSON.stringify(options)}`);
  }
  delete() {
    return this.log('delete');
  }
  then(resolve: (value: Result) => unknown, reject?: (reason: unknown) => unknown) {
    return Promise.resolve(this.result()).then(resolve, reject);
  }
}

function makeClient(result: Result = { data: null, error: null }) {
  const calls: string[] = [];
  const client = {
    from: () => new Builder(calls, () => result),
  } as unknown as SupabaseClient;
  return { client, calls };
}

const row = {
  name: null,
  avatar_variant: null,
  avatar_url: null,
  voice: 'feminine',
  tone: 'default',
  note: null,
  updated_at: null,
};

describe('the assistant identity repository (ADR-0234 decision 2)', () => {
  it('reads the named key, defaulting to the general assistant', async () => {
    const { client, calls } = makeClient({ data: row, error: null });
    const repository = createSupabaseAssistantIdentityRepository(client);

    await repository.read('user-1');
    await repository.read('user-1', 'dentist');

    expect(calls).toEqual([
      'select',
      'eq user_id=user-1',
      'eq assistant_key=default',
      'maybeSingle',
      'select',
      'eq user_id=user-1',
      'eq assistant_key=dentist',
      'maybeSingle',
    ]);
  });

  it('writes and clears the named key, with the composite conflict target', async () => {
    const { client, calls } = makeClient({ data: row, error: null });
    const repository = createSupabaseAssistantIdentityRepository(client);
    const input = {
      name: null,
      avatarVariant: null,
      voice: 'feminine' as const,
      tone: 'default' as const,
      note: null,
    };

    await repository.upsert('user-1', 'dentist', input, '2026-11-30T00:00:00.000Z');
    await repository.setAvatar(
      'user-1',
      'dentist',
      'https://cdn.test/one.png',
      '2026-11-30T00:00:00.000Z'
    );

    expect(calls[0]).toContain('"assistant_key":"dentist"');
    expect(calls[0]).toContain('"onConflict":"user_id,assistant_key"');
    expect(calls[3]).toContain('"assistant_key":"dentist"');
    expect(calls[3]).toContain('https://cdn.test/one.png');
  });

  it('deletes only the named key on reset', async () => {
    const { client, calls } = makeClient({ error: null });
    const repository = createSupabaseAssistantIdentityRepository(client);

    await repository.reset('user-1', 'dentist');

    expect(calls).toEqual(['delete', 'eq user_id=user-1', 'eq assistant_key=dentist']);
  });

  it('writes the face through the service-role client, keeping the rest on the session', async () => {
    const session = makeClient({ data: row, error: null });
    const admin = makeClient({ data: row, error: null });
    const repository = createSupabaseAssistantIdentityRepository(session.client, admin.client);

    await repository.setAvatar(
      'user-1',
      'default',
      'https://cdn.test/face.png',
      '2026-11-30T00:00:00.000Z'
    );

    expect(admin.calls[0]).toContain('avatar_url');
    expect(admin.calls[0]).toContain('https://cdn.test/face.png');
    expect(session.calls).toEqual([]);

    await repository.upsert(
      'user-1',
      'default',
      { name: 'حكيم', avatarVariant: null, voice: 'masculine', tone: 'default', note: null },
      '2026-11-30T00:00:00.000Z'
    );
    expect(session.calls[0]).toContain('upsert');
    expect(session.calls[0]).not.toContain('avatar_url');
    expect(admin.calls.filter((call) => call.startsWith('upsert'))).toHaveLength(1);
  });
});
