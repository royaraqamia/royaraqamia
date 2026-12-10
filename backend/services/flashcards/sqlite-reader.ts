/**
 * A read-only reader for the SQLite file an `.apkg` carries (ADR-0259).
 *
 * It exists because the import needs two tables out of a collection someone
 * else's application wrote: `notes` and `col`. Anki's package format is a zip
 * around a SQLite database, and reading it must not drag a database engine — a
 * native module, or a wasm build traced through the server bundle — into the
 * product for two `select`s. This file is the part of the format those two
 * reads need and nothing else: the header, table b-trees, the record encoding
 * and the overflow chain. Index b-trees, write paths and journals are not read,
 * so a database is opened as bytes and never modified.
 *
 * The format is documented at <https://www.sqlite.org/fileformat2.html>; the
 * section numbers in the comments below are its own.
 */

const MAGIC = 'SQLite format 3\u0000';

/** A table leaf's local payload keeps `usableSize - X` bytes, X = 35 (§1.6). */
const TABLE_LEAF_RESERVED = 35;

/** Page 1 begins with the 100-byte file header (§1.3). */
const PAGE_ONE_HEADER = 100;

const TEXT = new TextDecoder('utf-8');

export type SqliteValue = string | number | Uint8Array | null;

export interface SqliteTable {
  columns: string[];
  rows: Array<Record<string, SqliteValue>>;
}

/** The file is not a database this reader understands, or it is malformed. */
export class SqliteReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SqliteReadError';
  }
}

/** The `sqlite_master` schema (§2.6): every table's name, root page and DDL. */
const MASTER_COLUMNS = ['type', 'name', 'tbl_name', 'rootpage', 'sql'] as const;

/** Bytes a serial type occupies in the record body (§2.1). */
function serialSize(serial: number): number {
  switch (serial) {
    case 0:
    case 8:
    case 9:
    case 10:
    case 11:
      return 0;
    case 1:
      return 1;
    case 2:
      return 2;
    case 3:
      return 3;
    case 4:
      return 4;
    case 5:
      return 6;
    case 6:
    case 7:
      return 8;
    default:
      return serial % 2 === 0 ? (serial - 12) / 2 : (serial - 13) / 2;
  }
}

/** A varint of one to nine bytes, big-endian, seven bits at a time (§2.1). */
function readVarint(bytes: Uint8Array, offset: number): { value: number; next: number } {
  let value = 0;
  for (let index = 0; index < 8; index += 1) {
    const byte = bytes[offset + index];
    if (byte === undefined) throw new SqliteReadError('a varint ran past the end of the file');
    value = value * 128 + (byte & 0x7f);
    if ((byte & 0x80) === 0) return { value, next: offset + index + 1 };
  }
  const ninth = bytes[offset + 8];
  if (ninth === undefined) throw new SqliteReadError('a varint ran past the end of the file');
  return { value: value * 256 + ninth, next: offset + 9 };
}

/**
 * A signed big-endian integer of one to eight bytes (§2.1, serial types 1-6).
 * An `int64` past `Number.MAX_SAFE_INTEGER` comes back as its decimal string,
 * because rounding a note id would be a silent change of identity.
 */
function readInteger(bytes: Uint8Array, offset: number, length: number): number | string {
  let value = BigInt(0);
  for (let index = 0; index < length; index += 1) {
    const byte = bytes[offset + index];
    if (byte === undefined) throw new SqliteReadError('an integer ran past the end of a record');
    value = (value << BigInt(8)) | BigInt(byte);
  }
  const bits = length * 8;
  const sign = BigInt(1) << BigInt(bits - 1);
  if ((value & sign) !== BigInt(0)) value -= BigInt(1) << BigInt(bits);
  const asNumber = Number(value);
  return Number.isSafeInteger(asNumber) ? asNumber : value.toString();
}

