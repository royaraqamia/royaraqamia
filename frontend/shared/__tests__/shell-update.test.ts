import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  requestAppUpdate,
  requestAppUpdateOffer,
  type ShellManifest,
} from '@/frontend/shared/shell-update';

/**
 * The page's view of the shell's update channel (ADR-0043, ADR-0280): a token in
 * the user agent, the manifest on the page's own origin, and a decision that
 * must never invent an update. Module state is per-test, hence `resetModules`
 * plus a dynamic import.
 */
async function loadModule() {
  vi.resetModules();
  return import('@/frontend/shared/shell-update');
}

const BROWSER_UA =
  'Mozilla/5.0 (Linux; Android 11; sdk_gphone_x86) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/83.0.4103.106 Mobile Safari/537.36';
const SHELL_UA = `${BROWSER_UA} RoyaraqamiaShell/20000`;
const NAMED_SHELL_UA = `${BROWSER_UA} RoyaraqamiaShell/1.0.3+20003`;

const manifestOf = (over: Partial<ShellManifest> = {}): ShellManifest => ({
  versionCode: 20001,
  versionName: '1.0.1',
  apkUrl: 'https://example.test/royaraqamia-1.0.1.apk',
  minSupportedVersionCode: 20000,
  rollout: 100,
  notes: 'تحسين: تحسينات عامة في الأداء والاستقرار',
  sizeBytes: 7_449_653,
  releasedAt: '2026-12-13',
  ...over,
});

const respond = (payload: unknown, ok = true, status = 200) =>
  vi.fn(async () => ({
    ok,
    status,
    json: async () => payload,
  })) as unknown as typeof fetch;

beforeEach(() => {
  vi.restoreAllMocks();
});

describe('shellVersionFromUserAgent', () => {
  it('reads the version the shell names itself by', async () => {
    const { shellVersionFromUserAgent } = await loadModule();

    expect(shellVersionFromUserAgent(SHELL_UA)).toBe(20000);
    expect(shellVersionFromUserAgent(`${BROWSER_UA} RoyaraqamiaShell/7`)).toBe(7);
  });

  it('finds no shell in an ordinary browser', async () => {
    const { shellVersionFromUserAgent } = await loadModule();

    expect(shellVersionFromUserAgent(BROWSER_UA)).toBeNull();
    expect(shellVersionFromUserAgent('')).toBeNull();
    expect(shellVersionFromUserAgent('RoyaraqamiaShell/')).toBeNull();
    expect(shellVersionFromUserAgent('RoyaraqamiaShell/abc')).toBeNull();
    // Another product is not this shell.
    expect(shellVersionFromUserAgent('SomethingElse/20000')).toBeNull();
  });
});

describe('the version a shell names itself by (ADR-0046)', () => {
  it('reads the name and the counter from the newer spelling', async () => {
    const { shellVersionFromUserAgent, shellVersionNameFromUserAgent } = await loadModule();

    expect(shellVersionNameFromUserAgent(NAMED_SHELL_UA)).toBe('1.0.3');
    expect(shellVersionFromUserAgent(NAMED_SHELL_UA)).toBe(20003);
  });

  it('still reads what every already-installed shell sends', async () => {
    // The one spelling that cannot be replaced: a phone in someone's hand sends
    // `RoyaraqamiaShell/20000` until they install a shell built after this change.
    const { shellVersionFromUserAgent, shellVersionNameFromUserAgent } = await loadModule();

    expect(shellVersionFromUserAgent(SHELL_UA)).toBe(20000);
    expect(shellVersionNameFromUserAgent(SHELL_UA)).toBeNull();
  });

  it('never mistakes the name for the counter', async () => {
    // The bug this pattern exists to avoid: `(\d+)` alone answers "1" for the
    // counter here, and a shell at 1.0.3 would look ancient.
    const { shellVersionFromUserAgent } = await loadModule();

    expect(shellVersionFromUserAgent('RoyaraqamiaShell/1.0.3+20003')).toBe(20003);
    expect(shellVersionFromUserAgent('RoyaraqamiaShell/1.0.3')).toBeNull();
  });
});

