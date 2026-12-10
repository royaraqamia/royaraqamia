import type { Flashcard, FlashcardDeck } from '@/shared/contracts/flashcards';

import { buildSqliteFile, type SqlValue } from '@/shared/flashcards/sqlite-file';
import { buildZip } from '@/shared/flashcards/zip-archive';

/**
 * A deck as an `.apkg` the other client can open (ADR-0259, phase 5).
 *
 * The package is the legacy shape every Anki and AnkiDroid opens: a zip around
 * a `collection.anki2` in schema 11, which the receiving app upgrades on import.
 * That is the shape the import's fixtures are written in, and the one the
 * migration promise is about — a member's decks leave the product in a file
 * another client can open.
 *
 * The writing path uses nothing of Anki's: the schema is the format's, the note
 * types and templates below are written from scratch, and no code, asset or
 * mark of theirs is copied. Media is out of v1 (the product holds text), so the
 * package carries an empty media map and says nothing it cannot keep.
 *
 * Scheduling travels where schema 11 has a column for it: state, due date,
 * interval, reps and lapses land on the card row, so an import back keeps the
 * deck's progress. FSRS' stability and difficulty have no schema-11 column —
 * Anki reads those from its own payload — and guessing a mapping would write a
 * number the scheduler never produced, so they stay behind.
 */

/** The one deck a package carries. Anki reassigns it on import. */
const DECK_ID = 1;
/** The characters a file name cannot carry on the platforms a member saves on. */
const INVALID_FILE_CHARACTERS = new Set('\\/:*?"<>|');

/** The two note types a package may reference. */
const BASIC_NOTETYPE_ID = 1;
const CLOZE_NOTETYPE_ID = 2;

