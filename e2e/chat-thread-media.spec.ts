import { expect, test } from '@playwright/test';

import { signIn } from './sign-in';

/**
 * What a long thread's media costs (#2302), what its rows cost to scroll
 * (#2263), and what a picture's arrival moves (#2326), measured rather than
 * argued.
 *
 *   node e2e/seed-chat-thread.ts --reset          # a 200-line thread, 10 pictures
 *   CHAT_THREAD_FIXTURE_ID=<id> npx playwright test e2e/chat-thread-media.spec.ts \
 *     --project=existing-tests --workers=1
 *
 * The numbers are printed, not asserted into a ceiling: there is no agreed
 * budget for a thread's scroll yet, and a threshold guessed today is a check
 * that fails for reasons nobody understands tomorrow. Two contracts are
 * asserted: a page of pictures costs one URL request (#2302), and a picture's
 * bytes landing moves nothing (#2326) — the box is reserved from the size the
 * seed stored before the bytes are released, so no row grows when they arrive.
 *
 * It skips without the fixture id, so the shared suite never depends on a seeded
 * account it did not create (`docs/agents/browser.md`: a case that needs a real
 * signed-in thread is not a CI gate unless the fixture exists).
 */
const fixtureId = process.env.CHAT_THREAD_FIXTURE_ID;

/** The window the thread holds (#2263): the thread it draws, page by page. */
const WINDOW = 200;

/** The pictures the seed puts on the newest page — the case #2326 names. */
const PICTURES = 10;

/** One picture, as the page reserved it and as its bytes turned out. */
interface PictureReport {
  id: string;
  /** The `width`/`height` the row carried, before any byte arrived. */
  attributes: { width: string | null; height: string | null };
  /** The box the row held while the bytes were withheld, or null for none. */
  reserved: { width: number; height: number } | null;
  natural: { width: number; height: number };
  drawn: { width: number; height: number };
}

