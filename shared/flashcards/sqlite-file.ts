/**
 * A SQLite database file, written from tables (ADR-0259).
 *
 * The export needs a `collection.anki2`, and the product must not carry a
 * database engine to produce one: pulling a native module or a wasm build into
 * the client bundle for a handful of inserts is the cost the import already
 * refused on the server (`backend/services/flashcards/sqlite-reader.ts`). So
 * this writes the format directly — the 100-byte header, table b-trees and
 * overflow chains, and nothing else. Index b-trees and journals are not
 * written: an index is a query accelerator, the package is read once, and the
 * reader in this product walks tables.
 *
 * The format is documented at <https://www.sqlite.org/fileformat2.html>; the
 * section numbers in the comments below are its own.
 */

/** One value as SQLite stores it: text, an integer, a blob, or NULL. */
export type SqlValue = string | number | null | Uint8Array;

export interface SqliteTableInput {
  name: string;
  /** The `CREATE TABLE` statement, kept verbatim for `sqlite_master`. */
  sql: string;
  /** Rows in ascending rowid order; each aligns with the statement's columns. */
  rows: SqlValue[][];
}

/** A page is the file's unit and the format's default is 4096 (§1.2). */
const PAGE_SIZE = 4096;
/** Page 1 begins with the 100-byte file header (§1.3). */
const HEADER_SIZE = 100;
/** A table leaf's local payload keeps `usableSize - X` bytes, X = 35 (§1.6). */
const MAX_LOCAL = PAGE_SIZE - 35;
/** The smallest local payload an overflowing record keeps (§1.6). */
const MIN_LOCAL = Math.floor(((PAGE_SIZE - 12) * 32) / 255) - 23;
/** An overflow page spends its first 4 bytes on the next page's number. */
const OVERFLOW_STRIDE = PAGE_SIZE - 4;
/** The two page types this writer emits: a table leaf and a table interior. */
const LEAF_PAGE = 0x0d;
const INTERIOR_PAGE = 0x05;
/** The SQLite library version recorded in the header (§1.3, offset 96). */
const SQLITE_VERSION = 3_045_000;

interface KeyedCell {
  /** The rowid this cell sorts by; in an interior page, the child's largest. */
  key: number;
  cell: Uint8Array;
}

interface Child {
  page: number;
  key: number;
}

interface Row {
  rowid: number;
  record: Uint8Array;
}

/**
 * The whole file from table definitions.
 *
 * `tables` are written in the order given; their root pages are numbered as
 * they are built, and `sqlite_master` is written last into page 1.
 */
export function buildSqliteFile(tables: SqliteTableInput[]): Uint8Array {
  const builder = new FileBuilder();

  const roots = tables.map((table) => ({
    name: table.name,
    sql: table.sql,
    root: builder.buildTable(
      table.rows.map((values, index) => ({ rowid: index + 1, record: encodeRecord(values) }))
    ),
  }));

  builder.buildTable(
    roots.map((table, index) => ({
      rowid: index + 1,
      record: encodeRecord(['table', table.name, table.name, table.root, table.sql]),
    })),
    /* rootPage */ 1
  );

  return builder.toFile();
}

class FileBuilder {
  private pages: Uint8Array[] = [];
  private nextPage = 2;

  constructor() {
    // Page 1 is `sqlite_master`'s, written once every table's root is known.
    this.pages.push(new Uint8Array(0), new Uint8Array(PAGE_SIZE));
  }

  allocate(): number {
    const page = this.nextPage;
    this.nextPage += 1;
    this.pages[page] = new Uint8Array(PAGE_SIZE);
    return page;
  }

  write(page: number, bytes: Uint8Array): void {
    this.pages[page] = bytes;
  }

  page(page: number): Uint8Array {
    return this.pages[page]!;
  }

  /**
   * One table's b-tree: leaves first, then interior levels until one page is
   * left. `rootPage` pins that last page — page 1 for `sqlite_master` — and is
   * never handed out by `allocate`, so the page it names stays free until then.
   */
  buildTable(rows: Row[], rootPage?: number): number {
    const cells = rows.map((row) => leafCell(this, row.rowid, row.record));

    if (cells.length === 0) {
      const page = rootPage ?? this.allocate();
      this.write(page, renderLeafPage([], page === 1));
      return page;
    }

    const leafGroups = packCells(cells, 8);
    if (leafGroups.length === 1) {
      const page = rootPage ?? this.allocate();
      this.write(page, renderLeafPage(leafGroups[0]!, page === 1));
      return page;
    }

    let children: Child[] = leafGroups.map((group) => {
      const page = this.allocate();
      this.write(page, renderLeafPage(group, false));
      return { page, key: group[group.length - 1]!.key };
    });

    for (;;) {
      const runs = packChildren(children);

      if (runs.length === 1) {
        const page = rootPage ?? this.allocate();
        this.write(page, renderInteriorPage(runs[0]!, page === 1));
        return page;
      }

      children = runs.map((run) => {
        const page = this.allocate();
        this.write(page, renderInteriorPage(run, false));
        return { page, key: run[run.length - 1]!.key };
      });
    }
  }

