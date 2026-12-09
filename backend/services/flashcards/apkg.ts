import { zstdDecompressSync } from 'node:zlib';

import JSZip from 'jszip';

import { APKG_MAX_BYTES, CARD_TEXT_MAX, type FlashcardKind } from '@/shared/contracts/flashcards';
import {
  SqliteReadError,
  SqliteReader,
  type SqliteValue,
} from '@/backend/services/flashcards/sqlite-reader';

/**
 * The reader for an Anki `.apkg`, written against the package as it is
 * (ADR-0259): a zip around a SQLite collection, a `media` map and the media
 * files beside them. No Anki source, asset or mark is used, and nothing here
 * depends on Anki being installed or on a database engine: the collection is
 * opened by `sqlite-reader.ts`, and the two members a modern package can carry
 * are both read — `collection.anki2` (plain SQLite) and the zstd frame in
 * `collection.anki21`/`collection.anki21b`.
 *
 * The product's cards are text-only in v1 (ADR-0259, decision 5), so images and
 * audio are dropped here rather than refused: a note keeps its words, the
 * media it pointed at is counted, and an import never fails because of a file
 * the product cannot draw yet.
 */

/** The upload ceiling reads from the contract, where the picker can see it too. */
export { APKG_MAX_BYTES };
/**
 * The collection may inflate to this much. A ten-thousand-note collection is a
 * few megabytes; the ceiling is what keeps a package from spending the free
 * instance's memory on a zip bomb.
 */
export const APKG_COLLECTION_MAX_BYTES = 64 * 1024 * 1024;
/** Entries one package may carry. Media files are entries too. */
export const APKG_ENTRIES_MAX = 2_000;
/** Notes one collection may hold. Everything past this is not a deck, it is a library. */
export const APKG_NOTES_MAX = 20_000;

/** Why a package could not be read. The controller owns the sentence. */
export type ApkgRejection =
  'not-a-package' | 'too-large' | 'no-collection' | 'unsupported-collection' | 'empty';

export class ApkgReadError extends Error {
  constructor(readonly reason: ApkgRejection) {
    super(`an .apkg could not be read: ${reason}`);
    this.name = 'ApkgReadError';
  }
}

/** One card the package maps to. */
export interface ApkgCard {
  kind: FlashcardKind;
  front: string;
  back: string;
}

/** What the package held, and what the mapping did with it. */
export interface ApkgImport {
  /** The file's own name without its extension: the new deck's title. */
  deckTitle: string;
  cards: ApkgCard[];
  /** Notes read from the collection. */
  notes: number;
  /** Notes that produced no card (empty, or a note type this reader cannot map). */
  skipped: number;
  /** Notes whose note type had more than two fields, of which two were kept. */
  extraFields: number;
  /** Images and audio references stripped from the text. */
  droppedMedia: number;
  /** Media files the package carried. */
  packageMedia: number;
}

/** The collection's member names, newest first: the first one that reads wins. */
const COLLECTION_MEMBERS = ['collection.anki21', 'collection.anki21b', 'collection.anki2'];

/** Members of the package that are not media. */
const NON_MEDIA_ENTRIES = new Set([...COLLECTION_MEMBERS, 'media', 'meta']);

/** The SQLite file header, and the frame an `.anki21` member starts with. */
const SQLITE_MAGIC = 'SQLite format 3\u0000';
const ZSTD_MAGIC = [0x28, 0xb5, 0x2f, 0xfd];

/** Fields inside a note are separated by 0x1F (§ Anki's `notes.flds`). */
const FIELD_SEPARATOR = '\u001f';

/** One marker of a cloze note: `{{c1::answer}}`, and any hints after it. */
const CLOZE = /\{\{c(\d+)::([\s\S]*?)(?:::[\s\S]*?)?\}\}/g;

/** A media reference, as Anki writes them into a field. */
const MEDIA_REFERENCE =
  /\[sound:[^\]]*\]|<img\b[^>]*>|<audio\b[^>]*>|<video\b[^>]*>|\[anki:play:[^\]]*\]/gi;
const BLOCK_BREAK = /<br\s*\/?>|<\/?(?:div|p|li|tr|h[1-6])\b[^>]*>/gi;

/** The named entities an Anki field carries; the numeric ones are handled below. */
const ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

/** One note type's definition, as far as this reader needs it. */
interface NoteType {
  cloze: boolean;
  fields: number;
}

/**
 * Reads one package: the collection, its notes and its note types, mapped to
 * the product's cards.
 *
 * Throws `ApkgReadError` for a file that is not a package this reader can open,
 * and one refusal per reason so the caller can say which.
 */
