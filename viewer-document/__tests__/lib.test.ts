import { describe, expect, it } from 'vitest';
import { DOCUMENT_TEXT, countOccurrences, parseFrontmatter, relativeAssetUrl } from '../lib';

describe('document renderer helpers', () => {
  it('separates simple frontmatter and normalises CRLF and BOM', () => {
    const parsed = parseFrontmatter(
      '\uFEFF---\r\ntitle: "مرحبا"\r\nauthor: Roya\r\n---\r\n\r\n# Body'
    );
    expect(parsed.data).toEqual([
      ['title', 'مرحبا'],
      ['author', 'Roya'],
    ]);
    expect(parsed.body).toBe('# Body');
    expect(parseFrontmatter('---\nno closing').data).toEqual([]);
    expect(parseFrontmatter('# plain').body).toBe('# plain');
  });

  it('only turns safe relative assets into raw sibling requests', () => {
    expect(relativeAssetUrl('images/pic.png')).toBe('../raw/images/pic.png');
    expect(relativeAssetUrl('images/my pic.png?v=1#x')).toBe('../raw/images/my%20pic.png');
    expect(relativeAssetUrl('https://example.com/a.png')).toBeNull();
    expect(relativeAssetUrl('//example.com/a.png')).toBeNull();
    expect(relativeAssetUrl('/media/a.png')).toBeNull();
    expect(relativeAssetUrl('../secret')).toBeNull();
    expect(relativeAssetUrl('a\\b')).toBeNull();
    expect(relativeAssetUrl('#anchor')).toBeNull();
  });

  it('counts non-overlapping occurrences and keeps Arabic/English labels in step', () => {
    expect(countOccurrences('aaaa', 'aa')).toBe(2);
    expect(countOccurrences('abc', '')).toBe(0);
    expect(Object.keys(DOCUMENT_TEXT.ar).sort()).toEqual(Object.keys(DOCUMENT_TEXT.en).sort());
    expect(DOCUMENT_TEXT.ar.preview).toBe('معاينة');
  });
});