  toFile(): Uint8Array {
    const count = this.pages.length - 1;
    const file = new Uint8Array(count * PAGE_SIZE);

    for (let page = 1; page <= count; page += 1) {
      file.set(this.pages[page]!, (page - 1) * PAGE_SIZE);
    }
    writeFileHeader(file, count);
    return file;
  }
}

/** §1.3: the 100 bytes page 1 starts with. */
function writeFileHeader(file: Uint8Array, pageCount: number): void {
  const magic = 'SQLite format 3\u0000';
  for (let index = 0; index < magic.length; index += 1) file[index] = magic.charCodeAt(index);

  writeU16(file, 16, PAGE_SIZE);
  file[18] = 1; // file format write version: legacy
  file[19] = 1; // file format read version: legacy
  file[20] = 0; // reserved bytes per page
  file[21] = 64; // maximum embedded payload fraction
  file[22] = 32; // minimum embedded payload fraction
  file[23] = 32; // leaf payload fraction
  writeU32(file, 24, 1); // file change counter
  writeU32(file, 28, pageCount); // database size in pages
  writeU32(file, 32, 0); // first freelist trunk page
  writeU32(file, 36, 0); // freelist page count
  writeU32(file, 40, 1); // schema cookie
  writeU32(file, 44, 4); // schema format number
  writeU32(file, 48, 0); // default page cache size
  writeU32(file, 52, 0); // largest root b-tree page
  writeU32(file, 56, 1); // text encoding: UTF-8
  writeU32(file, 60, 0); // user version
  writeU32(file, 64, 0); // incremental vacuum mode
  writeU32(file, 68, 0); // application id
  writeU32(file, 92, 1); // version-valid-for number
  writeU32(file, 96, SQLITE_VERSION);
}

/**
 * One table leaf: the header, the cell pointer array, and the cells themselves
 * packed from the end of the page (§1.5, §1.6).
 */
function renderLeafPage(cells: KeyedCell[], firstPage: boolean): Uint8Array {
  const start = firstPage ? HEADER_SIZE : 0;
  const page = new Uint8Array(PAGE_SIZE);

  page[start] = LEAF_PAGE;
  writeU16(page, start + 1, 0);
  writeU16(page, start + 3, cells.length);

  let content = PAGE_SIZE;
  const pointers: number[] = new Array(cells.length);
  for (let index = cells.length - 1; index >= 0; index -= 1) {
    content -= cells[index]!.cell.length;
    page.set(cells[index]!.cell, content);
    pointers[index] = content;
  }

  writeU16(page, start + 5, content);
  page[start + 7] = 0; // fragmented free bytes: this writer never fragments
  for (let index = 0; index < pointers.length; index += 1) {
    writeU16(page, start + 8 + index * 2, pointers[index]!);
  }

  return page;
}

/**
 * One table interior page: a cell per child but the last, which is the header's
 * rightmost pointer (§1.5).
 */
function renderInteriorPage(children: Child[], firstPage: boolean): Uint8Array {
  const start = firstPage ? HEADER_SIZE : 0;
  const page = new Uint8Array(PAGE_SIZE);
  const cells = children.slice(0, -1).map((child) => interiorCell(child));

  page[start] = INTERIOR_PAGE;
  writeU16(page, start + 1, 0);
  writeU16(page, start + 3, cells.length);
  writeU32(page, start + 8, children[children.length - 1]!.page);

  let content = PAGE_SIZE;
  const pointers: number[] = new Array(cells.length);
  for (let index = cells.length - 1; index >= 0; index -= 1) {
    content -= cells[index]!.length;
    page.set(cells[index]!, content);
    pointers[index] = content;
  }

  writeU16(page, start + 5, content);
  page[start + 7] = 0;
  for (let index = 0; index < pointers.length; index += 1) {
    writeU16(page, start + 12 + index * 2, pointers[index]!);
  }

  return page;
}

/** Greedily fills leaf pages; a page always carries at least one cell. */
function packCells(cells: KeyedCell[], headerBytes: number): KeyedCell[][] {
  const groups: KeyedCell[][] = [];
  let group: KeyedCell[] = [];
  let used = headerBytes;

  for (const cell of cells) {
    const cost = 2 + cell.cell.length;
    if (group.length > 0 && used + cost > PAGE_SIZE) {
      groups.push(group);
      group = [];
      used = headerBytes;
    }
    group.push(cell);
    used += cost;
  }
  if (group.length > 0) groups.push(group);

  return groups;
}

