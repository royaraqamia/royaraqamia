import { beforeEach, describe, expect, it } from 'vitest';

import {
  APPEARANCE_BOOTSTRAP,
  APPEARANCE_DEFAULT,
  APPEARANCE_STORAGE_KEY,
  APPEARANCE_THEME_COLOR,
  applyAppearance,
  readAppearance,
  resolveAppearance,
} from '../appearance';

function storage(value: string | null) {
  return { getItem: () => value } as unknown as Storage;
}

describe('appearance', () => {
  beforeEach(() => {
    document.head.innerHTML = '<meta name="theme-color" content="#0f172a" />';
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.classList.remove('dark');
  });

  it('defaults to dark so the existing visual baseline stays the default', () => {
    expect(APPEARANCE_DEFAULT).toBe('dark');
    expect(readAppearance(storage(null))).toBe('dark');
    expect(readAppearance(storage('unknown'))).toBe('dark');
  });

  it('reads each of the three stored choices', () => {
    for (const value of ['light', 'dark', 'system'] as const) {
      expect(readAppearance(storage(value))).toBe(value);
    }
  });

  it('resolves system from the media query and leaves explicit choices alone', () => {
    expect(resolveAppearance('system', true)).toBe('dark');
    expect(resolveAppearance('system', false)).toBe('light');
    expect(resolveAppearance('light', true)).toBe('light');
    expect(resolveAppearance('dark', false)).toBe('dark');
  });

  it('writes both style signals and the browser theme colour', () => {
    applyAppearance('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe(
      APPEARANCE_THEME_COLOR.light
    );
    applyAppearance('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('boots the same three choices before hydration, using the one storage key', () => {
    expect(APPEARANCE_BOOTSTRAP).toContain(APPEARANCE_STORAGE_KEY);
    expect(APPEARANCE_BOOTSTRAP).toContain("classList.toggle('dark',d)");
    expect(APPEARANCE_BOOTSTRAP).toContain("setAttribute('data-theme'");
    expect(APPEARANCE_BOOTSTRAP).toContain(APPEARANCE_THEME_COLOR.light);
  });
});
