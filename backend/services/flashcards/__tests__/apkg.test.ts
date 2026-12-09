import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';

import {
  APKG_MAX_BYTES,
  ApkgReadError,
  deckTitle,
  readApkg,
} from '@/backend/services/flashcards/apkg';
import { CARD_TEXT_MAX } from '@/shared/contracts/flashcards';

/**
 * The import's reader, against packages written by the real SQLite engine.
 *
 * The fixtures beside this file are built by `fixtures/build.py` and committed,
 * so the reader is measured against Anki's own schema rather than against a
 * collection the same code wrote (`docs/specs/flashcards.md`, phase 5).
 */
const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

function fixture(name: string): Uint8Array {
  return new Uint8Array(readFileSync(join(FIXTURES, name)));
}

describe('readApkg', () => {
  it('maps a basic note to a front and a back', async () => {
    const imported = await readApkg(fixture('basic.apkg'), 'basics.apkg');

    expect(imported.deckTitle).toBe('basics');
    expect(imported.notes).toBe(7);
    expect(imported.cards[0]).toEqual({
      kind: 'basic',
      front: 'What is the capital of Syria?',
      back: 'Damascus',
    });
    // `<br>` is a line break in the product's text, not a tag it keeps.
    expect(imported.cards[1]?.front).toBe('First line\nSecond line');
    expect(imported.cards[1]?.back).toBe('The answer');
  });

  it('keeps the first two fields and reports the rest', async () => {
    const imported = await readApkg(fixture('basic.apkg'), 'basics.apkg');
    const threeFields = imported.cards.find((card) => card.front === 'One');

    expect(threeFields?.back).toBe('Two');
    expect(imported.extraFields).toBe(1);
  });

  it('drops media, counts it, and never fails on it', async () => {
    const imported = await readApkg(fixture('basic.apkg'), 'basics.apkg');
    const media = imported.cards.find((card) => card.front === 'Look at  this');

    expect(media?.back).toBe('An image and a sound');
    // Two sounds and two images in that one note.
    expect(imported.droppedMedia).toBe(4);
  });

  it('skips a note with no note type and one with no front', async () => {
    const imported = await readApkg(fixture('basic.apkg'), 'basics.apkg');

    expect(imported.skipped).toBe(2);
    expect(imported.cards).toHaveLength(5);
  });

  it('reads a note whose fields spilled into overflow pages, clamped to the field ceiling', async () => {
    const imported = await readApkg(fixture('basic.apkg'), 'basics.apkg');
    const long = imported.cards.find((card) => card.front.startsWith('طويل'));

    expect(long?.front).toHaveLength(CARD_TEXT_MAX);
  });

  it('reads a zstd collection and makes one cloze card per marker', async () => {
    const imported = await readApkg(fixture('cloze.apkg'), 'cloze.apkg');

    expect(imported.notes).toBe(3);
    expect(imported.skipped).toBe(1);
    expect(imported.cards.map((card) => card.kind)).toEqual(['cloze', 'cloze', 'cloze']);

    // The first note has one marker, so its card is the text unchanged.
    expect(imported.cards.map((card) => card.front)).toContain(
      'The {{c1::Nile}} is the longest river.'
    );

    // Anki's own reading: the card's marker stays, the other clozes print.
    expect(imported.cards[1]?.front).toBe(
      '{{c1::Damascus}} is in Syria, and {{c1::Aleppo}} is too.'
    );
    expect(imported.cards[1]?.front).not.toContain('{{c2::');
    expect(imported.cards[2]?.front).toBe('Damascus is in {{c2::Syria}}, and Aleppo is too.');
    expect(imported.cards[2]?.front).not.toContain('{{c1::');
  });

  it('reports the media files the package carried', async () => {
    const imported = await readApkg(fixture('media.apkg'), 'media.apkg');

    expect(imported.cards).toHaveLength(2);
    expect(imported.droppedMedia).toBe(2);
    expect(imported.packageMedia).toBe(2);
  });

  it('reads one thousand cards as one deck', async () => {
    const imported = await readApkg(fixture('thousand.apkg'), 'thousand.apkg');

    expect(imported.notes).toBe(1_000);
    expect(imported.cards).toHaveLength(1_000);
    expect(imported.skipped).toBe(0);
    expect(imported.cards.some((card) => card.front.startsWith('طويل جدا'))).toBe(true);
  });

  it('still reads a zstd frame that carries a short header in front of it', async () => {
    const zip = await JSZip.loadAsync(fixture('cloze.apkg'));
    const frame = await zip.file('collection.anki21')!.async('uint8array');

    const prefixed = new Uint8Array(frame.byteLength + 5);
    prefixed.set([0x08, 0x00, 0x00, 0x00, 0x00], 0);
    prefixed.set(frame, 5);

    const rebuilt = new JSZip();
    rebuilt.file('collection.anki21b', prefixed);
    const imported = await readApkg(await rebuilt.generateAsync({ type: 'uint8array' }), 'a.apkg');

    expect(imported.cards).toHaveLength(3);
  });

  it('refuses what is not a package, and names why', async () => {
    await expect(readApkg(new Uint8Array(), 'empty.apkg')).rejects.toMatchObject({
      reason: 'empty',
    });
    await expect(readApkg(new TextEncoder().encode('hello'), 'a.apkg')).rejects.toMatchObject({
      reason: 'not-a-package',
    });

    const withoutCollection = new JSZip();
    withoutCollection.file('media', '{}');
    await expect(
      readApkg(await withoutCollection.generateAsync({ type: 'uint8array' }), 'a.apkg')
    ).rejects.toMatchObject({ reason: 'no-collection' });

    const junkCollection = new JSZip();
    junkCollection.file('collection.anki2', 'not a database');
    await expect(
      readApkg(await junkCollection.generateAsync({ type: 'uint8array' }), 'a.apkg')
    ).rejects.toMatchObject({ reason: 'unsupported-collection' });
  });

  it('refuses a package past the upload ceiling before opening it', async () => {
    const tooLarge = new Uint8Array(APKG_MAX_BYTES + 1);

    await expect(readApkg(tooLarge, 'huge.apkg')).rejects.toBeInstanceOf(ApkgReadError);
    await expect(readApkg(tooLarge, 'huge.apkg')).rejects.toMatchObject({ reason: 'too-large' });
  });
});

describe('deckTitle', () => {
  it('is the file name without its extension', () => {
    expect(deckTitle('My Deck.apkg')).toBe('My Deck');
    expect(deckTitle('C:\\Users\\me\\Downloads\\مراجعة.APKG')).toBe('مراجعة');
    expect(deckTitle('  spaced  .apkg')).toBe('spaced');
    expect(deckTitle('no-extension')).toBe('no-extension');
  });
});
