import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import JSZip from 'jszip';
import { afterEach, describe, expect, it } from 'vitest';

import { readApkg } from '@/backend/services/flashcards/apkg';
import { apkgFileName, buildApkg } from '@/shared/flashcards/apkg-writer';
import { buildSqliteFile, varint } from '@/shared/flashcards/sqlite-file';
import { buildZip, crc32 } from '@/shared/flashcards/zip-archive';
import { CARD_TEXT_MAX, type Flashcard, type FlashcardDeck } from '@/shared/contracts/flashcards';

/**
 * The export's writer, measured the way the import's reader is: against a real
 * SQLite engine and against Anki's own schema, not against itself.
 *
 * `node:sqlite` opens the collection we wrote and runs `integrity_check` on it,
 * and the schema's `sqlite_master` is compared with the package the fixtures
 * carry — which was written by Anki's schema, not by this code. The round trips
 * then run the product's own reader over the writer's output.
 *
 * The engine is loaded through `require` rather than a static import: the suite
 * runs in the browser environment, which refuses a client-incompatible builtin,
 * and the checks here are the node ones a real engine makes.
 */
interface SqliteStatement {
  get(): Record<string, unknown>;
  all(): Array<Record<string, unknown>>;
}

interface SqliteDatabase {
  prepare(sql: string): SqliteStatement;
  close(): void;
}

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as {
  DatabaseSync: new (path: string) => SqliteDatabase;
};

const FIXTURES = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../backend/services/flashcards/__tests__/fixtures'
);

function fixture(name: string): Uint8Array {
  return new Uint8Array(readFileSync(join(FIXTURES, name)));
}

const temporary: string[] = [];

afterEach(() => {
  for (const directory of temporary.splice(0)) rmSync(directory, { recursive: true, force: true });
});

/** The package's collection, opened by the real SQLite engine. */
async function openPackage(bytes: Uint8Array): Promise<SqliteDatabase> {
  const zip = await JSZip.loadAsync(bytes);
  const collection = await zip.file('collection.anki2')?.async('uint8array');
  if (!collection) throw new Error('the package carries no collection.anki2');

  const directory = mkdtempSync(join(tmpdir(), 'apkg-export-'));
  temporary.push(directory);
  const path = join(directory, 'collection.anki2');
  writeFileSync(path, collection);

  return new DatabaseSync(path);
}

function deck(): FlashcardDeck {
  return {
    id: 'deck-1',
    clientId: 'client-deck-1',
    title: 'مراجعة',
    description: 'مجموعة للاختبار',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    deletedAt: null,
  };
}

let sequence = 0;

function card(overrides: Partial<Flashcard> = {}): Flashcard {
  sequence += 1;
  return {
    id: `card-${sequence}`,
    clientId: `client-card-${sequence}`,
    deckId: 'deck-1',
    kind: 'basic',
    front: `السؤال ${sequence}`,
    back: `الجواب ${sequence}`,
    state: 'new',
    dueAt: null,
    stability: null,
    difficulty: null,
    scheduledDays: 0,
    learningSteps: 0,
    reps: 0,
    lapses: 0,
    lastReviewedAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    deletedAt: null,
    ...overrides,
  };
}

const NOW = new Date('2026-12-10T09:00:00.000Z');