export async function readApkg(bytes: Uint8Array, fileName: string): Promise<ApkgImport> {
  if (bytes.byteLength === 0) throw new ApkgReadError('empty');
  if (bytes.byteLength > APKG_MAX_BYTES) throw new ApkgReadError('too-large');

  const zip = await JSZip.loadAsync(bytes).catch(() => {
    throw new ApkgReadError('not-a-package');
  });

  const entries = Object.values(zip.files);
  if (entries.length > APKG_ENTRIES_MAX) throw new ApkgReadError('too-large');

  const collection = await readCollection(zip);
  const reader = openCollection(collection);

  const notes = table(reader, 'notes');
  if (notes.length > APKG_NOTES_MAX) throw new ApkgReadError('too-large');

  const models = readNoteTypes(reader);

  const counters = { droppedMedia: 0 };
  const cards: ApkgCard[] = [];
  let skipped = 0;
  let extraFields = 0;

  for (const note of notes) {
    const noteType = models.get(String(note.mid ?? ''));
    const fields = String(note.flds ?? '').split(FIELD_SEPARATOR);

    if (!noteType || fields.length === 0) {
      skipped += 1;
      continue;
    }
    if (noteType.fields > 2) extraFields += 1;

    const mapped = noteType.cloze
      ? clozeCards(fields[0] ?? '', fields[1] ?? '', counters)
      : basicCard(fields[0] ?? '', fields[1] ?? '', counters);

    if (mapped.length === 0) {
      skipped += 1;
      continue;
    }
    cards.push(...mapped);
  }

  return {
    deckTitle: deckTitle(fileName),
    cards,
    notes: notes.length,
    skipped,
    extraFields,
    droppedMedia: counters.droppedMedia,
    packageMedia: entries.filter((entry) => !entry.dir && !NON_MEDIA_ENTRIES.has(entry.name))
      .length,
  };
}

/** The package's collection bytes, decompressed when the member is a zstd frame. */
async function readCollection(zip: JSZip): Promise<Uint8Array> {
  const present = COLLECTION_MEMBERS.filter((name) => zip.file(name) !== null);
  if (present.length === 0) throw new ApkgReadError('no-collection');

  for (const name of present) {
    const member = await zip.file(name)!.async('uint8array');
    const collection = asSqlite(member);
    if (collection) return collection;
  }

  throw new ApkgReadError('unsupported-collection');
}

/**
 * The SQLite file inside one member, or null when the member is neither a
 * database nor a zstd frame this reader can inflate.
 *
 * A modern Anki package writes the collection as a zstd frame, and the frames
 * it has shipped have carried a short header before one. The frame marker is
 * therefore searched for near the start rather than required at byte zero.
 */
function asSqlite(member: Uint8Array): Uint8Array | null {
  if (startsWithSqlite(member)) return member;

  const origin = zstdOrigin(member);
  if (origin < 0) return null;

  let inflated: Uint8Array;
  try {
    inflated = zstdDecompressSync(member.subarray(origin), {
      maxOutputLength: APKG_COLLECTION_MAX_BYTES,
    });
  } catch {
    return null;
  }

  return startsWithSqlite(inflated) ? inflated : null;
}

function zstdOrigin(bytes: Uint8Array): number {
  const limit = Math.min(bytes.byteLength, 32);
  for (let index = 0; index + ZSTD_MAGIC.length <= limit; index += 1) {
    if (ZSTD_MAGIC.every((byte, offset) => bytes[index + offset] === byte)) return index;
  }
  return -1;
}

function startsWithSqlite(bytes: Uint8Array): boolean {
  if (bytes.byteLength < SQLITE_MAGIC.length) return false;
  for (let index = 0; index < SQLITE_MAGIC.length; index += 1) {
    if (bytes[index] !== SQLITE_MAGIC.charCodeAt(index)) return false;
  }
  return true;
}

function openCollection(bytes: Uint8Array): SqliteReader {
  try {
    return new SqliteReader(bytes);
  } catch (error) {
    if (error instanceof SqliteReadError) throw new ApkgReadError('unsupported-collection');
    throw error;
  }
}

/** One table's rows, or the refusal that names what the package is missing. */
function table(reader: SqliteReader, name: string): Array<Record<string, SqliteValue>> {
  try {
    return reader.table(name).rows;
  } catch (error) {
    if (error instanceof SqliteReadError) throw new ApkgReadError('unsupported-collection');
    throw error;
  }
}