/** The fields inside a note are separated by 0x1F (§ `notes.flds`). */
const FIELD_SEPARATOR = '\u001f';
/** A cloze marker: `{{c1::answer}}`, and any hint after a second `::`. */
const CLOZE_MARKER = /\{\{c(\d+)::/;
const DAY_MS = 86_400_000;

/** Anki's schema 11, table for table (`rslib/src/storage/schema11.sql`). */
const SCHEMA: Record<string, string> = {
  col: `create table col (
      id integer primary key,
      crt integer not null,
      mod integer not null,
      scm integer not null,
      ver integer not null,
      dty integer not null,
      usn integer not null,
      ls integer not null,
      conf text not null,
      models text not null,
      decks text not null,
      dconf text not null,
      tags text not null)`,
  notes: `create table notes (
      id integer primary key,
      guid text not null,
      mid integer not null,
      mod integer not null,
      usn integer not null,
      tags text not null,
      flds text not null,
      sfld integer not null,
      csum integer not null,
      flags integer not null,
      data text not null)`,
  cards: `create table cards (
      id integer primary key,
      nid integer not null,
      did integer not null,
      ord integer not null,
      mod integer not null,
      usn integer not null,
      type integer not null,
      queue integer not null,
      due integer not null,
      ivl integer not null,
      factor integer not null,
      reps integer not null,
      lapses integer not null,
      left integer not null,
      odue integer not null,
      odid integer not null,
      flags integer not null,
      data text not null)`,
  revlog: `create table revlog (
      id integer primary key,
      cid integer not null,
      usn integer not null,
      ease integer not null,
      ivl integer not null,
      lastIvl integer not null,
      factor integer not null,
      time integer not null,
      type integer not null)`,
  graves: 'create table graves (usn integer not null, oid integer not null, type integer not null)',
};

/** The template each note type renders with, written here, not copied. */
const BASIC_TEMPLATE = '{{Front}}';
const BASIC_ANSWER = '{{FrontSide}}\n\n<hr id=answer>\n\n{{Back}}';
const CLOZE_TEMPLATE = '{{cloze:Text}}';
const CLOZE_ANSWER = '{{cloze:Text}}<br>\n{{Extra}}';
const CARD_CSS = `.card {
  font-family: arial;
  font-size: 20px;
  text-align: center;
  color: black;
  background-color: white;
}`;

export interface ApkgExportInput {
  deck: FlashcardDeck;
  /** The deck's cards, live, in the order the deck view holds them. */
  cards: Flashcard[];
  /** The instant the package is stamped with; tests pass a fixed one. */
  now?: Date;
}

/** The file, ready to be saved on the device. */
export function buildApkg({ deck, cards, now = new Date() }: ApkgExportInput): Uint8Array {
  const at = Math.floor(now.getTime() / 1000);
  const models = noteTypes(at);
  const notes: SqlValue[][] = [];
  const cardRows: SqlValue[][] = [];

  cards.forEach((card, index) => {
    const id = index + 1;
    const cloze = card.kind === 'cloze';
    const front = fieldText(card.front);
    const back = fieldText(card.back);

    notes.push([
      id,
      card.id,
      cloze ? CLOZE_NOTETYPE_ID : BASIC_NOTETYPE_ID,
      at,
      0,
      '',
      `${front}${FIELD_SEPARATOR}${back}`,
      front,
      0,
      0,
      '',
    ]);

    const schedule = scheduling(card, index, at);
    cardRows.push([
      id,
      id,
      DECK_ID,
      cloze ? clozeOrdinal(card.front) : 0,
      at,
      0,
      schedule.type,
      schedule.queue,
      schedule.due,
      schedule.ivl,
      schedule.factor,
      schedule.reps,
      schedule.lapses,
      schedule.left,
      0,
      0,
      0,
      '',
    ]);
  });

  const collection = buildSqliteFile([
    {
      name: 'col',
      sql: SCHEMA.col!,
      rows: [
        [
          1,
          at,
          at,
          now.getTime(),
          11,
          0,
          0,
          0,
          '{}',
          JSON.stringify(models),
          JSON.stringify(deckRow(deck, at)),
          '{}',
          '{}',
        ],
      ],
    },
    { name: 'notes', sql: SCHEMA.notes!, rows: notes },
    { name: 'cards', sql: SCHEMA.cards!, rows: cardRows },
    { name: 'revlog', sql: SCHEMA.revlog!, rows: [] },
    { name: 'graves', sql: SCHEMA.graves!, rows: [] },
  ]);

  return buildZip(
    [
      { name: 'collection.anki2', bytes: collection },
      // Legacy packages carry the media map as a hash of file names; v1 has none.
      { name: 'media', bytes: new TextEncoder().encode('{}') },
    ],
    now
  );
}

/** The file name a member sees: the deck's title, made safe for a filesystem. */
export function apkgFileName(title: string): string {
  const cleaned = Array.from(title, (character) =>
    character.codePointAt(0)! < 0x20 || INVALID_FILE_CHARACTERS.has(character) ? ' ' : character
  ).join('');
  // Count characters, not UTF-16 units: half an emoji is not a name.
  const safe = Array.from(cleaned.replace(/\s+/g, ' ').trim()).slice(0, 80).join('');

  return `${safe === '' ? 'deck' : safe}.apkg`;
}

/**
 * A field as Anki stores it: HTML.
 *
 * The product keeps plain text, so the two characters Anki would read as markup
 * are escaped and a line break becomes `<br>`. The import decodes both, which is
 * what makes a deck's text come back as it left. The edges are trimmed first:
 * Anki's HTML collapses a leading or trailing space and the import trims one,
 * so exporting it would promise a round trip that cannot hold; a cloze marker
 * is braces, not a tag, and survives the escape untouched.
 */
function fieldText(text: string): string {
  return text
    .trim()
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\r\n?/g, '\n')
    .replace(/\n/g, '<br>')
    .split(FIELD_SEPARATOR)
    .join(' ');
}

/** The card's own cloze index: Anki shows marker `n` on card `ord` n - 1. */
function clozeOrdinal(front: string): number {
  const marker = CLOZE_MARKER.exec(front);
  return marker ? Math.max(0, Number(marker[1]) - 1) : 0;
}

interface AnkiSchedule {
  type: number;
  queue: number;
  due: number;
  ivl: number;
  factor: number;
  reps: number;
  lapses: number;
  left: number;
}

/**
 * The card's current state in schema 11's five scheduling columns.
 *
 * New cards are ordered by position; a learning card is due at a second; a
 * review card is due at a day since the collection was created. The ease is
 * Anki's default rather than a number derived from FSRS' difficulty: the two
 * scales were not measured against each other, and a made-up ease would outlive
 * the deck it was written for.
 */
function scheduling(card: Flashcard, position: number, createdAt: number): AnkiSchedule {
  const due = card.dueAt ? Date.parse(card.dueAt) : Number.NaN;
  const dueSeconds = Number.isFinite(due) ? Math.floor(due / 1000) : createdAt;
  const dueDay = Number.isFinite(due) ? Math.floor((due - createdAt * 1000) / DAY_MS) : 0;

  switch (card.state) {
    case 'learning':
    case 'relearning':
      return {
        type: card.state === 'learning' ? 1 : 3,
        queue: 1,
        due: dueSeconds,
        ivl: 0,
        factor: 2500,
        reps: card.reps,
        lapses: card.lapses,
        left: Math.max(0, card.learningSteps),
      };
    case 'review':
      return {
        type: 2,
        queue: 2,
        due: dueDay,
        ivl: Math.max(1, card.scheduledDays),
        factor: 2500,
        reps: card.reps,
        lapses: card.lapses,
        left: 0,
      };
    default:
      return {
        type: 0,
        queue: 0,
        due: position,
        ivl: 0,
        factor: 0,
        reps: 0,
        lapses: 0,
        left: 0,
      };
  }
}

/** The two note types, in the shape schema 11 stores in `col.models`. */
function noteTypes(modified: number): Record<string, unknown> {
  const field = (name: string, ord: number) => ({
    name,
    ord,
    sticky: false,
    rtl: false,
    font: 'Arial',
    size: 20,
  });

  return {
    [BASIC_NOTETYPE_ID]: {
      id: BASIC_NOTETYPE_ID,
      name: 'Basic',
      type: 0,
      mod: modified,
      usn: 0,
      sortf: 0,
      did: null,
      tmpls: [{ name: 'Card 1', ord: 0, qfmt: BASIC_TEMPLATE, afmt: BASIC_ANSWER }],
      flds: [field('Front', 0), field('Back', 1)],
      css: CARD_CSS,
    },
    [CLOZE_NOTETYPE_ID]: {
      id: CLOZE_NOTETYPE_ID,
      name: 'Cloze',
      type: 1,
      mod: modified,
      usn: 0,
      sortf: 0,
      did: null,
      tmpls: [{ name: 'Cloze', ord: 0, qfmt: CLOZE_TEMPLATE, afmt: CLOZE_ANSWER }],
      flds: [field('Text', 0), field('Extra', 1)],
      css: CARD_CSS,
    },
  };
}

/** The deck, in the shape schema 11 stores in `col.decks`. */
function deckRow(deck: FlashcardDeck, modified: number): Record<string, unknown> {
  return {
    [DECK_ID]: {
      id: DECK_ID,
      mod: modified,
      name: deck.title === '' ? 'deck' : deck.title,
      usn: 0,
      lrnToday: [0, 0],
      revToday: [0, 0],
      newToday: [0, 0],
      timeToday: [0, 0],
      collapsed: false,
      browserCollapsed: false,
      desc: deck.description,
      dyn: 0,
      conf: 1,
    },
  };
}
