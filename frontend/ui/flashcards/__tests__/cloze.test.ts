import { describe, expect, it } from 'vitest';

import { clozeAnswer, clozePrompt } from '@/frontend/ui/flashcards/cloze';

describe('cloze helpers', () => {
  it('hides every answer behind a gap', () => {
    expect(clozePrompt('قال {{c1::الله}} و{{c2::رسوله}}')).toBe('قال … و…');
  });

  it('prints the answers, markers and all', () => {
    expect(clozeAnswer('قال {{c1::الله}} و{{c2::رسوله}}')).toBe('قال الله ورسوله');
  });

  it('leaves basic text untouched', () => {
    expect(clozePrompt('سؤال عادي')).toBe('سؤال عادي');
    expect(clozeAnswer('سؤال عادي')).toBe('سؤال عادي');
  });
});
