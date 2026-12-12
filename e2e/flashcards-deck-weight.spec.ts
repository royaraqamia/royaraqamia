import { test, expect, type Page } from '@playwright/test';

import { FLASHCARDS_COPY as C } from '@/frontend/ui/flashcards/flashcards-copy';

/**
 * The deck page's Markdown renderer is lazy, and an empty description never
 * fetches it (#2390).
 *
 * `CardText` used to be a static import of the deck's client entry, so every
 * document listed the 42.2 KB gzip chunk that carries ReactMarkdown, remark and
 * micromark — to draw one optional line of the header. The fix moves it behind
 * `next/dynamic`; this spec is the measurement the issue asked for, at the phone
 * the audit measured.
 *
 * The second half is the positive control: the watcher has to see the chunk
 * arrive when a description is written, otherwise the first assertion could
 * pass by looking at the wrong strings.
 *
 * A guest, no account: the deck is a Local Store row, and the sample path is the
 * one the build and the origin both serve (`generateStaticParams`).
 */
test.use({
  viewport: { width: 393, height: 852 },
  deviceScaleFactor: 2.75,
  colorScheme: 'dark',
  locale: 'ar',
});

/** Strings the renderer's own modules carry: its prose class and micromark. */
const MARKDOWN_MARKERS = ['prose-invert', 'micromark'];

/** The path `perf/surfaces.json` prices; the pages prerender it. */
const SAMPLE_DECK_ID = 'first-deck';

/** Watches every same-origin script body; returns a question about them. */
function watchScriptBodies(page: Page, origin: string): () => Promise<string[]> {
  const bodies: Array<Promise<string>> = [];
  page.on('response', (response) => {
    if (response.request().resourceType() !== 'script') return;
    if (new URL(response.url()).origin !== new URL(origin).origin) return;
    bodies.push(
      response
        .body()
        .then((body) => body.toString('utf8'))
        .catch(() => '')
    );
  });
  return async (): Promise<string[]> =>
    Promise.all(bodies).then((text) => text.filter((body) => body.length > 0));
}

/** The scripts fetched so far that carry the Markdown renderer. */
async function markdownScripts(read: () => Promise<string[]>): Promise<number> {
  const texts = await read();
  return texts.filter((body) => MARKDOWN_MARKERS.every((marker) => body.includes(marker))).length;
}

/**
 * A deck written by the product itself, then renamed to the sample path.
 *
 * The store mints its own id and keeps every store the migrations create, so
 * the row is created through the composer rather than hand-seeded into
 * IndexedDB — the sample path only needs an id the deck page can read.
 */
async function seedSampleDeck(page: Page): Promise<void> {
  await page.goto('/cards');
  await expect(page.locator('[data-flashcards-ready="true"]')).toBeAttached({ timeout: 30_000 });

  await page.locator('#btn-flashcards-create').dispatchEvent('click');
  await page.locator('#flashcards-deck-title').fill('E2E deck weight sample');
  await page.getByRole('button', { name: C.saveDeck }).click();

  await page.waitForURL(/\/cards\/[^/]+$/, { timeout: 30_000 });
  const createdId = new URL(page.url()).pathname.split('/').pop();
  expect(createdId, 'the composer opens the deck it wrote').toBeTruthy();

  await page.evaluate(
    async ({ from, to }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('flashcards__guest');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const row = await new Promise<Record<string, unknown>>((resolve, reject) => {
        const request = db.transaction('decks', 'readonly').objectStore('decks').get(from);
        request.onsuccess = () => resolve(request.result as Record<string, unknown>);
        request.onerror = () => reject(request.error);
      });
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(['decks', 'outbox'], 'readwrite');
        // The rename is this device's fixture, not a write to replay: the
        // queued create would mint the old id again on the next flush.
        tx.objectStore('outbox').clear();
        tx.objectStore('decks').delete(from);
        tx.objectStore('decks').put({ ...row, id: to, clientId: to });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    },
    { from: createdId as string, to: SAMPLE_DECK_ID }
  );
}

test('an empty description ships no Markdown renderer, and writing one fetches it', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(180_000);

  await seedSampleDeck(page);

  const read = watchScriptBodies(page, baseURL!);
  await page.goto(`/cards/${SAMPLE_DECK_ID}`);

  // The deck painted from the Local Store: the shell is the same document the
  // build prices, and the header draws no description.
  await expect(page.getByRole('heading', { level: 1 })).toContainText('E2E deck weight sample', {
    timeout: 30_000,
  });
  await expect(page.locator('#flashcards-deck-description')).toHaveCount(0);

  // Past the settle window every chunk has arrived: none may be the renderer.
  await page.waitForTimeout(3_000);
  expect(await markdownScripts(read)).toBe(0);

  // The control: the deck's own edit action asks for it, once.
  await page.getByRole('button', { name: C.deckActions }).click();
  await page.getByRole('menuitem', { name: C.editDeck }).click();

  const description = page.locator('#flashcards-deck-description');
  await expect(description).toBeVisible({ timeout: 30_000 });
  await description.click();
  await page.keyboard.type('وصف يُرسم بـMarkdown.');
  await page.getByRole('button', { name: C.saveDeck }).click();

  await expect.poll(() => markdownScripts(read), { timeout: 30_000 }).toBeGreaterThan(0);
});
