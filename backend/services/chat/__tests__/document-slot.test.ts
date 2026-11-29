import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DOCUMENT_READS_MAX,
  DOCUMENT_READS_WAITERS_MAX,
  DocumentReadBusyError,
  documentReadStats,
  withDocumentSlot,
} from '@/backend/services/chat/document-text';
import { logger } from '@/backend/shared/logger';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** A turn with time to spare: the deadline is only shortened in its own test. */
const turnDeadline = () => Date.now() + 60_000;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('withDocumentSlot', () => {
  it('does not start a second read, download included, until a slot is free', async () => {
    const downloads: string[] = [];
    const firstDone = deferred<void>();
    const secondStarted = deferred<void>();

    const one = withDocumentSlot(async () => {
      downloads.push('first');
      await firstDone.promise;
      return 'first';
    }, turnDeadline());
    const two = withDocumentSlot(async () => {
      downloads.push('second');
      secondStarted.resolve();
      return 'second';
    }, turnDeadline());

    // The second turn is queued before its work — which stands for the whole
    // download-plus-parse read — has begun.
    expect(downloads).toEqual(['first']);
    expect(documentReadStats()).toMatchObject({ active: DOCUMENT_READS_MAX, waiting: 1 });

    firstDone.resolve();
    await secondStarted.promise;
    expect(downloads).toEqual(['first', 'second']);

    await expect(Promise.all([one, two])).resolves.toEqual(['first', 'second']);
    expect(documentReadStats().active).toBe(0);
  });

  it('refuses the excess instead of growing the queue', async () => {
    const gates: Array<() => void> = [];
    const reads: Array<Promise<string>> = [];

    for (let index = 0; index < DOCUMENT_READS_MAX; index += 1) {
      const gate = deferred<void>();
      gates.push(gate.resolve);
      reads.push(
        withDocumentSlot(async () => {
          await gate.promise;
          return `reading-${index}`;
        }, turnDeadline())
      );
    }
    for (let index = 0; index < DOCUMENT_READS_WAITERS_MAX; index += 1) {
      reads.push(withDocumentSlot(async () => `waiting-${index}`, turnDeadline()));
    }

    const refusalsBefore = documentReadStats().refusals;
    const extra = withDocumentSlot(async () => 'extra', turnDeadline());

    await expect(extra).rejects.toBeInstanceOf(DocumentReadBusyError);
    expect(documentReadStats().refusals).toBe(refusalsBefore + 1);
    expect(documentReadStats().waiting).toBe(DOCUMENT_READS_WAITERS_MAX);

    for (const release of gates) release();
    await expect(Promise.all(reads)).resolves.toEqual([
      ...Array.from({ length: DOCUMENT_READS_MAX }, (_, index) => `reading-${index}`),
      ...Array.from({ length: DOCUMENT_READS_WAITERS_MAX }, (_, index) => `waiting-${index}`),
    ]);
    expect(documentReadStats().active).toBe(0);
  });

  it('ends a waiter at the turn deadline and frees the slot for the next read', async () => {
    const firstDone = deferred<void>();
    const first = withDocumentSlot(async () => {
      await firstDone.promise;
      return 'first';
    }, turnDeadline());

    const refusalsBefore = documentReadStats().refusals;
    const expired = withDocumentSlot(async () => 'expired', Date.now() + 40);

    await expect(expired).rejects.toBeInstanceOf(DocumentReadBusyError);
    expect(documentReadStats().refusals).toBe(refusalsBefore + 1);
    expect(documentReadStats().waiting).toBe(0);

    firstDone.resolve();
    await expect(first).resolves.toBe('first');
    await expect(withDocumentSlot(async () => 'next', turnDeadline())).resolves.toBe('next');
    expect(documentReadStats().active).toBe(0);
  });

  it('writes queue depth and wait time once per wait', async () => {
    const info = vi.spyOn(logger, 'info');
    const firstDone = deferred<void>();
    const first = withDocumentSlot(async () => {
      await firstDone.promise;
      return 'first';
    }, turnDeadline());
    const waited = withDocumentSlot(async () => 'second', turnDeadline());

    const waitsBefore = documentReadStats().waits;
    firstDone.resolve();
    await expect(Promise.all([first, waited])).resolves.toEqual(['first', 'second']);

    expect(documentReadStats().waits).toBe(waitsBefore + 1);
    const handoffs = info.mock.calls.filter(
      ([message]) => message === 'document read slot handed off'
    );
    expect(handoffs).toHaveLength(1);
    expect(handoffs[0]?.[1]).toMatchObject({ queueDepth: 1 });
    expect(typeof (handoffs[0]?.[1] as { waitedMs?: number })?.waitedMs).toBe('number');
  });
});
