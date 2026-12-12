import { describe, expect, it, vi } from 'vitest';

import {
  addedFiles,
  collisions,
  findCollisions,
  migrationsOf,
  versionOf,
} from '../check-migration-collisions.mjs';

/**
 * The cross-pull-request half of the migration guard (#2435): a version two
 * files claim is only visible in one tree, and the merge is where it costs a
 * silently skipped migration.
 */

const OUR_FILE = '20270310000000_perf_samples_launch_phases.sql';
const THEIR_FILE = '20270310000000_chat_draft_hidden_thread.sql';

describe('versionOf', () => {
  it('reads the version and the file name out of a migration path', () => {
    expect(versionOf(`supabase/migrations/${OUR_FILE}`)).toEqual({
      version: '20270310000000',
      file: OUR_FILE,
    });
  });

  it('ignores a name the tooling could not order', () => {
    expect(versionOf('supabase/migrations/perf_samples.sql')).toBeNull();
    expect(versionOf('supabase/migrations/2027031000000_short.sql')).toBeNull();
  });
});

describe('addedFiles and migrationsOf', () => {
  it('keeps only what the branch adds', () => {
    expect(
      addedFiles(
        [OUR_FILE, '20270309000000_chat_draft_attachments.sql'],
        ['20270309000000_chat_draft_attachments.sql']
      )
    ).toEqual([OUR_FILE]);
  });

  it('drops anything that is not a migration', () => {
    expect(migrationsOf([OUR_FILE, 'README.md']).map((m) => m.version)).toEqual(['20270310000000']);
  });
});

describe('collisions', () => {
  it('reports one version claimed by two different files', () => {
    expect(collisions(migrationsOf([OUR_FILE]), migrationsOf([THEIR_FILE]))).toEqual([
      { version: '20270310000000', ours: OUR_FILE, theirs: THEIR_FILE },
    ]);
  });

  it('treats the same file on both sides as a stacked branch, not a collision', () => {
    expect(collisions(migrationsOf([OUR_FILE]), migrationsOf([OUR_FILE]))).toEqual([]);
  });

  it('reports nothing when the versions differ', () => {
    expect(
      collisions(migrationsOf([OUR_FILE]), migrationsOf(['20270311000000_another_change.sql']))
    ).toEqual([]);
  });
});

describe('findCollisions', () => {
  const json = (body) => ({ ok: true, status: 200, json: async () => body });

  it('compares this branch with every other open pull request', async () => {
    const fetchImpl = vi.fn(async (url) => {
      if (String(url).includes('/pulls?')) {
        return json([
          { number: 2432, title: 'this one', draft: false, head: { sha: 'aaa' } },
          {
            number: 2424,
            title: 'the other one',
            draft: false,
            head: { sha: 'bbb' },
          },
          { number: 2400, title: 'unrelated', draft: false, head: { sha: 'ccc' } },
        ]);
      }
      if (String(url).includes('ref=bbb')) {
        return json([{ name: THEIR_FILE }, { name: '20270309000000_chat_draft_attachments.sql' }]);
      }
      return json([{ name: '20270311000000_something_else.sql' }]);
    });

    const found = await findCollisions({
      token: 't',
      repo: 'o/r',
      prNumber: 2432,
      fetchImpl,
      log: () => undefined,
      oursAdded: [OUR_FILE],
      mainFiles: ['20270309000000_chat_draft_attachments.sql'],
    });

    expect(found).toEqual([
      {
        version: '20270310000000',
        ours: OUR_FILE,
        theirs: THEIR_FILE,
        pull: 2424,
        title: 'the other one',
      },
    ]);
  });

  it('skips its own pull request and drafts', async () => {
    const fetchImpl = vi.fn(async () => json([]));

    const found = await findCollisions({
      token: 't',
      repo: 'o/r',
      prNumber: 2432,
      fetchImpl,
      log: () => undefined,
      oursAdded: [OUR_FILE],
      mainFiles: [],
    });

    expect(found).toEqual([]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('asks nothing when this change adds no migration', async () => {
    const fetchImpl = vi.fn();
    const log = vi.fn();

    const found = await findCollisions({
      token: 't',
      repo: 'o/r',
      prNumber: 2432,
      fetchImpl,
      log,
      oursAdded: [],
      mainFiles: [],
    });

    expect(found).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('No migration in this change; nothing to collide.');
  });
});
