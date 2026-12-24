import { describe, expect, it } from 'vitest';

import { characterErrorRate, normalizeArabic, wordErrorRate } from '../speech-eval/run.mjs';

describe('speech evaluation scoring', () => {
  it('folds Arabic orthography and removes annotations before scoring', () => {
    expect(normalizeArabic('  أَهْلاً [overlap] بِكُمْ  ')).toBe('اهلا بكم');
    expect(normalizeArabic('مُحَمَّدٌ')).toBe('محمد');
    expect(normalizeArabic('خمسة \u0665')).toBe('خمسه 5');
  });

  it('computes word and character error rates', () => {
    expect(wordErrorRate('السلام عليكم', 'السلام عليكم').wer).toBe(0);
    expect(wordErrorRate('السلام عليكم', 'السلام').wer).toBe(0.5);
    expect(characterErrorRate('كتاب', 'كتب').cer).toBeCloseTo(1 / 4);
  });

  it('ignores punctuation and bracketed annotations on both sides', () => {
    expect(wordErrorRate('مساء الخير [inaudible]', 'مساء الخير').wer).toBe(0);
  });
});