test.describe('chat thread media', () => {
  test.skip(!fixtureId, 'seed the fixture first: node e2e/seed-chat-thread.ts');

  test('signs a page of pictures once, reserves their rows, and scrolls the window without a long task', async ({
    context,
    page,
    baseURL,
  }) => {
    await signIn(context, baseURL!);

    const urls: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (/\/api\/chats\/[^/]+\/attachments/.test(url.pathname)) {
        urls.push(`${url.pathname}${url.search}`);
      }
    });

    /**
     * The picture requests are held until the spec says so: the box the row
     * holds *before* its bytes arrive is the whole claim (#2326), and a local
     * download would answer before anything could be measured.
     */
    let releaseBytes: () => void = () => undefined;
    const bytesHeld = new Promise<void>((resolve) => {
      releaseBytes = resolve;
    });
    let heldRequests = 0;
    await page.route('**/storage/v1/object/**', async (route) => {
      heldRequests += 1;
      await bytesHeld;
      await route.continue();
    });

    await page.addInitScript(() => {
      interface Entry {
        id: string;
        attributes: { width: string | null; height: string | null };
        reserved: { width: number; height: number } | null;
      }
      interface ShiftSource {
        /** What the node is: a picture, a thread row, or something on the page. */
        name: string;
        /** Whether the node's own box changed height, which is a row growing. */
        grew: boolean;
        /** How much taller or shorter it became, in pixels. */
        delta: number;
      }
      interface Shift {
        startTime: number;
        value: number;
        hadRecentInput: boolean;
        sources: ShiftSource[];
      }
      const state = window as unknown as { __pictures?: Record<string, Entry>; __shifts?: Shift[] };

      /** A shifted node, named by what it is: a picture, its row, or the thread. */
      const describe = (node: Node | null): string => {
        if (!(node instanceof Element)) return 'not-an-element';
        const row = node.closest('[data-chat-message]');
        const picture = node.closest('img[data-chat-image]');
        const names = [
          node.tagName.toLowerCase(),
          picture ? 'picture' : row ? 'row' : 'page',
          node.getAttribute('class')?.slice(0, 48) ?? '',
          node.getAttribute('aria-label')?.slice(0, 24) ?? '',
        ];
        return names.filter(Boolean).join('|');
      };

      state.__pictures = {};
      const record = () => {
        for (const img of Array.from(document.querySelectorAll('img[data-chat-image]'))) {
          const id = img.getAttribute('data-chat-image')!;
          const entry = state.__pictures![id];
          if (entry) {
            if (entry.reserved) continue;
          } else {
            state.__pictures![id] = {
              id,
              attributes: {
                width: img.getAttribute('width'),
                height: img.getAttribute('height'),
              },
              reserved: null,
            };
          }
          // Laid out on the next frame, and still withheld: this is the box the
          // row holds before the bytes land.
          requestAnimationFrame(() => {
            const box = img.getBoundingClientRect();
            const target = state.__pictures![id]!;
            if (!target.reserved && (box.width > 0 || box.height > 0)) {
              target.reserved = { width: box.width, height: box.height };
            }
          });
        }
      };
      // Observing the document rather than its element: an init script runs
      // before the parser has made one, and an observer on null throws.
      new MutationObserver(record).observe(document, { childList: true, subtree: true });
      requestAnimationFrame(record);

      state.__shifts = [];
      try {
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            const shift = entry as PerformanceEntry & {
              value: number;
              hadRecentInput: boolean;
              sources: Array<{
                node: Node | null;
                previousRect: DOMRectReadOnly;
                currentRect: DOMRectReadOnly;
              }>;
            };
            state.__shifts!.push({
              startTime: entry.startTime,
              value: shift.value,
              hadRecentInput: shift.hadRecentInput,
              sources: shift.sources.map((source) => ({
                name: describe(source.node),
                // A moved node keeps its height: only a growing row is a picture
                // claiming space it had not reserved.
                grew: Math.abs(source.previousRect.height - source.currentRect.height) > 0.5,
                delta: Number((source.currentRect.height - source.previousRect.height).toFixed(2)),
              })),
            });
          }
        }).observe({ type: 'layout-shift', buffered: true });
      } catch {
        // An engine without the entry type has no number for it.
      }

      const tasks: number[] = [];
      (window as unknown as { __longTasks: number[] }).__longTasks = tasks;
      try {
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) tasks.push(entry.duration);
        }).observe({ type: 'longtask', buffered: true });
      } catch {
        // An engine without the entry type has no number for it.
      }
    });

    await page.goto(`/chats/${fixtureId as string}`);
    await expect(page.getByText('سطر تجريبي 200')).toBeVisible({ timeout: 60_000 });

    // Mount every picture the newest page holds. A picture is asked for when it
    // is nearly on screen (#2302), so each one needs its row scrolled to — and
    // its bytes are still held, which is what makes the box measurable.
    for (let line = WINDOW - PICTURES + 1; line <= WINDOW; line += 1) {
      await page
        .getByText(`سطر تجريبي ${line} من ${WINDOW}`)
        .first()
        .scrollIntoViewIfNeeded()
        .catch(() => undefined);
      await page.waitForTimeout(120);
    }
    // A row that already knows its picture's box mounts one at once; a row that
    // does not shows the chip until the URLs resolve. Either way the wait is
    // bounded: the numbers below are the answer, not the shape of the wait.
    await page
      .waitForFunction(
        (count) => document.querySelectorAll('img[data-chat-image]').length >= count,
        PICTURES,
        { timeout: 15_000 }
      )
      .catch(() => undefined);

    const reserved = await page.evaluate(() => {
      const state = window as unknown as {
        __pictures: Record<
          string,
          {
            id: string;
            attributes: { width: string | null; height: string | null };
            reserved: { width: number; height: number } | null;
          }
        >;
      };
      return Object.values(state.__pictures);
    });

    // Only what happens when the bytes land counts: whatever the thread did while
    // it scrolled into place is #2263's business, not this claim.
    await page.evaluate(() => {
      (window as unknown as { __shifts: unknown[] }).__shifts = [];
    });
    const threadHeight = () =>
      page.evaluate(() => {
        const log = document.querySelector('[role="log"]');
        return Math.round((log ?? document.documentElement).scrollHeight);
      });
    const heightBefore = await threadHeight();
    // A layout-shift entry is delivered in the frame after it happens, so the
    // moment the bytes are let go is what the list is filtered by — clearing it
    // would still admit an entry the scroll loop queued a frame earlier.
    const releaseAt = await page.evaluate(() => performance.now());
    releaseBytes();
    await page
      .waitForFunction(
        () =>
          document.querySelectorAll('img[data-chat-image]').length > 0 &&
          Array.from(document.querySelectorAll<HTMLImageElement>('img[data-chat-image]')).every(
            // The reserved box is a transparent SVG until the bytes land, so a
            // picture is "arrived" only once its src is no longer that placeholder.
            (img) => img.complete && img.naturalWidth > 0 && !img.src.startsWith('data:')
          ),
        undefined,
        { timeout: 30_000 }
      )
      // A picture the fixture cannot serve is a number in the report, not a
      // reason the thread cannot be measured at all.
      .catch(() => undefined);
    await page.waitForTimeout(1_000);

    const loaded = await page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLImageElement>('img[data-chat-image]'))
        .filter((img) => !img.src.startsWith('data:'))
        .map((img) => {
          const box = img.getBoundingClientRect();
          return {
            id: img.getAttribute('data-chat-image') ?? '',
            natural: { width: img.naturalWidth, height: img.naturalHeight },
            drawn: { width: box.width, height: box.height },
          };
        })
    );
    const shifts = await page.evaluate(
      () =>
        (
          window as unknown as {
            __shifts?: Array<{
              startTime: number;
              value: number;
              hadRecentInput: boolean;
              sources: Array<{ name: string; grew: boolean }>;
            }>;
          }
        ).__shifts ?? []
    );
    const heightAfter = await threadHeight();

    const pictures: PictureReport[] = loaded.map((picture) => {
      const entry = reserved.find((row) => row.id === picture.id);
      return {
        id: picture.id,
        attributes: entry?.attributes ?? { width: null, height: null },
        reserved: entry?.reserved ?? null,
        natural: picture.natural,
        drawn: picture.drawn,
      };
    });

    // The window is 200 rows; the thread reads 30 at a time, so filling it is
    // what makes this the thread the issue names.
    const rowsOnScreen = () => page.locator('[data-chat-message]').count();
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const before = await rowsOnScreen();
      if (before >= WINDOW) break;
      // The control unmounts while its page is in flight, so a miss is expected
      // rather than fatal: ask again, and stop when a page adds nothing.
      const older = page.getByRole('button', { name: 'تحميل رسائل أقدم' });
      await older
        .first()
        .click({ timeout: 5_000 })
        .catch(() => undefined);
      await page
        .waitForFunction(
          (count) => document.querySelectorAll('[data-chat-message]').length > count,
          before,
          { timeout: 5_000 }
        )
        .catch(() => undefined);
      if ((await rowsOnScreen()) <= before) break;
    }

    const batch = urls.filter((url) => url.includes('ids='));
    const single = urls.filter((url) => !url.includes('ids='));
    // Every picture the page holds was signed by a batch request: the ids across
    // all batch reads name the ten files, and no picture asked for its own.
    const signedIds = new Set(
      batch.flatMap((url) => [
        ...new URL(`http://x${url}`).searchParams.getAll('ids').flatMap((ids) => ids.split(',')),
      ])
    );

    // Scroll the whole window twice, collecting what the main thread had to do.
    for (let pass = 0; pass < 2; pass += 1) {
      for (let step = 0; step < 12; step += 1) {
        await page.mouse.wheel(0, -1200);
        await page.waitForTimeout(80);
      }
      for (let step = 0; step < 12; step += 1) {
        await page.mouse.wheel(0, 1200);
        await page.waitForTimeout(80);
      }
    }

    const longTasks = await page.evaluate(
      () => (window as unknown as { __longTasks?: number[] }).__longTasks ?? []
    );
    const rows = await page.locator('[data-chat-message]').count();

    console.log(
      JSON.stringify(
        {
          fixture: fixtureId,
          attachmentRequests: { batch: batch.length, single: single.length },
          pictureBytes: { held: heldRequests },
          threadHeight: {
            beforeBytes: heightBefore,
            afterBytes: heightAfter,
            grew: heightAfter - heightBefore,
          },
          pictures: pictures.map((picture) => ({
            id: picture.id,
            attributes: picture.attributes,
            reserved: picture.reserved,
            natural: picture.natural,
            drawn: picture.drawn,
            reservedRatio: picture.reserved
              ? Number((picture.reserved.width / picture.reserved.height).toFixed(4))
              : null,
            naturalRatio: Number((picture.natural.width / picture.natural.height).toFixed(4)),
          })),
          layoutShift: {
            count: shifts.length,
            duringBytes: shifts.filter(
              (shift) => shift.startTime >= releaseAt && !shift.hadRecentInput && shift.value > 0
            ),
            entries: shifts,
          },
          longTasks: {
            count: longTasks.length,
            over50ms: longTasks.filter((duration) => duration > 50).length,
            worstMs: Math.round(Math.max(0, ...longTasks)),
          },
          rowsMounted: rows,
        },
        null,
        2
      )
    );

    expect(signedIds.size, 'the batch signed every picture the page holds').toBe(PICTURES);
    expect(single.length, 'no picture asks for its own URL').toBe(0);
    expect(rows, 'the window really holds the thread the issue names').toBeGreaterThanOrEqual(190);

    // #2326: the row knew the picture's box before its bytes arrived, and the
    // box keeps the picture's own ratio — tall, wide and square alike.
    for (const picture of pictures) {
      expect(
        {
          width: picture.attributes.width,
          height: picture.attributes.height,
        },
        `${picture.id} carries the size its bytes have`
      ).toEqual({
        width: String(picture.natural.width),
        height: String(picture.natural.height),
      });
      expect(picture.reserved, `${picture.id} reserved a box before its bytes`).not.toBeNull();
      expect(
        Math.abs(
          picture.reserved!.width / picture.reserved!.height -
            picture.natural.width / picture.natural.height
        ),
        `${picture.id} reserves its true ratio`
      ).toBeLessThan(0.02);
    }

    // Nothing moved once the bytes landed: the thread is exactly as tall as it
    // was while the picture bytes were still withheld.
    expect(heightAfter - heightBefore, 'a picture landing grows no row').toBeLessThanOrEqual(1);

    // Nothing shifted either, on the rows the viewport held while it landed.
    // A growth above this line is caught by the thread's own height, above: a row
    // that claims 256px claims it in `scrollHeight` whether or not the viewport
    // could see it. This assertion is the narrower one — the picture element
    // itself never changes box. The rest of the entries are the message list
    // re-creating its day groups, which the "before" run shows too, and they are
    // printed rather than asserted into a ceiling.
    const pictureShifts = shifts.filter(
      (shift) =>
        shift.startTime >= releaseAt &&
        !shift.hadRecentInput &&
        shift.value > 0 &&
        shift.sources.some((source) => source.name.includes('|picture'))
    );
    expect(pictureShifts, 'a picture landing moves no picture and no row').toEqual([]);
  });
});
