/**
 * A zip archive, written from entries (ADR-0259).
 *
 * An `.apkg` is a zip, and the export happens on the device, so the archive has
 * to be built where it is needed. The library the import uses (`jszip`) is a
 * server dependency with a browser build this product would carry for one
 * archive; a stored-only zip is a header per entry, a checksum, and a central
 * directory, so it is written here instead. Storing is enough: the collection
 * is a few dozen kilobytes for a real deck, and the package is read once.
 *
 * The format is APPNOTE.TXT; the parts used are the local file header (4.3.7),
 * the central directory (4.3.12) and its end record (4.3.16).
 */

export interface ZipEntry {
  name: string;
  bytes: Uint8Array;
}

/**
 * The archive, with a fixed entry timestamp.
 *
 * The date is passed in rather than read from the clock so an export of the
 * same deck twice is the same bytes; nothing in the package reads the zip's
 * timestamp.
 */
export function buildZip(entries: ZipEntry[], modified: Date): Uint8Array {
  const encoder = new TextEncoder();
  const locals: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;

  const time = encodeTime(modified);
  const date = encodeDate(modified);

  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const crc = crc32(entry.bytes);
    const localOffset = offset;

    const local = new Uint8Array(30 + name.length + entry.bytes.length);
    writeU32(local, 0, 0x0403_4b50);
    writeU16(local, 4, 20); // version needed to extract
    writeU16(local, 6, 0x0800); // byte 11 is UTF-8, so a non-ASCII name survives
    writeU16(local, 8, 0); // method: stored
    writeU16(local, 10, time);
    writeU16(local, 12, date);
    writeU32(local, 14, crc);
    writeU32(local, 18, entry.bytes.length);
    writeU32(local, 22, entry.bytes.length);
    writeU16(local, 26, name.length);
    local.set(name, 30);
    local.set(entry.bytes, 30 + name.length);

    const record = new Uint8Array(46 + name.length);
    writeU32(record, 0, 0x0201_4b50);
    writeU16(record, 4, 20); // version made by
    writeU16(record, 6, 20); // version needed to extract
    writeU16(record, 8, 0x0800);
    writeU16(record, 10, 0);
    writeU16(record, 12, time);
    writeU16(record, 14, date);
    writeU32(record, 16, crc);
    writeU32(record, 20, entry.bytes.length);
    writeU32(record, 24, entry.bytes.length);
    writeU16(record, 28, name.length);
    writeU16(record, 30, 0); // extra field length
    writeU16(record, 32, 0); // comment length
    writeU16(record, 34, 0); // disk number
    writeU16(record, 36, 0); // internal attributes
    writeU32(record, 38, 0); // external attributes
    writeU32(record, 42, localOffset);
    record.set(name, 46);

    locals.push(local);
    directory.push(record);
    offset += local.length;
  }

  const directoryBytes = concat(directory);
  const end = new Uint8Array(22);
  writeU32(end, 0, 0x0605_4b50);
  writeU16(end, 4, 0); // this disk
  writeU16(end, 6, 0); // disk with the central directory
  writeU16(end, 8, entries.length);
  writeU16(end, 10, entries.length);
  writeU32(end, 12, directoryBytes.length);
  writeU32(end, 16, offset);
  writeU16(end, 20, 0); // comment length

  return concat([...locals, directoryBytes, end]);
}

/** The MS-DOS date and time a zip entry carries, in UTC (APPNOTE 4.4.6). */
function encodeTime(modified: Date): number {
  return (
    (modified.getUTCHours() << 11) |
    (modified.getUTCMinutes() << 5) |
    (modified.getUTCSeconds() >>> 1)
  );
}

function encodeDate(modified: Date): number {
  const year = Math.max(1980, modified.getUTCFullYear());
  return ((year - 1980) << 9) | ((modified.getUTCMonth() + 1) << 5) | modified.getUTCDate();
}

/** CRC-32 as the zip format defines it (APPNOTE 4.4.7), in a table once. */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb8_8320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffff_ffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffff_ffff) >>> 0;
}

function writeU16(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value >>> 8) & 0xff;
}

function writeU32(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value >>> 8) & 0xff;
  bytes[offset + 2] = (value >>> 16) & 0xff;
  bytes[offset + 3] = (value >>> 24) & 0xff;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}
