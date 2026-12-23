import { describe, expect, it } from 'vitest';

import {
  collectDiagnostics,
  readBundleFacts,
  readLaunchFacts,
  readMarks,
  readNavigationOrigins,
  readSessionFacts,
} from '../snapshot';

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

describe('readNavigationOrigins', () => {
  it('keeps the shell’s order and every origin it recorded', () => {
    expect(
      readNavigationOrigins(
        JSON.stringify(['https://localhost', 'https://royaraqamia.com', 'https://localhost']),
        'https://localhost'
      )
    ).toEqual(['https://localhost', 'https://royaraqamia.com', 'https://localhost']);
  });

  it('falls back to the current origin when the bridge is absent or corrupt', () => {
    expect(readNavigationOrigins(null, 'https://localhost')).toEqual(['https://localhost']);
    expect(readNavigationOrigins('{not json', 'https://localhost')).toEqual(['https://localhost']);
    expect(readNavigationOrigins('[]', 'https://royaraqamia.com')).toEqual([
      'https://royaraqamia.com',
    ]);
    expect(readNavigationOrigins('[1, "", "https://localhost"]')).toEqual(['https://localhost']);
  });
});

describe('readBundleFacts', () => {
  it('reads the running bundle version, source and pending bundle', () => {
    expect(
      readBundleFacts(
        JSON.stringify({
          version: '1.149.4-abc1234',
          source: 'installed',
          pending: '1.150.0-def5678',
        })
      )
    ).toEqual({
      version: '1.149.4-abc1234',
      source: 'installed',
      pending: '1.150.0-def5678',
    });
  });

  it('reports unknown rather than inventing a bundle when the bridge is absent or corrupt', () => {
    expect(readBundleFacts(null)).toEqual({ version: null, source: 'unknown', pending: null });
    expect(readBundleFacts('{not json')).toEqual({
      version: null,
      source: 'unknown',
      pending: null,
    });
    expect(readBundleFacts(JSON.stringify({ source: 'other' }))).toEqual({
      version: null,
      source: 'unknown',
      pending: null,
    });
  });
});

describe('readSessionFacts', () => {
  it('keeps valid coordinator events and drops malformed or extra fields', () => {
    expect(
      readSessionFacts(
        JSON.stringify([
          {
            at: 1_000,
            operation: 'restore',
            caller: 'shell-launch',
            result: 'refreshed',
            source: 'network',
            network: true,
            durationMs: 42.4,
            powerSave: true,
            liveDocumentOwner: false,
            detail: 'offline · snapshot',
            accessToken: 'must-not-cross',
          },
          { operation: 'bad' },
          null,
        ])
      )
    ).toEqual({
      events: [
        {
          at: 1_000,
          operation: 'restore',
          caller: 'shell-launch',
          result: 'refreshed',
          source: 'network',
          network: true,
          durationMs: 42,
          powerSave: true,
          liveDocumentOwner: false,
          detail: 'offline · snapshot',
        },
      ],
    });
  });

  it('reports no events when the bridge is absent or the payload is not JSON', () => {
    expect(readSessionFacts(null)).toEqual({ events: [] });
    expect(readSessionFacts('{bad json')).toEqual({ events: [] });
    expect(readSessionFacts(JSON.stringify({ events: [] }))).toEqual({ events: [] });
  });
});

describe('collectDiagnostics migration facts', () => {
  it('carries the shell’s migration status into the snapshot (#2514)', async () => {
    const snapshot = await collectDiagnostics({
      origin: 'https://localhost',
      performance: { getEntriesByType: () => [] },
      storage: null,
      factory: undefined,
      migrationInfo: () =>
        JSON.stringify({
          phase: 'done',
          identities: 2,
          records: 5,
          bytes: 120,
          confirmed: 2,
          completedAt: 1_800_000,
          error: null,
        }),
      sessionInfo: () =>
        JSON.stringify([
          {
            at: 1_000,
            operation: 'restore',
            caller: 'bridge',
            result: 'fresh',
            source: 'memory',
            network: false,
            durationMs: 1,
            powerSave: false,
            liveDocumentOwner: false,
            detail: null,
          },
        ]),
    });

    expect(snapshot.session.events).toEqual([
      {
        at: 1_000,
        operation: 'restore',
        caller: 'bridge',
        result: 'fresh',
        source: 'memory',
        network: false,
        durationMs: 1,
        powerSave: false,
        liveDocumentOwner: false,
        detail: null,
      },
    ]);

    expect(snapshot.migration).toEqual({
      phase: 'done',
      identities: 2,
      records: 5,
      bytes: 120,
      confirmed: 2,
      completedAt: 1_800_000,
      error: null,
    });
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
