import { describe, expect, it } from 'vitest';

import { readLaunchFacts, readMarks } from '../snapshot';

describe('readLaunchFacts', () => {
  it('reports the navigation entry’s worker start, with 0 meaning none answered', () => {
    const facts = readLaunchFacts(
      { workerStart: 0, transferSize: 28_400, type: 'navigate', responseEnd: 640 },
      'https://localhost',
      [],
      4_100
    );
    expect(facts.workerStart).toBe(0);
    expect(facts.ledByWorker).toBe(false);
    expect(facts.localOrigin).toBe(true);
  });

  it('says a worker led the launch when the entry reports a start', () => {
    const facts = readLaunchFacts({ workerStart: 740 }, 'https://royaraqamia.com', []);
    expect(facts.workerStart).toBe(740);
    expect(facts.ledByWorker).toBe(true);
    expect(facts.localOrigin).toBe(false);
  });

  it('is honest with no navigation entry: no worker start, and cold', () => {
    const facts = readLaunchFacts(null, 'https://localhost', [], 900);
    expect(facts.workerStart).toBeNull();
    expect(facts.cold).toBe(true);
    expect(facts.transferSize).toBe(0);
    expect(facts.paintedMs).toBe(900);
  });

  it('treats a reload or a back/forward as warm, whatever the transfer size', () => {
    expect(readLaunchFacts({ type: 'reload', transferSize: 30_000 }, '', []).cold).toBe(false);
    expect(readLaunchFacts({ type: 'back_forward', transferSize: 30_000 }, '', []).cold).toBe(
      false
    );
    expect(readLaunchFacts({ type: 'navigate', transferSize: 0 }, '', []).cold).toBe(false);
    expect(readLaunchFacts({ type: 'navigate', transferSize: 900 }, '', []).cold).toBe(true);
  });

  it('compares the document origin as an origin, not as a prefix', () => {
    expect(readLaunchFacts(null, 'https://localhost.evil.example', []).localOrigin).toBe(false);
    expect(readLaunchFacts(null, 'https://localhost/', []).localOrigin).toBe(true);
  });
});

describe('readMarks', () => {
  it('keeps only the app’s own marks, in the timeline’s order', () => {
    const marks = readMarks({
      getEntriesByType: () => [
        { name: 'roya:boot', startTime: 0 },
        { name: 'unrelated', startTime: 4 },
        { name: 'roya:content', startTime: 4100.4 },
      ],
    });
    expect(marks).toEqual([
      { name: 'roya:boot', atMs: 0 },
      { name: 'roya:content', atMs: 4100 },
    ]);
  });
});