describe('toShellUpdateSnapshot', () => {
  it('reports a newer published APK', async () => {
    const { toShellUpdateSnapshot } = await loadModule();

    const state = toShellUpdateSnapshot(manifestOf(), 20000, '1.0.0', 1000);

    expect(state.status).toBe('available');
    expect(state.updatePending).toBe(true);
    expect(state.checkedAt).toBe(1000);
    expect(state.latest?.versionCode).toBe(20001);
  });

  it('reports nothing when the shell is current or ahead', async () => {
    const { toShellUpdateSnapshot } = await loadModule();

    expect(toShellUpdateSnapshot(manifestOf({ versionCode: 20000 }), 20000, null).status).toBe(
      'current'
    );
    expect(toShellUpdateSnapshot(manifestOf({ versionCode: 19999 }), 20000, null).status).toBe(
      'current'
    );
  });

  it('says nothing is available on a staged rollout, not that the shell is current', async () => {
    // The page has no stable device id, so it cannot know which part of a staged
    // rollout this shell is in; the native prompt does (ADR-0043). «current»
    // would claim a comparison the counter did not make.
    const { toShellUpdateSnapshot } = await loadModule();

    const state = toShellUpdateSnapshot(manifestOf({ rollout: 10 }), 20000, '1.0.0');

    expect(state.status).toBe('waiting');
    expect(state.updatePending).toBe(false);
  });

  it('treats a floor as an offer, whatever the rollout says', async () => {
    const { toShellUpdateSnapshot } = await loadModule();

    const state = toShellUpdateSnapshot(
      manifestOf({ versionCode: 20010, minSupportedVersionCode: 20005, rollout: 10 }),
      20000,
      '1.0.0'
    );

    expect(state.status).toBe('available');
    expect(state.updatePending).toBe(true);
  });

  it('offers nothing the shell could not install', async () => {
    const { toShellUpdateSnapshot } = await loadModule();

    expect(toShellUpdateSnapshot(manifestOf({ apkUrl: null }), 20000, '1.0.0').status).toBe(
      'waiting'
    );
  });

  it('never invents an update from a manifest it cannot read', async () => {
    const { toShellUpdateSnapshot, SHELL_UPDATE_IDLE } = await loadModule();

    expect(toShellUpdateSnapshot(null, 20000, '1.0.0').status).toBe('unknown');
    expect(toShellUpdateSnapshot(manifestOf(), null, null)).toEqual(SHELL_UPDATE_IDLE);
  });
});

describe('formatShellSize', () => {
  it('reads in binary megabytes, with a whole number left whole', async () => {
    const { formatShellSize } = await loadModule();

    expect(formatShellSize(7_449_653)).toBe('7.1 م.ب');
    expect(formatShellSize(30 * 1024 * 1024)).toBe('30 م.ب');
    expect(formatShellSize(0)).toBe('0 م.ب');
  });
});

describe('shellCheckedAgo', () => {
  it('writes the Arabic plural for the minutes and hours it names', async () => {
    const { shellCheckedAgo } = await loadModule();
    const minute = 60_000;

    expect(shellCheckedAgo(0, 30_000)).toBe('الآن');
    expect(shellCheckedAgo(0, minute)).toBe('قبل دقيقة');
    expect(shellCheckedAgo(0, 2 * minute)).toBe('قبل دقيقتين');
    expect(shellCheckedAgo(0, 5 * minute)).toBe('قبل 5 دقائق');
    expect(shellCheckedAgo(0, 11 * minute)).toBe('قبل 11 دقيقة');
    expect(shellCheckedAgo(0, 65 * minute)).toBe('قبل ساعة');
    expect(shellCheckedAgo(0, 130 * minute)).toBe('قبل ساعتين');
    expect(shellCheckedAgo(0, 5 * 60 * minute)).toBe('قبل 5 ساعات');
    expect(shellCheckedAgo(0, 12 * 60 * minute)).toBe('قبل 12 ساعة');
  });
});

