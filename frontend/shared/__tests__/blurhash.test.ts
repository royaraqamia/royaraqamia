import { describe, expect, it } from 'vitest';

import { decodeBlurhash } from '../blurhash';

describe('decodeBlurhash', () => {
  it('decodes a solid colour 1x1 hash', () => {
    const red = decodeBlurhash('00TI:j', 1, 1);
    expect(Array.from(red ?? [])).toEqual([255, 0, 0, 255]);
    const black = decodeBlurhash('000000', 2, 2);
    expect(Array.from(black ?? [])).toEqual(
      new Array(16).fill(0).map((_, i) => (i % 4 === 3 ? 255 : 0))
    );
  });

  it('decodes the documented example hash to a full RGBA buffer', () => {
    const hash = 'LEHV6nWB2yk8pyo0adR*.7kCMdnj';
    const pixels = decodeBlurhash(hash, 32, 32);
    expect(pixels).not.toBeNull();
    expect(pixels).toHaveLength(32 * 32 * 4);
    expect(pixels![3]).toBe(255);
    expect(decodeBlurhash(hash, 32, 32)).toEqual(pixels);
  });

  it('refuses malformed or truncated hashes', () => {
    expect(decodeBlurhash('', 8, 8)).toBeNull();
    expect(decodeBlurhash('abc', 8, 8)).toBeNull();
    expect(decodeBlurhash('00TI:j00', 8, 8)).toBeNull();
    expect(decodeBlurhash('00TI:j', 0, 8)).toBeNull();
    expect(decodeBlurhash('~~~~~~', 8, 8)).toBeNull();
  });
});