/**
 * Greedily fills interior pages with children.
 *
 * A run of children costs only its interior cells: every child but the run's
 * last gets a 4-byte pointer and a pointer-array slot. Appending a child turns
 * the previous last into a cell, so the cost of the append is that child's cell,
 * not the appended one's.
 */
function packChildren(children: Child[]): Child[][] {
  const runs: Child[][] = [];
  let run: Child[] = [];
  let used = 12;

  for (const child of children) {
    const added = run.length === 0 ? 0 : 4 + varint(run[run.length - 1]!.key).length + 2;
    if (run.length > 0 && used + added > PAGE_SIZE) {
      runs.push(run);
      run = [];
      used = 12;
    }
    used += run.length === 0 ? 0 : added;
    run.push(child);
  }
  if (run.length > 0) runs.push(run);

  return runs;
}

/** A table leaf's cell: payload length, rowid, local payload, overflow page. */
function leafCell(builder: FileBuilder, rowid: number, record: Uint8Array): KeyedCell {
  const head = concat(varint(record.length), varint(rowid));

  if (record.length <= MAX_LOCAL) return { key: rowid, cell: concat(head, record) };

  let local = MIN_LOCAL + ((record.length - MIN_LOCAL) % OVERFLOW_STRIDE);
  if (local > MAX_LOCAL) local = MIN_LOCAL;

  const overflow = record.subarray(local);
  let first = 0;
  let current = 0;

  for (let offset = 0; offset < overflow.length; offset += OVERFLOW_STRIDE) {
    const page = builder.allocate();
    if (first === 0) first = page;
    if (current !== 0) writeU32(builder.page(current), 0, page);
    current = page;

    builder.page(current).set(overflow.subarray(offset, offset + OVERFLOW_STRIDE), 4);
  }
  if (current !== 0) writeU32(builder.page(current), 0, 0);

  return { key: rowid, cell: concat(head, record.subarray(0, local), u32(first)) };
}

function interiorCell(child: Child): Uint8Array {
  return concat(u32(child.page), varint(child.key));
}

/**
 * One row as a record (§2.1): a header of serial types, then the values.
 *
 * Integers are written as 4 or 8 bytes whatever their size — a serial type
 * describes its bytes, not the value — which keeps this writer to one branch.
 */
function encodeRecord(values: SqlValue[]): Uint8Array {
  const types: number[] = [];
  const bodies: Uint8Array[] = [];

  for (const value of values) {
    if (value === null) {
      types.push(0);
    } else if (typeof value === 'number') {
      if (!Number.isSafeInteger(value)) throw new Error('a SQLite integer must be a safe integer');
      if (value === 0) {
        types.push(8);
      } else if (value === 1) {
        types.push(9);
      } else if (value >= -0x8000_0000 && value <= 0x7fff_ffff) {
        types.push(4);
        bodies.push(u32(value >>> 0));
      } else {
        types.push(6);
        bodies.push(i64(value));
      }
    } else if (typeof value === 'string') {
      const bytes = new TextEncoder().encode(value);
      types.push(13 + bytes.length * 2);
      bodies.push(bytes);
    } else {
      types.push(12 + value.length * 2);
      bodies.push(value);
    }
  }

  const typeBytes = types.map(varint);
  const typeLength = typeBytes.reduce((sum, bytes) => sum + bytes.length, 0);
  let headerLength = typeLength + 1;
  while (varint(headerLength).length + typeLength !== headerLength) {
    headerLength = typeLength + varint(headerLength).length;
  }

  return concat(varint(headerLength), ...typeBytes, ...bodies);
}

/**
 * SQLite's variable-length integer (§2.1): big-endian 7-bit groups, every byte
 * but the last carrying a continuation bit. Nine bytes carry the full 64 bits.
 */
export function varint(value: number): Uint8Array {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new Error('a varint needs a non-negative int');

  const groups: number[] = [];
  let rest = value;
  while (rest > 0x7f) {
    groups.unshift(rest % 128);
    rest = Math.floor(rest / 128);
  }
  groups.unshift(rest);

  const bytes = Uint8Array.from(groups);
  for (let index = 0; index < bytes.length - 1; index += 1) bytes[index]! |= 0x80;
  return bytes;
}

function u32(value: number): Uint8Array {
  return Uint8Array.of(
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff
  );
}

function i64(value: number): Uint8Array {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigInt64(0, BigInt(value));
  return bytes;
}

function writeU16(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = (value >>> 8) & 0xff;
  bytes[offset + 1] = value & 0xff;
}

function writeU32(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = (value >>> 24) & 0xff;
  bytes[offset + 1] = (value >>> 16) & 0xff;
  bytes[offset + 2] = (value >>> 8) & 0xff;
  bytes[offset + 3] = value & 0xff;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}
