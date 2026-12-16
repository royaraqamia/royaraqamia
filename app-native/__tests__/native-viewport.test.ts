import { describe, expect, it } from 'vitest';

import { injectNativeViewport, mergeNativeViewport } from '../native-viewport';

describe('the bundled viewport', () => {
  it('adds the site’s keyboard and zoom declarations once', () => {
    expect(mergeNativeViewport('width=device-width, initial-scale=1, viewport-fit=cover')).toBe(
      'width=device-width, initial-scale=1, viewport-fit=cover, maximum-scale=5, interactive-widget=resizes-content'
    );
    expect(
      mergeNativeViewport(
        'width=device-width, initial-scale=1, maximum-scale=5, interactive-widget=resizes-content'
      )
    ).toBe(
      'width=device-width, initial-scale=1, maximum-scale=5, interactive-widget=resizes-content'
    );
  });

  it('updates the meta tag in an entry document', () => {
    const html =
      '<head><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" /></head>';
    expect(injectNativeViewport(html)).toContain(
      'content="width=device-width, initial-scale=1, viewport-fit=cover, maximum-scale=5, interactive-widget=resizes-content"'
    );
  });
});