describe('buildApkg', () => {
  it('writes a collection the real SQLite engine opens and finds sound', async () => {
    const cards = [
      card({ front: 'What is the capital?', back: 'Damascus' }),
      card({
        kind: 'cloze',
        front: 'The {{c2::Nile}} is long.',
        back: 'A river',
        state: 'review',
        dueAt: '2026-12-25T00:00:00.000Z',
        scheduledDays: 15,
        reps: 4,
        lapses: 1,
      }),
    ];

    const bytes = buildApkg({ deck: deck(), cards, now: NOW });
    const db = await openPackage(bytes);

    try {
      expect({ ...db.prepare('pragma integrity_check').get() }).toEqual({ integrity_check: 'ok' });
      expect({ ...db.prepare('select ver from col').get() }).toEqual({ ver: 11 });
      expect({ ...db.prepare('select count(*) as count from notes').get() }).toEqual({ count: 2 });
      expect({ ...db.prepare('select count(*) as count from cards').get() }).toEqual({ count: 2 });
    } finally {
      db.close();
    }
  });

  it('writes the schema the import fixtures carry, table for table', async () => {
    const db = await openPackage(buildApkg({ deck: deck(), cards: [card()], now: NOW }));
    const reference = await openPackage(fixture('basic.apkg'));

    try {
      const sql = (database: SqliteDatabase) =>
        Object.fromEntries(
          database
            .prepare("select name, sql from sqlite_master where type = 'table' order by name")
            .all()
            .map((row) => [String(row.name), normalise(String(row.sql))])
        );

      const ours = sql(db);
      const theirs = sql(reference);

      for (const table of ['cards', 'col', 'graves', 'notes', 'revlog']) {
        expect(ours[table]?.toLowerCase(), `${table} differs from the fixture's schema`).toBe(
          theirs[table]?.toLowerCase()
        );
      }
    } finally {
      db.close();
      reference.close();
    }
  });

  it('carries the state, due date, interval and counts onto the card row', async () => {
    const cards = [
      card({ state: 'new' }),
      card({
        state: 'learning',
        dueAt: '2026-12-10T09:10:00.000Z',
        learningSteps: 1,
        reps: 1,
      }),
      card({
        state: 'review',
        dueAt: '2026-12-25T00:00:00.000Z',
        scheduledDays: 15,
        reps: 7,
        lapses: 2,
      }),
    ];
    const db = await openPackage(buildApkg({ deck: deck(), cards, now: NOW }));

    try {
      const rows = db
        .prepare('select type, queue, due, ivl, factor, reps, lapses, left from cards order by id')
        .all();

      expect(rows[0]).toMatchObject({ type: 0, queue: 0, due: 0, ivl: 0, reps: 0 });
      expect(rows[1]).toMatchObject({
        type: 1,
        queue: 1,
        due: Math.floor(Date.parse('2026-12-10T09:10:00.000Z') / 1000),
        left: 1,
      });
      expect(rows[2]).toMatchObject({
        type: 2,
        queue: 2,
        due: 14,
        ivl: 15,
        factor: 2500,
        reps: 7,
        lapses: 2,
      });
    } finally {
      db.close();
    }
  });

  it('gives a cloze card the ordinal of its own marker', async () => {
    const cards = [
      card({ kind: 'cloze', front: '{{c1::one}} and {{c2::two}}' }),
      card({ kind: 'cloze', front: '{{c3::three}}' }),
    ];
    const db = await openPackage(buildApkg({ deck: deck(), cards, now: NOW }));

    try {
      const cards = db.prepare('select ord from cards order by id').all();
      const notes = db.prepare('select mid from notes order by id').all();
      expect(cards.map((row) => row.ord)).toEqual([0, 2]);
      expect(notes.map((row) => row.mid)).toEqual([2, 2]);
    } finally {
      db.close();
    }
  });

  it('round-trips its own package through the import with identical text', async () => {
    const cards = [
      card({ front: 'أول سؤال', back: 'أول جواب' }),
      card({ front: 'first line\nsecond line', back: 'an answer' }),
      card({ front: 'a < b & c > d', back: '"quoted"' }),
      card({ kind: 'cloze', front: 'Capital of Syria is {{c1::Damascus}}.', back: 'note' }),
      card({ kind: 'cloze', front: '{{c2::Aleppo}} is north.', back: '' }),
    ];

    const imported = await readApkg(buildApkg({ deck: deck(), cards, now: NOW }), 'مراجعة.apkg');

    expect(imported.deckTitle).toBe('مراجعة');
    expect(imported.cards).toEqual(cards.map(({ kind, front, back }) => ({ kind, front, back })));
    expect(imported.skipped).toBe(0);
    expect(imported.droppedMedia).toBe(0);
  });

  it('keeps a card side at the ceiling intact through an overflow chain', async () => {
    const long = 'ط'.repeat(CARD_TEXT_MAX);
    const cards = [card({ front: long, back: long })];

    const imported = await readApkg(buildApkg({ deck: deck(), cards, now: NOW }), 'a.apkg');

    expect(imported.cards[0]?.front).toHaveLength(CARD_TEXT_MAX);
    expect(imported.cards[0]?.front).toBe(long);
    expect(imported.cards[0]?.back).toBe(long);
  });

  it('round-trips a package Anki wrote: fixture, import, export, import', async () => {
    const first = await readApkg(fixture('basic.apkg'), 'basics.apkg');
    const cards = first.cards.map((entry, index) =>
      card({ ...entry, id: `round-${index}`, clientId: `round-client-${index}` })
    );

    const second = await readApkg(
      buildApkg({ deck: { ...deck(), title: first.deckTitle }, cards, now: NOW }),
      'basics.apkg'
    );

    // The import trims a side's edges and the writer does the same, so the two
    // agree on the deck the product would hold; a second trip is exact.
    const expected = first.cards.map(({ kind, front, back }) => ({
      kind,
      front: front.trim(),
      back: back.trim(),
    }));

    // The reader walks a multi-page table page by page, so a package's rows
    // come back in its own order; the text is what the round trip promises.
    expect(sorted(second.cards)).toEqual(sorted(expected));
    expect(second.deckTitle).toBe(first.deckTitle);

    const third = await readApkg(
      buildApkg({ deck: { ...deck(), title: first.deckTitle }, cards, now: NOW }),
      'basics.apkg'
    );
    expect(sorted(third.cards)).toEqual(sorted(second.cards));
  });

  it('exports one thousand cards without dropping or truncating one', async () => {
    const first = await readApkg(fixture('thousand.apkg'), 'thousand.apkg');
    const cards = first.cards.map((entry, index) =>
      card({ ...entry, id: `bulk-${index}`, clientId: `bulk-client-${index}` })
    );

    const bytes = buildApkg({ deck: deck(), cards, now: NOW });
    const second = await readApkg(bytes, 'thousand.apkg');

    expect(second.cards).toHaveLength(1_000);
    expect(sorted(second.cards)).toEqual(
      sorted(
        first.cards.map(({ kind, front, back }) => ({
          kind,
          front: front.trim(),
          back: back.trim(),
        }))
      )
    );
  });
});