/**
 * The note types, from `col.models`.
 *
 * `type` 0 is a standard note and 1 is a cloze note; a type this reader does
 * not know is left out of the map, so its notes are counted as skipped rather
 * than guessed at. A collection without that table, or with a definition set
 * that cannot be read, is refused: nothing in it can be mapped honestly.
 */
function readNoteTypes(reader: SqliteReader): Map<string, NoteType> {
  const models = new Map<string, NoteType>();

  let row: Record<string, SqliteValue> | undefined;
  try {
    row = reader.table('col').rows[0];
  } catch (error) {
    if (error instanceof SqliteReadError) throw new ApkgReadError('unsupported-collection');
    throw error;
  }

  const raw = row ? row.models : null;
  if (typeof raw !== 'string' || raw.trim() === '')
    throw new ApkgReadError('unsupported-collection');

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ApkgReadError('unsupported-collection');
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new ApkgReadError('unsupported-collection');
  }

  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof value !== 'object' || value === null) continue;
    const definition = value as { type?: unknown; flds?: unknown };
    const type = typeof definition.type === 'number' ? definition.type : 0;
    if (type !== 0 && type !== 1) continue;
    const fields = Array.isArray(definition.flds) ? definition.flds.length : 0;
    models.set(key, { cloze: type === 1, fields });
  }

  return models;
}

/** A basic note: the first field is the front, the second is the back. */
function basicCard(front: string, back: string, counters: Counter): ApkgCard[] {
  const frontText = plainText(front, counters);
  if (frontText === '') return [];
  return [{ kind: 'basic', front: frontText, back: plainText(back, counters) }];
}

/**
 * A cloze note: one card per `{{cN::…}}`, with Anki's own reading of the note —
 * the card's own marker stays a marker, and every other cloze prints as its
 * answer. Without that, two clozes in one note would be two identical cards
 * whose prompt hides both answers.
 */
function clozeCards(front: string, back: string, counters: Counter): ApkgCard[] {
  const text = plainText(front, counters);
  const markers = new Set<number>();
  for (const match of text.matchAll(CLOZE)) markers.add(Number(match[1]));
  if (markers.size === 0) return [];

  const explanation = plainText(back, counters);
  return [...markers]
    .sort((a, b) => a - b)
    .map((marker) => ({
      kind: 'cloze' as const,
      front: text.replace(CLOZE, (whole, index: string, answer: string) =>
        Number(index) === marker ? whole : answer
      ),
      back: explanation,
    }));
}

interface Counter {
  droppedMedia: number;
}

/**
 * A field as the product stores it: text.
 *
 * Anki's fields are HTML, and the product's cards are not, so breaks become
 * newlines, the remaining tags go, and the entities a field actually carries
 * are decoded. Media references are counted as they are dropped — that count is
 * the report's one line about what the import could not keep.
 */
function plainText(raw: string, counters: Counter): string {
  if (raw === '') return '';

  const withoutMedia = raw.replace(MEDIA_REFERENCE, () => {
    counters.droppedMedia += 1;
    return '';
  });

  const text = decodeEntities(stripTags(withoutMedia.replace(BLOCK_BREAK, '\n')))
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return text.slice(0, CARD_TEXT_MAX);
}

/**
 * Every `<…>` tag, dropped in one pass.
 *
 * A single scan rather than a replacement to a fixed point: the text this
 * returns is plain text the product stores, and a pass that removes one tag can
 * leave a second one behind (`<scr<script>ipt>`), which is exactly the shape a
 * rule against incomplete sanitisation names (CodeQL `js/incomplete-multi-character-sanitization`).
 * A `<` with no closing `>` after it is kept as the character it is.
 */
function stripTags(text: string): string {
  let out = '';
  let index = 0;

  while (index < text.length) {
    const open = text.indexOf('<', index);
    if (open < 0) return out + text.slice(index);

    const close = text.indexOf('>', open + 1);
    if (close < 0) return out + text.slice(index);

    out += text.slice(index, open);
    index = close + 1;
  }

  return out;
}

function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, entity: string) => {
    if (entity[0] === '#') {
      const hex = entity[1] === 'x' || entity[1] === 'X';
      const point = Number.parseInt(hex ? entity.slice(2) : entity.slice(1), hex ? 16 : 10);
      return Number.isFinite(point) && point > 0 && point <= 0x10ffff
        ? String.fromCodePoint(point)
        : whole;
    }
    return ENTITIES[entity.toLowerCase()] ?? whole;
  });
}

/** The file's name without its extension, which is the new deck's title. */
export function deckTitle(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? fileName;
  return base.replace(/\.apkg$/i, '').trim();
}
