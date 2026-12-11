import { describe, expect, it } from 'vitest';
import TurndownService from 'turndown';

import { registerClozeRule, withClozeMarks } from '../cloze-mark';

/**
 * The writer never types `{{c1::…}}`; the editor's two conversions are what keep
 * the stored format alive (ADR-0266).
 */
describe('the cloze mark', () => {
  it('turns a stored marker into the chip the editor parses', () => {
    expect(withClozeMarks('<p>عاصمة سوريا هي {{c1::دمشق}}.</p>')).toBe(
      '<p>عاصمة سوريا هي <span data-cloze="1">دمشق</span>.</p>'
    );
  });

  it('keeps the answer numbers apart, and bold inside an answer', () => {
    expect(withClozeMarks('<p>{{c2::<strong>دمشق</strong>}} و{{c3::حلب}}</p>')).toBe(
      '<p><span data-cloze="2"><strong>دمشق</strong></span> و<span data-cloze="3">حلب</span></p>'
    );
  });

  it('writes a chip back as the marker the store and the export read', () => {
    const turndown = new TurndownService({ emDelimiter: '*', strongDelimiter: '**' });
    registerClozeRule(turndown);

    expect(turndown.turndown('<p>عاصمتها <span data-cloze="1">دمشق</span>.</p>')).toBe(
      'عاصمتها {{c1::دمشق}}.'
    );
    expect(turndown.turndown('<p><span data-cloze="2"><strong>دمشق</strong></span></p>')).toBe(
      '{{c2::**دمشق**}}'
    );
  });

  it('leaves ordinary text alone', () => {
    expect(withClozeMarks('<p>نصّ بلا فراغ</p>')).toBe('<p>نصّ بلا فراغ</p>');
  });
});