describe('buildZip', () => {
  it('is a zip a third-party reader opens', async () => {
    const bytes = buildZip(
      [{ name: 'collection.anki2', bytes: new TextEncoder().encode('payload') }],
      NOW
    );
    const zip = await JSZip.loadAsync(bytes);

    expect(await zip.file('collection.anki2')?.async('string')).toBe('payload');
  });

  it('computes the checksum the format defines', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf4_3926);
  });
});

describe('buildSqliteFile', () => {
  it('stores nulls, integers and blobs as they were handed in', async () => {
    const bytes = buildSqliteFile([
      {
        name: 'sample',
        sql: 'create table sample (id integer primary key, text text, number integer, blob blob)',
        rows: [
          [1, 'نص', 0, new Uint8Array([1, 2, 3])],
          [2, '', 1, new Uint8Array()],
          [3, 'x'.repeat(9_000), 2 ** 40, new Uint8Array(0)],
        ],
      },
    ]);

    const directory = mkdtempSync(join(tmpdir(), 'sqlite-file-'));
    temporary.push(directory);
    const path = join(directory, 'values.db');
    writeFileSync(path, bytes);
    const db = new DatabaseSync(path);

    try {
      expect({ ...db.prepare('pragma integrity_check').get() }).toEqual({ integrity_check: 'ok' });
      const rows = db.prepare('select id, text, number, blob from sample order by id').all();
      expect(rows[0]).toMatchObject({ text: 'نص', number: 0 });
      expect(rows[1]).toMatchObject({ text: '', number: 1 });
      expect(String(rows[2]?.text)).toHaveLength(9_000);
      expect(rows[2]?.number).toBe(2 ** 40);
    } finally {
      db.close();
    }
  });

  it('encodes the variable-length integers SQLite reads', () => {
    expect(varint(0)).toEqual(Uint8Array.of(0x00));
    expect(varint(127)).toEqual(Uint8Array.of(0x7f));
    expect(varint(128)).toEqual(Uint8Array.of(0x81, 0x00));
    expect(varint(1_000_000)).toEqual(Uint8Array.of(0xbd, 0x84, 0x40));
  });
});

describe('apkgFileName', () => {
  it('names the file after the deck and keeps it a file name', () => {
    expect(apkgFileName('مراجعة الأحاديث')).toBe('مراجعة الأحاديث.apkg');
    expect(apkgFileName('a/b:c*d?')).toBe('a b c d.apkg');
    expect(apkgFileName('   ')).toBe('deck.apkg');
  });
});

/** A deck's cards, in an order the two reads agree on. */
function sorted<T extends { kind: string; front: string; back: string }>(cards: T[]): T[] {
  return [...cards].sort((a, b) =>
    `${a.kind}\u0000${a.front}\u0000${a.back}`.localeCompare(
      `${b.kind}\u0000${b.front}\u0000${b.back}`
    )
  );
}

/** The fixture comparison ignores the whitespace the two writers lay the DDL out with. */
function normalise(sql: string): string {
  return sql.replace(/\s+/g, ' ').trim();
}
