import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { clearMemoryCache } from '@/frontend/state/cached-read/memory';
import { clearAllReadCaches } from '@/frontend/state/cached-read/store';

HTMLDivElement.prototype.scrollTo = () => {};
HTMLDivElement.prototype.scrollIntoView = () => {};

// Submission receipts live in `localStorage`; clearing both stores between
// tests keeps one test's remembered reference code from leaking into the next.
// The read cache is cleared too: it is a durable tier, so a case that mounted a
// surface with a cached answer would otherwise seed the next case's first frame.
afterEach(async () => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  clearMemoryCache();
  await clearAllReadCaches();
});

// jsdom has no `matchMedia`; responsive hooks (`useIsMobile`) and PWA queries
// rely on it. Individual suites may still override it with a controlled mock.
if (!window.matchMedia) {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

globalThis.IntersectionObserver = class IntersectionObserver {
  readonly root!: Element | Document | null;
  readonly rootMargin!: string;
  readonly thresholds!: ReadonlyArray<number>;
  constructor(_callback?: IntersectionObserverCallback, _options?: IntersectionObserverInit) {
    this.root = null;
    this.rootMargin = '';
    this.thresholds = [];
  }
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
} as unknown as typeof IntersectionObserver;

// `cmdk` — the command list behind every combobox — measures its container with
// `ResizeObserver`, which jsdom does not implement. Without this a suite that
// opens a picker dies on mount rather than on its assertion.
globalThis.ResizeObserver = class ResizeObserver {
  constructor(_callback?: ResizeObserverCallback) {}
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