/** One identifier at the start of a column definition, quoted or bare. */
function readIdentifier(text: string): { name: string; rest: string } | null {
  const first = text[0];
  if (first === '"' || first === '`' || first === '[') {
    const closer = first === '[' ? ']' : first;
    let index = 1;
    let name = '';
    while (index < text.length) {
      const char = text[index];
      if (char === closer) {
        if (text[index + 1] === closer && closer !== ']') {
          name += closer;
          index += 2;
          continue;
        }
        return { name, rest: text.slice(index + 1) };
      }
      name += char;
      index += 1;
    }
    return null;
  }
  const match = /^[A-Za-z_][A-Za-z0-9_$]*/.exec(text);
  if (!match) return null;
  return { name: match[0], rest: text.slice(match[0].length) };
}

/** Splits a `create table` body on its top-level commas, ignoring parentheses. */
function splitColumns(body: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  let quote: string | null = null;
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === '`' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '[') {
      quote = ']';
      continue;
    }
    if (char === '(') depth += 1;
    else if (char === ')') depth -= 1;
    else if (char === ',' && depth === 0) {
      parts.push(body.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(body.slice(start));
  return parts;
}

/**
 * The stored column names of one table, from its `create table` statement.
 *
 * `integer primary key` is the rowid's alias (§2.3.1). SQLite keeps the column's
 * position in the record and writes a null there, so the name stays in the list;
 * the alias index is returned anyway, because a file written by a version that
 * omits the placeholder entirely would otherwise shift every value by one. A
 * table declared `without rowid` stores every column, but in an index b-tree
 * this reader does not walk, so it is refused rather than mis-parsed.
 */
export function tableColumns(sql: string): {
  names: string[];
  rowidAlias: number | null;
  withoutRowid: boolean;
} {
  const open = sql.indexOf('(');
  const close = sql.lastIndexOf(')');
  if (open < 0 || close <= open) throw new SqliteReadError('a table has no column list');

  const names: string[] = [];
  let rowidAlias: number | null = null;

  for (const part of splitColumns(sql.slice(open + 1, close))) {
    const definition = part.trim();
    if (definition === '') continue;
    // A table constraint is not a column.
    if (/^(?:constraint|primary|unique|check|foreign)\b/i.test(definition)) continue;
    const identifier = readIdentifier(definition);
    if (!identifier) continue;
    if (
      /\binteger\s+primary\s+key\b/i.test(identifier.rest) &&
      !/\bdesc\b/i.test(identifier.rest)
    ) {
      rowidAlias = names.length;
    }
    names.push(identifier.name);
  }

  return {
    names,
    rowidAlias,
    withoutRowid: /\bwithout\s+rowid\b/i.test(sql),
  };
}

/**
 * A collection's bytes, read one table at a time.
 *
 * The whole file is held in memory: the largest thing it can be is a package
 * the upload ceiling already bounded.
 */
export class SqliteReader {
  private readonly bytes: Uint8Array;
  private readonly pageSize: number;
  private readonly usableSize: number;

  constructor(bytes: Uint8Array) {
    if (bytes.byteLength < PAGE_ONE_HEADER) throw new SqliteReadError('not a SQLite database');

    for (let index = 0; index < MAGIC.length; index += 1) {
      if (bytes[index] !== MAGIC.charCodeAt(index)) {
        throw new SqliteReadError('not a SQLite database');
      }
    }

    const declaredPageSize = (bytes[16]! << 8) | bytes[17]!;
    this.pageSize = declaredPageSize === 1 ? 65_536 : declaredPageSize;
    if (
      this.pageSize < 512 ||
      this.pageSize > 65_536 ||
      (this.pageSize & (this.pageSize - 1)) !== 0
    ) {
      throw new SqliteReadError('a page size that is not a power of two');
    }

    const reserved = bytes[20]!;
    this.usableSize = this.pageSize - reserved;

    const encoding = (bytes[56]! << 24) | (bytes[57]! << 16) | (bytes[58]! << 8) | bytes[59]!;
    if (encoding !== 1) throw new SqliteReadError('a database that is not UTF-8 encoded');

    this.bytes = bytes;
  }

  /** One table's rows, keyed by its declared column names. */
  table(name: string): SqliteTable {
    const entry = this.master().find((row) => row.type === 'table' && row.name === name);
    if (!entry) throw new SqliteReadError(`no table named ${name}`);

    const columns = tableColumns(String(entry.sql ?? ''));
    if (columns.withoutRowid) throw new SqliteReadError(`table ${name} is without rowid`);

    const rootPage = Number(entry.rootpage);
    if (!Number.isInteger(rootPage) || rootPage < 1) {
      throw new SqliteReadError(`table ${name} has no root page`);
    }

    return {
      columns: columns.names,
      rows: this.walk(rootPage, columns.names, columns.rowidAlias),
    };
  }

  /** `sqlite_master`, rooted at page 1. */
  private master(): Array<Record<string, SqliteValue>> {
    return this.walk(1, [...MASTER_COLUMNS], null);
  }

  /**
   * Every row of the table b-tree rooted at `rootPage`, depth first.
   *
   * `rowidAlias` is the column `integer primary key` names: a file written by a
   * version that omits that column's placeholder still yields it, because the
   * rowid is in the cell.
   */
  private walk(
    rootPage: number,
    columns: readonly string[],
    rowidAlias: number | null
  ): Array<Record<string, SqliteValue>> {
    const rows: Array<Record<string, SqliteValue>> = [];
    const seen = new Set<number>();
    const pending = [rootPage];

    while (pending.length > 0) {
      const page = pending.pop()!;
      if (seen.has(page)) throw new SqliteReadError('a page is referenced twice');
      seen.add(page);

      const header = this.pageHeader(page);
      if (header.type === 0x05) {
        // An interior table page's cells are a left-child page and a key.
        for (const offset of header.cellOffsets) {
          pending.push(this.uint32(offset));
        }
        if (header.rightChild !== null) pending.push(header.rightChild);
        continue;
      }
      if (header.type !== 0x0d) {
        throw new SqliteReadError('a table b-tree reached a page that is not a table page');
      }
      for (const offset of header.cellOffsets) {
        const cell = this.cell(offset);
        rows.push(this.record(cell.payload, columns, rowidAlias, cell.rowid));
      }
    }

    return rows;
  }

  private pageHeader(page: number): {
    type: number;
    cellOffsets: number[];
    rightChild: number | null;
  } {
    const base = (page - 1) * this.pageSize;
    if (base + this.pageSize > this.bytes.byteLength) {
      throw new SqliteReadError('a page lies past the end of the file');
    }

    const offset = page === 1 ? base + PAGE_ONE_HEADER : base;
    const type = this.bytes[offset]!;
    const interactive = type === 0x02 || type === 0x05;
    const headerSize = interactive ? 12 : 8;
    const cellCount = this.uint16(offset + 3);

    const cellOffsets: number[] = [];
    for (let index = 0; index < cellCount; index += 1) {
      cellOffsets.push(base + this.uint16(offset + headerSize + index * 2));
    }

    return {
      type,
      cellOffsets,
      rightChild: interactive ? this.uint32(offset + 8) : null,
    };
  }

  /**
   * How many payload bytes stay on the b-tree page (§1.6).
   *
   * A payload that fits stays whole. A larger one keeps `M + ((P - M) %
   * (U - 4))` bytes — not simply the maximum that fits, which is why the last
   * leaf cell of an overflowed record still sits exactly where the page's cell
   * pointer array says. That value can exceed the page's maximum local payload,
   * and the format steps down to `M` when it does; a record with two long fields
   * is where the two disagree by enough to read the overflow pointer from the
   * wrong byte.
   */
  private localPayload(size: number): number {
    const usable = this.usableSize;
    const max = usable - TABLE_LEAF_RESERVED;
    if (size <= max) return size;

    const minimum = Math.max(0, Math.floor(((usable - 12) * 32) / 255) - 23);
    const local = minimum + ((size - minimum) % (usable - 4));
    return local > max ? minimum : local;
  }

  /**
   * One table leaf cell: its payload (following the overflow chain when the
   * record is too big for its page, §1.6) and the rowid the cell carries.
   *
   * A table leaf cell is the payload's length, the rowid, then the payload, so
   * the rowid has to be stepped over before the payload's first byte.
   */
  private cell(cellOffset: number): { payload: Uint8Array; rowid: number } {
    const size = readVarint(this.bytes, cellOffset);
    const rowid = readVarint(this.bytes, size.next);
    const start = rowid.next;
    const local = this.localPayload(size.value);

    if (local === size.value) {
      return { payload: this.bytes.subarray(start, start + size.value), rowid: rowid.value };
    }

    const payload = new Uint8Array(size.value);
    payload.set(this.bytes.subarray(start, start + local), 0);

    let written = local;
    let next = this.uint32(start + local);
    const visited = new Set<number>();
    while (written < size.value) {
      if (next === 0) throw new SqliteReadError('an overflow chain ends before the record does');
      if (visited.has(next)) throw new SqliteReadError('an overflow chain loops');
      visited.add(next);

      const base = (next - 1) * this.pageSize;
      if (base + this.pageSize > this.bytes.byteLength) {
        throw new SqliteReadError('an overflow page lies past the end of the file');
      }
      next = this.uint32(base);
      const chunk = Math.min(this.usableSize - 4, size.value - written);
      payload.set(this.bytes.subarray(base + 4, base + 4 + chunk), written);
      written += chunk;
    }

    return { payload, rowid: rowid.value };
  }

  /** One record: a header of serial types, then the values they describe (§2.1). */
  private record(
    payload: Uint8Array,
    columns: readonly string[],
    rowidAlias: number | null,
    rowid: number
  ): Record<string, SqliteValue> {
    const header = readVarint(payload, 0);
    if (header.value > payload.byteLength) throw new SqliteReadError('a record header is too long');

    const values: SqliteValue[] = [];
    let headerCursor = header.next;
    let bodyCursor = header.value;

    while (headerCursor < header.value) {
      const serial = readVarint(payload, headerCursor);
      headerCursor = serial.next;

      const size = serialSize(serial.value);
      if (bodyCursor + size > payload.byteLength) {
        throw new SqliteReadError('a record value runs past its payload');
      }

      values.push(decodeValue(payload, bodyCursor, serial.value));
      bodyCursor += size;
    }

    // A file whose records leave the rowid alias out stores one value fewer.
    if (rowidAlias !== null && values.length === columns.length - 1) {
      values.splice(rowidAlias, 0, rowid);
    }
    if (values.length !== columns.length) {
      throw new SqliteReadError('a record does not match the columns of its table');
    }

    const row: Record<string, SqliteValue> = {};
    columns.forEach((name, index) => {
      row[name] = values[index] ?? null;
    });
    return row;
  }

  private uint16(offset: number): number {
    const high = this.bytes[offset];
    const low = this.bytes[offset + 1];
    if (high === undefined || low === undefined) throw new SqliteReadError('a page ran short');
    return (high << 8) | low;
  }

  private uint32(offset: number): number {
    const a = this.bytes[offset];
    const b = this.bytes[offset + 1];
    const c = this.bytes[offset + 2];
    const d = this.bytes[offset + 3];
    if (a === undefined || b === undefined || c === undefined || d === undefined) {
      throw new SqliteReadError('a page ran short');
    }
    return ((a << 24) >>> 0) + (b << 16) + (c << 8) + d;
  }
}

/** One value, from its serial type (§2.1). */
function decodeValue(payload: Uint8Array, offset: number, serial: number): SqliteValue {
  switch (serial) {
    case 0:
      return null;
    case 1:
    case 2:
    case 3:
    case 4:
    case 5:
    case 6:
      return readInteger(payload, offset, serialSize(serial));
    case 7: {
      const view = new DataView(payload.buffer, payload.byteOffset + offset, 8);
      return view.getFloat64(0, false);
    }
    case 8:
      return 0;
    case 9:
      return 1;
    case 10:
    case 11:
      return null;
    default: {
      const length = serialSize(serial);
      if (serial % 2 === 0) return payload.subarray(offset, offset + length);
      return TEXT.decode(payload.subarray(offset, offset + length));
    }
  }
}
