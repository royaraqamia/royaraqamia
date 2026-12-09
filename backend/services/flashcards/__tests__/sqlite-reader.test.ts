import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';

import {
  SqliteReadError,
  SqliteReader,
  tableColumns,
} from '@/backend/services/flashcards/sqlite-reader';

/**
 * The read-only SQLite reader, on Anki's own schema.
 *
 * The collection is the committed fixture `basic.apkg`'s: a real file written by
 * SQLite, carrying the tables, the indexes and the overflow pages the reader has
 * to walk around.
 */
const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

async function collection(): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(readFileSync(join(FIXTURES, 'basic.apkg')));
  return zip.file('collection.anki2')!.async('uint8array');
}

describe('tableColumns', () => {
  it('reads the declared names in order, constraints excluded', () => {
    expect(
      tableColumns(
        `create table notes (
          id integer primary key,
          guid text not null,
          flds text not null,
          constraint notes_guid unique (guid)
        )`
      )
    ).toEqual({ names: ['id', 'guid', 'flds'], rowidAlias: 0, withoutRowid: false });
  });

  it('reads a quoted name and a primary key that is not the first column', () => {
    expect(
      tableColumns('create table "odd name" ([key] text, "mid" integer primary key, `x` blob)')
    ).toEqual({ names: ['key', 'mid', 'x'], rowidAlias: 1, withoutRowid: false });
  });

  it('notices a table that is not a rowid table, which this reader refuses', () => {
    expect(
      tableColumns('create table t (a text, b text, primary key (a, b)) without rowid')
    ).toEqual({ names: ['a', 'b'], rowidAlias: null, withoutRowid: true });
  });

  it('refuses a statement with no column list', () => {
    expect(() => tableColumns('create table t as select 1')).toThrow(SqliteReadError);
  });
});

describe('SqliteReader', () => {
  it('lists a table with the column names its statement declares', async () => {
    const reader = new SqliteReader(await collection());
    const notes = reader.table('notes');

    expect(notes.columns).toEqual([
      'id',
      'guid',
      'mid',
      'mod',
      'usn',
      'tags',
      'flds',
      'sfld',
      'csum',
      'flags',
      'data',
    ]);
    // The rowid alias keeps its position and reads as the null SQLite stores.
    expect(notes.rows[0]?.id).toBeNull();
    expect(notes.rows[0]?.guid).toBe('guid1');
    expect(notes.rows[0]?.mid).toBe(1_000_000_000_001);
  });

  it('walks every page of a table bigger than one', async () => {
    const zip = await JSZip.loadAsync(readFileSync(join(FIXTURES, 'thousand.apkg')));
    const reader = new SqliteReader(await zip.file('collection.anki2')!.async('uint8array'));

    const notes = reader.table('notes');
    expect(notes.rows).toHaveLength(1_000);
    expect(new Set(notes.rows.map((row) => row.guid)).size).toBe(1_000);
  });

  it('refuses bytes that are not a database, and a table it does not have', async () => {
    expect(() => new SqliteReader(new Uint8Array(120))).toThrow(SqliteReadError);

    const reader = new SqliteReader(await collection());
    expect(() => reader.table('notetypes')).toThrow(SqliteReadError);
  });
});