describe('readShellManifest', () => {
  it('reads the published APK from beside the site, uncached, with a deadline', async () => {
    const { readShellManifest } = await loadModule();
    const raw = vi.fn(async (_path: string, _init?: RequestInit) => ({
      ok: true,
      status: 200,
      json: async () => manifestOf(),
    }));
    const fetchImpl = raw as unknown as typeof fetch;

    const result = await readShellManifest({ fetchImpl });

    expect(raw).toHaveBeenCalledTimes(1);
    const [path, init] = raw.mock.calls[0]!;
    expect(path).toBe('/android/latest.json');
    expect(init?.cache).toBe('no-store');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(result).toEqual({ ok: true, manifest: manifestOf() });
  });

  it('reads the manifest on the live origin from the bundle', async () => {
    const { readShellManifest } = await loadModule();
    const raw = vi.fn(async (_path: string, _init?: RequestInit) => ({
      ok: true,
      status: 200,
      json: async () => manifestOf(),
    }));
    const fetchImpl = raw as unknown as typeof fetch;

    vi.stubGlobal('location', { origin: 'https://localhost' });
    try {
      const result = await readShellManifest({ fetchImpl });
      expect(result.ok).toBe(true);
      expect(raw.mock.calls[0]?.[0]).toBe('https://royaraqamia.com/android/latest.json');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps only an https download target', async () => {
    const { readShellManifest } = await loadModule();

    const insecure = await readShellManifest({
      fetchImpl: respond({ versionCode: 20001, apkUrl: 'http://example.com/app.apk' }),
    });
    expect(insecure.ok).toBe(true);
    if (!insecure.ok) return;
    expect(insecure.manifest.apkUrl).toBeNull();

    const absent = await readShellManifest({ fetchImpl: respond({ versionCode: 20001 }) });
    expect(absent.ok).toBe(true);
    if (!absent.ok) return;
    expect(absent.manifest).toEqual({
      versionCode: 20001,
      versionName: null,
      apkUrl: null,
      minSupportedVersionCode: 0,
      rollout: 100,
      notes: null,
      sizeBytes: 0,
      releasedAt: null,
    });
  });

  it('names why a read failed, so the row can tell what to say', async () => {
    const { readShellManifest } = await loadModule();
    const offline = vi.fn() as unknown as typeof fetch;

    expect(await readShellManifest({ fetchImpl: offline, online: false })).toEqual({
      ok: false,
      reason: 'offline',
    });
    expect(offline).not.toHaveBeenCalled();

    expect(await readShellManifest({ fetchImpl: respond({}, false, 404) })).toEqual({
      ok: false,
      reason: 'http',
    });
    expect(await readShellManifest({ fetchImpl: respond({}) })).toEqual({
      ok: false,
      reason: 'parse',
    });

    const throwing = vi.fn(async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    expect(await readShellManifest({ fetchImpl: throwing })).toEqual({
      ok: false,
      reason: 'network',
    });
  });

  it('stops waiting when the socket never answers', async () => {
    const { readShellManifest } = await loadModule();
    const hanging = vi.fn(
      (_path: RequestInfo | URL, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        })
    ) as unknown as typeof fetch;

    expect(await readShellManifest({ fetchImpl: hanging, timeoutMs: 5 })).toEqual({
      ok: false,
      reason: 'timeout',
    });
  });
});

describe('fetchShellManifest', () => {
  it('answers null when the manifest cannot be read', async () => {
    const { fetchShellManifest } = await loadModule();

    expect(await fetchShellManifest({ fetchImpl: respond({}, false, 404) })).toBeNull();
    expect(
      await fetchShellManifest({
        fetchImpl: vi.fn(async () => {
          throw new Error('offline');
        }) as unknown as typeof fetch,
      })
    ).toBeNull();
  });
});

describe('checkShellUpdate', () => {
  it('does not even ask in a browser', async () => {
    const { checkShellUpdate, getShellUpdateState } = await loadModule();
    const fetchImpl = respond(manifestOf({ versionCode: 99999 }));

    const state = await checkShellUpdate({ userAgent: BROWSER_UA, fetchImpl, now: 1000 });

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(state.status).toBe('unknown');
    expect(getShellUpdateState().updatePending).toBe(false);
  });

  it('reads the manifest from the page’s own origin and publishes the answer', async () => {
    const { checkShellUpdate, getShellUpdateState } = await loadModule();
    const fetchImpl = respond(manifestOf());

    await checkShellUpdate({ userAgent: SHELL_UA, fetchImpl, now: 1000 });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(getShellUpdateState()).toMatchObject({
      status: 'available',
      installedCode: 20000,
      installedName: null,
      checkedAt: 1000,
      updatePending: true,
    });
  });

  it('publishes the check before the answer', async () => {
    const { checkShellUpdate, getShellUpdateState, subscribeShellUpdate } = await loadModule();
    const statuses: string[] = [];
    subscribeShellUpdate(() => statuses.push(getShellUpdateState().status));

    await checkShellUpdate({
      userAgent: SHELL_UA,
      fetchImpl: respond(manifestOf()),
      now: 1000,
    });

    expect(statuses).toEqual(['checking', 'available']);
  });

  it('does not read again inside the freshness window, and does when forced', async () => {
    const { checkShellUpdate } = await loadModule();
    const fetchImpl = respond(manifestOf());

    await checkShellUpdate({ userAgent: SHELL_UA, fetchImpl, now: 1000 });
    await checkShellUpdate({ userAgent: SHELL_UA, fetchImpl, now: 60_000 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    await checkShellUpdate({ userAgent: SHELL_UA, fetchImpl, now: 61_000, force: true });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('shares one read between callers that ask at the same moment', async () => {
    const { checkShellUpdate } = await loadModule();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetchImpl = vi.fn(async () => {
      await gate;
      return { ok: true, status: 200, json: async () => manifestOf() };
    }) as unknown as typeof fetch;

    const first = checkShellUpdate({ userAgent: SHELL_UA, fetchImpl, now: 1000 });
    const second = checkShellUpdate({ userAgent: SHELL_UA, fetchImpl, now: 1000, force: true });
    release();

    const [a, b] = await Promise.all([first, second]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
  });

  it('reports an offline check without touching the network', async () => {
    const { checkShellUpdate } = await loadModule();
    const fetchImpl = vi.fn() as unknown as typeof fetch;

    const state = await checkShellUpdate({
      userAgent: SHELL_UA,
      fetchImpl,
      online: false,
      now: 1000,
    });

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(state.status).toBe('failed');
    expect(state.failure).toBe('offline');
    expect(state.checkedAt).toBeNull();
  });

  it('lets the next event ask again after an offline answer', async () => {
    const { checkShellUpdate } = await loadModule();
    const fetchImpl = respond(manifestOf());

    await checkShellUpdate({ userAgent: SHELL_UA, fetchImpl, online: false, now: 1000 });
    await checkShellUpdate({ userAgent: SHELL_UA, fetchImpl, now: 2000 });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('reports a failed read as failed, with its reason', async () => {
    const { checkShellUpdate } = await loadModule();

    const state = await checkShellUpdate({
      userAgent: SHELL_UA,
      fetchImpl: respond({}, false, 404),
      now: 1000,
    });

    expect(state.status).toBe('failed');
    expect(state.failure).toBe('http');
    expect(state.updatePending).toBe(false);
  });

  it('answers a gesture from a shell that cannot name its version', async () => {
    const { checkShellUpdate } = await loadModule();
    const fetchImpl = respond(manifestOf());

    const state = await checkShellUpdate({ userAgent: BROWSER_UA, fetchImpl, force: true });

    expect(state.status).toBe('failed');
    expect(state.failure).toBe('version');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('stays quiet when a load runs in a browser', async () => {
    const { checkShellUpdate, getShellUpdateState } = await loadModule();

    await checkShellUpdate({ userAgent: BROWSER_UA, fetchImpl: respond(manifestOf()), now: 1000 });

    expect(getShellUpdateState().status).toBe('unknown');
  });
});

describe('requestAppUpdate', () => {
  it('hands the floor to the native update card when the shell exposes it', () => {
    const required = vi.fn();
    vi.stubGlobal('RoyShellUpdate', { required });

    expect(requestAppUpdate(20042)).toBe(true);
    expect(required).toHaveBeenCalledWith(20042);
    vi.unstubAllGlobals();
  });

  it('is quiet in a browser or a shell too old to expose the interface', () => {
    expect(requestAppUpdate(20042)).toBe(false);
  });
});

describe('requestAppUpdateOffer', () => {
  it('asks the shell for the offer without passing a floor', () => {
    const offer = vi.fn();
    vi.stubGlobal('RoyShellUpdate', { offer });

    expect(requestAppUpdateOffer()).toBe(true);
    expect(offer).toHaveBeenCalledWith();
    vi.unstubAllGlobals();
  });

  it('is quiet when the shell cannot show a card', () => {
    vi.stubGlobal('RoyShellUpdate', { required: vi.fn() });

    expect(requestAppUpdateOffer()).toBe(false);
    vi.unstubAllGlobals();
  });
});

describe('the store', () => {
  it('notifies subscribers as the status changes', async () => {
    const { refreshShellUpdate, subscribeShellUpdate, getShellUpdateState } = await loadModule();
    const statuses: string[] = [];
    subscribeShellUpdate(() => statuses.push(getShellUpdateState().status));

    await refreshShellUpdate({ userAgent: SHELL_UA, fetchImpl: respond(manifestOf()), now: 1000 });

    expect(statuses).toEqual(['checking', 'available']);
    expect(getShellUpdateState().updatePending).toBe(true);
  });

  it('publishes nothing for a read the freshness window skips', async () => {
    const { checkShellUpdate, subscribeShellUpdate } = await loadModule();
    const fetchImpl = respond(manifestOf());
    await checkShellUpdate({ userAgent: SHELL_UA, fetchImpl, now: 1000 });

    const notified = vi.fn();
    subscribeShellUpdate(notified);
    await checkShellUpdate({ userAgent: SHELL_UA, fetchImpl, now: 2000 });

    expect(notified).not.toHaveBeenCalled();
  });

  it('looks once when the observer attaches', async () => {
    const { observeShellUpdate } = await loadModule();
    const fetchImpl = respond(manifestOf());
    vi.stubGlobal('fetch', fetchImpl);
    // The observer reads the user agent it is actually running under, which in
    // this environment is a plain jsdom browser until a test says otherwise.
    const userAgent = Object.getOwnPropertyDescriptor(navigator, 'userAgent');
    Object.defineProperty(navigator, 'userAgent', { value: SHELL_UA, configurable: true });

    const dispose = observeShellUpdate();
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1));

    dispose();
    if (userAgent) Object.defineProperty(navigator, 'userAgent', userAgent);
    vi.unstubAllGlobals();
  });
});
